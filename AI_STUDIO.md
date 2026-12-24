# MingleLoop on Google AI Studio

Start: `npm install`, then `npm start` (port 3000). Set the `SESSION_SECRET` secret.

Data is still stored in SQLite and local files. It is erased when Cloud Run restarts.
Before real users join, give AI Studio this prompt:

> Keep the UI, Socket.IO events and game rules unchanged. Do not convert to React.
> Replace better-sqlite3 (db.js and all queries, including sessions) with Firestore,
> and store avatar uploads permanently. Do not enable billing. Then test signup,
> login, direct messages and every game with two accounts.
