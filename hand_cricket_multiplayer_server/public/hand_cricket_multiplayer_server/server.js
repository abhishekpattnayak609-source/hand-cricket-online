const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(express.static(path.join(__dirname, 'public')));

// In-memory state (swap for Redis/MongoDB when scaling)
const playersById = new Map(); // playerId -> { playerId, name, socketId, friends: Set }
const rooms = new Map();       // roomCode -> room state

function genRoomCode() {
  let code;
  do {
    code = 'HC-' + Math.floor(1000 + Math.random() * 9000);
  } while (rooms.has(code));
  return code;
}

io.on('connection', (socket) => {
  // 1. Register / Update Player ID (e.g. ABHISHEK#4829)
  socket.on('register_player', ({ playerId, name }, cb) => {
    const id = String(playerId || '').toUpperCase().trim();
    if (!id) return cb && cb({ ok: false, error: 'Player ID is required' });
    const existing = playersById.get(id);
    const record = {
      playerId: id,
      name: String(name || 'Player').slice(0, 16),
      socketId: socket.id,
      friends: existing ? existing.friends : new Set()
    };
    playersById.set(id, record);
    socket.data.playerId = id;
    if (cb) cb({ ok: true, playerId: id, name: record.name });
  });

  // 2. Add Friend & Direct Room Invite (Same Team or 1v1)
  socket.on('add_friend', ({ friendId }, cb) => {
    const me = playersById.get(socket.data.playerId);
    const targetId = String(friendId || '').toUpperCase().trim();
    if (!me || !targetId) return cb && cb({ ok: false, error: 'Invalid player ID' });
    me.friends.add(targetId);
    const target = playersById.get(targetId);
    if (cb) cb({ ok: true, online: Boolean(target), friendName: target ? target.name : null });
  });

  socket.on('invite_friend', ({ friendId, roomCode, teamIndex, format }, cb) => {
    const target = playersById.get(String(friendId || '').toUpperCase().trim());
    if (!target) return cb && cb({ ok: false, error: 'Friend is currently offline' });
    io.to(target.socketId).emit('room_invite', {
      fromId: socket.data.playerId,
      roomCode,
      teamIndex: teamIndex === 1 ? 1 : 0, // 0 = same team, 1 = opponent / 1v1
      format: format === '1v1' ? '1v1' : '4v4'
    });
    if (cb) cb({ ok: true });
  });

  // 3. Create Room (4v4 or 1v1)
  socket.on('create_room', ({ format, teamName, playerName }, cb) => {
    const code = genRoomCode();
    const is1v1 = format === '1v1';
    const room = {
      code,
      format: is1v1 ? '1v1' : '4v4',
      maxPlayersPerTeam: is1v1 ? 1 : 4,
      maxOvers: is1v1 ? 2 : 8,
      maxBowlerOvers: 2,
      hostSocketId: socket.id,
      teams: [
        {
          name: teamName || 'Team 1',
          players: [{ socketId: socket.id, playerId: socket.data.playerId || 'HOST', name: playerName || 'Host' }]
        },
        { name: 'Team 2', players: [] }
      ],
      status: 'lobby', // lobby | toss | live | finished
      tossWinner: null,
      picks: {},
      innings: null
    };
    rooms.set(code, room);
    socket.join(code);
    if (cb) cb({ ok: true, code, room });
  });

  // 4. Join Room (Same Team = 0 or Opponent Team = 1)
  socket.on('join_room', ({ code, teamIndex, playerName }, cb) => {
    const room = rooms.get(String(code || '').toUpperCase().trim());
    if (!room) return cb && cb({ ok: false, error: 'Room not found' });
    if (room.status !== 'lobby') return cb && cb({ ok: false, error: 'Match already started' });

    const idx = teamIndex === 1 ? 1 : 0;
    if (room.teams[idx].players.length >= room.maxPlayersPerTeam) {
      return cb && cb({ ok: false, error: `Selected team is full (${room.maxPlayersPerTeam} max)` });
    }
    room.teams[idx].players.push({
      socketId: socket.id,
      playerId: socket.data.playerId || socket.id.slice(0, 6),
      name: playerName || 'Player'
    });
    socket.join(room.code);
    io.to(room.code).emit('room_updated', room);
    if (cb) cb({ ok: true, room });
  });

  // 5. Toss & Match Ball Resolution
  socket.on('toss_call', ({ code, call }) => {
    const room = rooms.get(code);
    if (!room) return;
    const flip = Math.random() < 0.5 ? 'Heads' : 'Tails';
    room.tossWinner = call === flip ? 0 : 1;
    room.status = 'toss';
    io.to(code).emit('toss_result', { flip, winnerTeam: room.tossWinner });
  });

  socket.on('submit_finger', ({ code, role, finger }) => {
    const room = rooms.get(code);
    const val = parseInt(finger, 10);
    if (!room || val < 1 || val > 6 || (role !== 'batter' && role !== 'bowler')) return;

    room.picks[role] = val;
    if (room.picks.batter && room.picks.bowler) {
      const batter = room.picks.batter;
      const bowler = room.picks.bowler;
      const isOut = batter === bowler;
      room.picks = {};
      io.to(code).emit('ball_resolved', {
        batter,
        bowler,
        isOut,
        runs: isOut ? 0 : batter
      });
    } else {
      io.to(code).emit('pick_locked', { role });
    }
  });

  // 6. Clean Disconnect Handling
  socket.on('disconnect', () => {
    if (socket.data.playerId) {
      const rec = playersById.get(socket.data.playerId);
      if (rec && rec.socketId === socket.id) {
        playersById.delete(socket.data.playerId);
      }
    }
    rooms.forEach((room, code) => {
      let changed = false;
      room.teams.forEach((t) => {
        const before = t.players.length;
        t.players = t.players.filter((p) => p.socketId !== socket.id);
        if (t.players.length !== before) changed = true;
      });
      if (room.teams[0].players.length === 0 && room.teams[1].players.length === 0) {
        rooms.delete(code);
      } else if (changed) {
        io.to(code).emit('room_updated', room);
      }
    });
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Hand Cricket 3D Multiplayer Server live on http://localhost:${PORT}`);
});
