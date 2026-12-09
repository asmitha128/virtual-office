// map.js — reads the office map (public/assets/office.tmj, made with the Tiled editor)
// and answers questions about it: "which room is this?", "can I stand here?", "where do I spawn?"
//
// The SAME file runs in two places:
//   - the browser (game.js / video.js call privateRoomAt, zoneAt, ...)
//   - the Node server (server.js checks "are you really in that room?" before handing out a call token)
// so both sides always agree on where the rooms are.
//
// How the .tmj file is organised (open it in Tiled to see):
//   Tile layers   Floor, Rugs, Walls, Furniture, Decor   → what you see
//   Object layer  Zones  → rectangles named "Meeting Room", "Lounge", ... with properties
//                          id (short code like "m") and private (true = its own call)
//   Object layer  Spawn  → rectangle where new people appear
// Anything on the Walls or Furniture layer is solid, except tiles marked "walkable" (chairs).
// Tiles with a "seat" property are places to sit; its value is the way you face when sitting.

const MAP_TILE_SIZE = 32;   // one tile on screen = 32px (the art is 16px, drawn at 2x)
const MAP_SCALE = 2;

// Filled in by loadOfficeMap()
let OFFICE = null;          // { width, height, solid: bool[], seats: Map, zones: [...], spawn: {...} }
const ZONE_NAMES = {};      // { m: "Meeting Room", lounge: "Lounge", ... }
const PRIVATE_ROOMS = [];   // ["m"]: zones marked private in the map

// Read a Tiled object's custom properties into a plain object: [{name, value}] → {name: value}
function readProps(obj) {
  const out = {};
  for (const p of obj.properties || []) out[p.name] = p.value;
  return out;
}

// Turn the raw Tiled JSON into what we need. Call this once, as soon as the file is loaded.
function loadOfficeMap(tmj) {
  const width = tmj.width;
  const height = tmj.height;
  const layer = (name) => tmj.layers.find((l) => l.name === name);

  // Which tile ids (gids) are marked walkable in the tilesets? And which ones are seats?
  const walkable = new Set();
  const seatDir = new Map(); // gid → "down" | "up" | "left" | "right" | "auto"
  for (const ts of tmj.tilesets) {
    for (const t of ts.tiles || []) {
      const props = readProps(t);
      if (props.walkable) walkable.add(ts.firstgid + t.id);
      if (props.seat) seatDir.set(ts.firstgid + t.id, props.seat);
    }
  }

  // solid[row * width + col] = true if you can't walk there
  const solid = new Array(width * height).fill(false);
  for (const name of ["Walls", "Furniture"]) {
    layer(name).data.forEach((gid, i) => {
      if (gid !== 0 && !walkable.has(gid)) solid[i] = true;
    });
  }

  // Seats: tile index → the way you face. "auto" seats (stools) face the furniture next to them.
  const furniture = layer("Furniture").data;
  const isTable = (c, r) =>
    c >= 0 && r >= 0 && c < width && r < height && furniture[r * width + c] !== 0 && !walkable.has(furniture[r * width + c]);
  const seats = new Map();
  furniture.forEach((gid, i) => {
    let dir = seatDir.get(gid);
    if (!dir) return;
    if (dir === "auto") {
      const c = i % width, r = Math.floor(i / width);
      dir = isTable(c + 1, r) ? "right" : isTable(c - 1, r) ? "left" : isTable(c, r - 1) ? "up" : "down";
    }
    seats.set(i, dir);
  });

  // Zones: convert from Tiled's 16px pixels to our 32px world pixels
  const toWorld = (o) => ({
    x: o.x * MAP_SCALE, y: o.y * MAP_SCALE, width: o.width * MAP_SCALE, height: o.height * MAP_SCALE,
  });
  const zones = layer("Zones").objects.map((o) => {
    const props = readProps(o);
    return { ...toWorld(o), name: o.name, id: props.id, private: !!props.private };
  });

  // Fill the shared lookups (cleared first, in case this is called twice)
  for (const k of Object.keys(ZONE_NAMES)) delete ZONE_NAMES[k];
  PRIVATE_ROOMS.length = 0;
  for (const z of zones) {
    ZONE_NAMES[z.id] = z.name;
    if (z.private) PRIVATE_ROOMS.push(z.id);
  }

  // The part of the map the camera fits on screen (the building); the whole map if not marked
  const view = layer("View")?.objects[0];
  OFFICE = {
    width, height, solid, seats, zones,
    spawn: toWorld(layer("Spawn").objects[0]),
    view: view ? toWorld(view) : { x: 0, y: 0, width: width * MAP_TILE_SIZE, height: height * MAP_TILE_SIZE },
  };
  return OFFICE;
}

// Which zone is this pixel position in? Returns { id, name, private, ... } or null (doorways).
function zoneAt(x, y) {
  return OFFICE.zones.find((z) => x >= z.x && x < z.x + z.width && y >= z.y && y < z.y + z.height) || null;
}

// Which private room is this position in? Returns its id (e.g. "m"), or null (not in a room).
function privateRoomAt(x, y) {
  const zone = zoneAt(x, y);
  return zone && zone.private ? zone.id : null;
}

// Can you stand on this tile? (inside the map, and not a wall or furniture)
function isWalkableTile(col, row) {
  if (col < 0 || row < 0 || col >= OFFICE.width || row >= OFFICE.height) return false;
  return !OFFICE.solid[row * OFFICE.width + col];
}

// Is there a seat on this tile? Returns the way you face sitting on it ("down", "left", ...) or null
function seatAt(col, row) {
  if (col < 0 || row < 0 || col >= OFFICE.width || row >= OFFICE.height) return null;
  return OFFICE.seats.get(row * OFFICE.width + col) || null;
}

// Every seat inside a zone, e.g. seatsIn("m") → [[col, row], ...] (the chairs in the Meeting Room)
function seatsIn(zoneId) {
  const out = [];
  for (const i of OFFICE.seats.keys()) {
    const col = i % OFFICE.width, row = Math.floor(i / OFFICE.width);
    const x = col * MAP_TILE_SIZE + MAP_TILE_SIZE / 2, y = row * MAP_TILE_SIZE + MAP_TILE_SIZE / 2;
    if (zoneAt(x, y)?.id === zoneId) out.push([col, row]);
  }
  return out;
}

// A random free spot inside the Spawn rectangle (centre of a tile)
function randomSpawn() {
  const s = OFFICE.spawn;
  const cols = [];
  for (let c = s.x / MAP_TILE_SIZE; c < (s.x + s.width) / MAP_TILE_SIZE; c++) cols.push(c);
  for (let tries = 0; tries < 100; tries++) {
    const col = cols[Math.floor(Math.random() * cols.length)];
    const row = s.y / MAP_TILE_SIZE + Math.floor(Math.random() * (s.height / MAP_TILE_SIZE));
    if (isWalkableTile(col, row)) return { x: col * MAP_TILE_SIZE + MAP_TILE_SIZE / 2, y: row * MAP_TILE_SIZE + MAP_TILE_SIZE / 2 };
  }
  return { x: s.x + MAP_TILE_SIZE / 2, y: s.y + MAP_TILE_SIZE / 2 };
}

// Shortest walkable route between two tiles, using the A* ("A-star") algorithm.
// Returns a list of [col, row] tiles to walk through (not including the start), ending at
// the goal, or null if there's no way there. Moves can be diagonal, but never cut a corner
// (a diagonal step needs both tiles beside it to be free, or you'd clip the wall).
function findPath(fromCol, fromRow, toCol, toRow, maxSteps = 4000) {
  if (!isWalkableTile(toCol, toRow)) return null;
  const W = OFFICE.width;
  const key = (c, r) => r * W + c;
  const goal = key(toCol, toRow);
  // Straight-line-ish distance left (exact if nothing is in the way): the "guess" part of A*
  const guess = (c, r) => {
    const dx = Math.abs(c - toCol), dy = Math.abs(r - toRow);
    return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
  };

  const cost = new Map([[key(fromCol, fromRow), 0]]); // cheapest known cost to reach each tile
  const cameFrom = new Map();
  const open = [{ c: fromCol, r: fromRow, f: guess(fromCol, fromRow) }]; // tiles still to explore

  for (let steps = 0; open.length && steps < maxSteps; steps++) {
    // Explore the most promising tile next (smallest cost so far + guess)
    let best = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[best].f) best = i;
    const { c, r } = open.splice(best, 1)[0];
    const here = key(c, r);

    if (here === goal) {
      const path = [];
      for (let k = goal; cameFrom.has(k); k = cameFrom.get(k)) path.unshift([k % W, Math.floor(k / W)]);
      return path;
    }

    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const nc = c + dc, nr = r + dr;
      if (!isWalkableTile(nc, nr)) continue;
      if (dc && dr && (!isWalkableTile(c + dc, r) || !isWalkableTile(c, r + dr))) continue; // no corner cutting
      const next = key(nc, nr);
      const newCost = cost.get(here) + (dc && dr ? Math.SQRT2 : 1);
      if (newCost < (cost.get(next) ?? Infinity)) {
        cost.set(next, newCost);
        cameFrom.set(next, here);
        open.push({ c: nc, r: nr, f: newCost + guess(nc, nr) });
      }
    }
  }
  return null;
}

// Let the Node server use this same file (in the browser, "module" doesn't exist, so this is skipped)
if (typeof module !== "undefined") {
  module.exports = {
    MAP_TILE_SIZE, MAP_SCALE, ZONE_NAMES, PRIVATE_ROOMS,
    loadOfficeMap, zoneAt, privateRoomAt, isWalkableTile, seatAt, seatsIn, randomSpawn, findPath,
  };
}
