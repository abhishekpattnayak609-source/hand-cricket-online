# Hand Cricket 3D — Production Multiplayer Server Kit

Host your 4v4 & 1v1 Hand Cricket game online with real-time rooms, Player IDs, Same-Team invites, and 1v1 challenges.

## Run Locally
```bash
npm install
npm start
```
Open `http://localhost:3000` in your browser.

## Publish Online for Free (Render / Railway)
1. Push this folder to a GitHub repository.
2. Connect the repo to **Render** (Web Service) or **Railway**:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
3. Share your live `https://...` URL with friends—everyone can create their own Player ID, add friends, and join rooms with room codes!

## Socket.io Events Included in `server.js`
- `register_player` — Registers custom Player IDs (e.g. `ABHISHEK#4829`).
- `add_friend` / `invite_friend` — Adds friends and sends live room invites for **Same Team (4v4)** or **1v1 Duel**.
- `create_room` / `join_room` — Validates room codes and team slots (1 player/side for 1v1, 4 players/side for 4v4).
- `toss_call` & `submit_finger` — Authoritative coin flip and simultaneous hidden 1–6 finger reveal so neither player can peek.
