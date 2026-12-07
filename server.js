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
const SPAWN = { x: 9 * TILE + TILE / 2, y: 9 * TILE + TILE / 2 }; // middle of the open office
const COLORS = [0xe63946, 0x2a9d8f, 0xf4a261, 0x457b9d, 0x9b5de5, 0x06d6a0, 0xef476f, 0x118ab2];

io.on("connection", (socket) => {
  // 1. A player joins with a name
  socket.on("join", (name) => {
    const cleanName = String(name || "").trim().slice(0, 20) || "Guest";
    players[socket.id] = {
      id: socket.id,
      name: cleanName,
      x: SPAWN.x,
      y: SPAWN.y,
      color: COLORS[Object.keys(players).length % COLORS.length],
    };

    // Tell the new player about everyone (including themselves)...
    socket.emit("init", { selfId: socket.id, players });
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

  // 3. A player left (closed tab, lost wifi, etc.)
  socket.on("disconnect", () => {
    const p = players[socket.id];
    if (!p) return;
    delete players[socket.id];
    io.emit("playerLeft", socket.id);
    console.log(`- ${p.name} left (${Object.keys(players).length} online)`);
  });
});

server.listen(PORT, () => console.log(`Office running at http://localhost:${PORT}`));
