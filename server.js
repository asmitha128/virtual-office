// server.js — the "source of truth" for who is in the office and where they are.
const express = require("express");
const http = require("http");
const path = require("path");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app); // Socket.io needs a raw HTTP server to attach to
const io = new Server(server);
const PORT = process.env.PORT || 3000;

// Serve our game files, and Phaser straight from node_modules (no CDN needed)
app.use(express.static(path.join(__dirname, "public")));
app.use("/lib/phaser", express.static(path.join(__dirname, "node_modules/phaser/dist")));

// All connected players, keyed by socket id: { id, name, x, y, color }
const players = {};

const TILE = 32;
// New players appear at a random spot in the open-office corridor (rows 8–9),
// so people don't all land on the same tile and start a video call instantly.
function randomSpawn() {
  const col = 2 + Math.floor(Math.random() * 26);
  const row = 8 + Math.floor(Math.random() * 2);
  return { x: col * TILE + TILE / 2, y: row * TILE + TILE / 2 };
}
const COLORS = [0xe63946, 0x2a9d8f, 0xf4a261, 0x457b9d, 0x9b5de5, 0x06d6a0, 0xef476f, 0x118ab2];

// Give each new player the first colour nobody is using (random if all 8 are taken)
function pickColor() {
  const used = Object.values(players).map((p) => p.color);
  return COLORS.find((c) => !used.includes(c)) ?? COLORS[Math.floor(Math.random() * COLORS.length)];
}

// Chat settings
const STATUSES = ["available", "busy", "away"];
const MAX_MESSAGE_LENGTH = 300;
const MAX_HISTORY = 50;          // remember the last 50 messages for people who join later
const MIN_CHAT_GAP_MS = 500;     // anti-spam: at most 2 messages per second per person
const chatHistory = [];

// Checks a chat message (group or private). Returns the cleaned text, or null if it
// should be dropped. Shared so both kinds of chat follow exactly the same rules.
function cleanMessage(socket, p, text) {
  const clean = String(text || "").trim().slice(0, MAX_MESSAGE_LENGTH);
  if (!clean) return null;                                 // ignore empty messages
  const now = Date.now();
  if (now - p.lastChatAt < MIN_CHAT_GAP_MS) {              // too fast: drop it, but tell the sender
    socket.emit("chatError", "You're sending messages too fast — wait a moment.");
    return null;
  }
  p.lastChatAt = now;
  return clean;
}

io.on("connection", (socket) => {
  // 1. A player joins with a name
  socket.on("join", (name) => {
    const cleanName = String(name || "").trim().slice(0, 20) || "Guest";
    const spawn = randomSpawn();
    players[socket.id] = {
      id: socket.id,
      name: cleanName,
      x: spawn.x,
      y: spawn.y,
      color: pickColor(),
      status: "available",
      lastChatAt: 0,
    };

    // Tell the new player about everyone (including themselves) and recent chat...
    socket.emit("init", { selfId: socket.id, players, chatHistory });
    // ...and tell everyone else that someone new arrived.
    socket.broadcast.emit("playerJoined", players[socket.id]);
    console.log(`+ ${cleanName} joined (${Object.keys(players).length} online)`);
  });

  // 2. A player moved — store it and relay to everyone else
  socket.on("move", (pos) => {
    const p = players[socket.id];
    if (!p || !pos || typeof pos.x !== "number" || typeof pos.y !== "number") return; // ignore junk
    p.x = pos.x;
    p.y = pos.y;
    socket.broadcast.emit("playerMoved", { id: socket.id, x: p.x, y: p.y });
  });

  // 3. A player sent a chat message — clean it up and send it to everyone
  socket.on("chat", (text) => {
    const p = players[socket.id];
    if (!p) return;

    const clean = cleanMessage(socket, p, text);
    if (!clean) return;

    const message = { id: p.id, name: p.name, color: p.color, text: clean, time: Date.now() };
    chatHistory.push(message);
    if (chatHistory.length > MAX_HISTORY) chatHistory.shift(); // drop the oldest

    io.emit("chat", message); // io.emit = everyone, including the sender
  });

  // 3b. A private message to one person. Only the two of them receive it,
  //     and it is NOT stored in history (it's private).
  socket.on("dm", (msg) => {
    const p = players[socket.id];
    if (!p || !msg || typeof msg !== "object") return;
    const target = players[msg.to];
    if (!target || target.id === p.id) {
      socket.emit("chatError", "That person isn't in the office any more.");
      return;
    }

    const clean = cleanMessage(socket, p, msg.text);
    if (!clean) return;

    const dm = {
      from: p.id, fromName: p.name, color: p.color,
      to: target.id, toName: target.name,
      text: clean, time: Date.now(),
    };
    io.to(target.id).emit("dm", dm); // to them
    socket.emit("dm", dm);           // and back to the sender, so it shows in their chat too
  });

  // 4. A player changed their status (available / busy / away)
  socket.on("setStatus", (status) => {
    const p = players[socket.id];
    if (!p || !STATUSES.includes(status)) return;          // only allow known statuses
    p.status = status;
    io.emit("playerStatus", { id: p.id, status });
  });

  // 5. WebRTC signaling: pass video-call setup messages from one player to another.
  //    The server doesn't read or understand them; it's just the postman.
  //    (The video itself never goes through the server; it flows browser-to-browser.)
  socket.on("signal", (msg) => {
    if (!msg || typeof msg !== "object") return;               // junk would crash the server
    const { to, data } = msg;
    if (!players[socket.id] || !players[to] || !data) return;  // both must be in the office
    io.to(to).emit("signal", { from: socket.id, data });      // io.to(id) = just that one player
  });

  // 6. A player left (closed tab, lost wifi, etc.)
  socket.on("disconnect", () => {
    const p = players[socket.id];
    if (!p) return;
    delete players[socket.id];
    io.emit("playerLeft", socket.id);
    console.log(`- ${p.name} left (${Object.keys(players).length} online)`);
  });
});

server.listen(PORT, () => console.log(`Office running at http://localhost:${PORT}`));
