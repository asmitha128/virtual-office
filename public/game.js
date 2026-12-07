// game.js — the Phaser game: draws the office, moves you around, and shows everyone else.
const TILE = 32;
const SPEED = 160;          // pixels per second
const SEND_INTERVAL = 50;   // send our position at most every 50ms (20 times a second)

let playerName = "";

class OfficeScene extends Phaser.Scene {
  constructor() {
    super("office");
    this.me = null;          // our own avatar (a physics sprite)
    this.myLabel = null;
    this.others = {};        // id -> { sprite, label, targetX, targetY }
    this.lastSent = { x: 0, y: 0, time: 0 };
  }

  // ---------- 1. Build the world ----------
  create() {
    this.makeTextures();

    // Turn the text map into numbers, then into a Phaser tilemap
    const data = OFFICE_MAP.map((row) => [...row].map((ch) => TILE_INDEX[ch]));
    this.map = this.make.tilemap({ data, tileWidth: TILE, tileHeight: TILE });
    const tileset = this.map.addTilesetImage("tiles", "tiles", TILE, TILE, 0, 0);
    this.layer = this.map.createLayer(0, tileset, 0, 0);
    this.layer.setCollision(SOLID_TILES);

    // Camera: stay inside the map, zoomed in a bit
    this.cameras.main.setBounds(0, 0, this.map.widthInPixels, this.map.heightInPixels);
    this.cameras.main.setZoom(1.5);

    // Keyboard: arrow keys + WASD
    this.cursors = this.input.keyboard.createCursorKeys();
    this.wasd = this.input.keyboard.addKeys("W,A,S,D");

    this.connect();
  }

  // ---------- 2. Talk to the server ----------
  connect() {
    this.socket = io();

    // "connect" fires on first connection AND after any reconnect, so (re)join here
    this.socket.on("connect", () => this.socket.emit("join", playerName));

    // Server sends the full list of players when we join
    this.socket.on("init", ({ selfId, players }) => {
      this.selfId = selfId;

      // Clear any stale players (matters after a reconnect)
      Object.keys(this.others).forEach((id) => this.removeOther(id));

      for (const p of Object.values(players)) {
        if (p.id === selfId) this.spawnMe(p);
        else this.addOther(p);
      }
      this.updateOnlineCount();
    });

    this.socket.on("playerJoined", (p) => {
      this.addOther(p);
      this.updateOnlineCount();
    });

    this.socket.on("playerMoved", ({ id, x, y }) => {
      const other = this.others[id];
      if (!other) return;
      other.targetX = x; // don't jump there; update() glides toward it
      other.targetY = y;
    });

    this.socket.on("playerLeft", (id) => {
      this.removeOther(id);
      this.updateOnlineCount();
    });
  }

  spawnMe(p) {
    if (this.me) {
      // Reconnected: keep our spot and tell the server where we actually are
      this.socket.emit("move", { x: Math.round(this.me.x), y: Math.round(this.me.y) });
      return;
    }
    this.me = this.physics.add.sprite(p.x, p.y, "avatar").setTint(p.color).setDepth(5);
    this.me.body.setCircle(11, 3, 3);                   // round hitbox, smaller than the sprite
    this.physics.add.collider(this.me, this.layer);     // can't walk through walls/desks
    this.myLabel = this.makeLabel(p.name + " (you)");
    this.cameras.main.startFollow(this.me, true, 0.15, 0.15);
  }

  addOther(p) {
    if (this.others[p.id]) return;
    const sprite = this.add.sprite(p.x, p.y, "avatar").setTint(p.color).setDepth(4);
    const label = this.makeLabel(p.name);
    this.others[p.id] = { sprite, label, targetX: p.x, targetY: p.y };
  }

  removeOther(id) {
    const other = this.others[id];
    if (!other) return;
    other.sprite.destroy();
    other.label.destroy();
    delete this.others[id];
  }

  makeLabel(text) {
    return this.add
      .text(0, 0, text, {
        fontSize: "11px",
        fontFamily: "system-ui, sans-serif",
        color: "#ffffff",
        backgroundColor: "#000000aa",
        padding: { x: 4, y: 2 },
      })
      .setOrigin(0.5, 1)
      .setDepth(10);
  }

  // ---------- 3. Every frame ----------
  update(time) {
    if (!this.me) return;

    // --- Move ourselves ---
    const left = this.cursors.left.isDown || this.wasd.A.isDown;
    const right = this.cursors.right.isDown || this.wasd.D.isDown;
    const up = this.cursors.up.isDown || this.wasd.W.isDown;
    const down = this.cursors.down.isDown || this.wasd.S.isDown;

    const velocity = new Phaser.Math.Vector2((right ? 1 : 0) - (left ? 1 : 0), (down ? 1 : 0) - (up ? 1 : 0));
    velocity.normalize().scale(SPEED); // normalize so diagonal isn't faster
    this.me.setVelocity(velocity.x, velocity.y);
    this.myLabel.setPosition(this.me.x, this.me.y - 14);

    // --- Tell the server, but not every frame (that would be 60 messages/sec) ---
    const x = Math.round(this.me.x);
    const y = Math.round(this.me.y);
    const moved = x !== this.lastSent.x || y !== this.lastSent.y;
    if (moved && time - this.lastSent.time >= SEND_INTERVAL) {
      this.socket.emit("move", { x, y });
      this.lastSent = { x, y, time };
    }

    // --- Smoothly glide other players toward their latest known position ---
    // We only get updates ~20x/sec, so snapping would look jittery. Interpolation fixes that.
    for (const other of Object.values(this.others)) {
      other.sprite.x = Phaser.Math.Linear(other.sprite.x, other.targetX, 0.25);
      other.sprite.y = Phaser.Math.Linear(other.sprite.y, other.targetY, 0.25);
      other.label.setPosition(other.sprite.x, other.sprite.y - 14);
    }

    this.updateZoneLabel();
  }

  // ---------- Helpers ----------
  updateZoneLabel() {
    const col = Math.floor(this.me.x / TILE);
    const row = Math.floor(this.me.y / TILE);
    const ch = OFFICE_MAP[row]?.[col];
    const zone = ZONE_NAMES[ch] || "Open Office";
    if (zone !== this.currentZone) {
      this.currentZone = zone;
      document.getElementById("zone-label").textContent = zone;
    }
  }

  updateOnlineCount() {
    const count = Object.keys(this.others).length + 1;
    document.getElementById("online-count").textContent = `${count} online`;
  }

  // Draw simple tiles and the avatar in code, so we need no image files yet.
  // (Later: swap in a real pixel-art tileset from Kenney.nl or itch.io.)
  makeTextures() {
    const g = this.make.graphics({ x: 0, y: 0, add: false });
    const tile = (i, fn) => fn(i * TILE);

    // 0: floor
    tile(0, (x) => {
      g.fillStyle(0xe8dcc4).fillRect(x, 0, TILE, TILE);
      g.lineStyle(1, 0xd6c7aa).strokeRect(x + 0.5, 0.5, TILE - 1, TILE - 1);
    });
    // 1: wall
    tile(1, (x) => {
      g.fillStyle(0x3d405b).fillRect(x, 0, TILE, TILE);
      g.fillStyle(0x4a4e6d).fillRect(x, 0, TILE, 6);
    });
    // 2: desk (on floor) with a monitor
    tile(2, (x) => {
      g.fillStyle(0xe8dcc4).fillRect(x, 0, TILE, TILE);
      g.fillStyle(0x8d6e63).fillRect(x + 2, 6, TILE - 4, TILE - 10);
      g.fillStyle(0x263238).fillRect(x + 10, 9, 12, 8);
    });
    // 3: meeting room floor
    tile(3, (x) => {
      g.fillStyle(0xb9d6e8).fillRect(x, 0, TILE, TILE);
      g.lineStyle(1, 0xa5c6da).strokeRect(x + 0.5, 0.5, TILE - 1, TILE - 1);
    });
    // 4: plant (on rug)
    tile(4, (x) => {
      g.fillStyle(0xcdb9e6).fillRect(x, 0, TILE, TILE);
      g.fillStyle(0x795548).fillRect(x + 11, 20, 10, 9);
      g.fillStyle(0x2e7d32).fillCircle(x + 16, 14, 10);
    });
    // 5: lounge rug
    tile(5, (x) => {
      g.fillStyle(0xcdb9e6).fillRect(x, 0, TILE, TILE);
    });
    g.generateTexture("tiles", TILE * 6, TILE);
    g.clear();

    // Avatar: white circle with an outline — tinted per player
    g.fillStyle(0xffffff).fillCircle(14, 14, 12);
    g.lineStyle(2, 0x000000, 0.35).strokeCircle(14, 14, 12);
    g.generateTexture("avatar", 28, 28);
    g.destroy();
  }
}

// ---------- Start: wait for a name, then launch the game ----------
document.getElementById("join-form").addEventListener("submit", (e) => {
  e.preventDefault();
  playerName = document.getElementById("name-input").value.trim();
  if (!playerName) return;

  document.getElementById("join-screen").classList.add("hidden");
  document.getElementById("hud").classList.remove("hidden");

  new Phaser.Game({
    type: Phaser.AUTO,
    parent: "game",
    backgroundColor: "#1d1f2b",
    pixelArt: true,
    scale: { mode: Phaser.Scale.RESIZE, width: "100%", height: "100%" },
    physics: { default: "arcade", arcade: { debug: false } },
    scene: OfficeScene,
  });
});
