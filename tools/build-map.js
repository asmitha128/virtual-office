// tools/build-map.js — generates public/assets/office.tmj (a Tiled map) from the room plan below.
// Run: node tools/draw-tiles.js && node tools/build-map.js
//
// Placing ~2,500 tiles by hand is slow, so this script lays out rooms, picks the right wall
// tile for every spot automatically, and places the furniture. The result is a normal Tiled
// file: you can open it in the free Tiled editor (mapeditor.org), but if you edit it there,
// don't re-run this script, or it will overwrite your changes.
const fs = require("fs");
const path = require("path");
const OUT = path.join(__dirname, "../public/assets/office.tmj");
const TILES = JSON.parse(fs.readFileSync(path.join(__dirname, "../public/assets/office-tiles.json"), "utf8"));

const W = 56, H = 46, S = 16;
const FIRST_GID = 1;
const gidOf = (name, c = 0, r = 0) => {
  const o = TILES.objects[name];
  if (!o) throw new Error("unknown tile: " + name);
  return FIRST_GID + o.ids[r][c];
};

// ---------- 1. Room plan: what kind of floor (or wall) each cell is ----------
//   g grass   p path   w wood   u purple carpet   y grey carpet   b blue carpet
//   l lilac tiles   k kitchen tiles   # wall
const g = Array.from({ length: H }, () => Array(W).fill("g"));
const fill = (c0, r0, c1, r1, ch) => { for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) g[r][c] = ch; };

// The building: outer walls at columns 5 and 50, rows 5–7 (north, 3 tiles tall) and 38–40 (south)
fill(5, 5, 50, 40, "#");
fill(6, 8, 49, 37, "w");                 // inside: wooden floor everywhere to start with

// Top row of rooms
fill(6, 8, 20, 16, "l");                 // Meeting Room
fill(21, 8, 21, 19, "#");                //   its right wall
fill(6, 17, 21, 19, "#");                //   its bottom wall...
fill(12, 17, 14, 19, "w");               //   ...with a door
fill(23, 9, 33, 15, "u");                // Team area (top), purple carpet
fill(35, 8, 35, 19, "#");                // Huddle Room left wall
fill(36, 8, 49, 16, "y");                // Huddle Room
fill(37, 9, 40, 13, "b");                //   blue rug under its sofa corner
fill(35, 17, 49, 19, "#");               //   its bottom wall...
fill(41, 17, 43, 19, "w");               //   ...with a door

// Middle row: team areas and a sofa corner
fill(7, 21, 18, 27, "y");                // Team area (left), grey carpet
fill(23, 21, 32, 27, "b");               // Sofa corner, blue carpet
fill(37, 21, 48, 27, "u");               // Team area (right), purple carpet

// Bottom row of rooms
fill(6, 29, 49, 31, "#");                // wall between the middle and the bottom rooms
fill(12, 29, 14, 31, "l");               //   Lounge door
fill(27, 29, 29, 31, "k");               //   Kitchen door
fill(41, 29, 44, 31, "w");               //   Lobby door
fill(6, 32, 20, 37, "l");                // Lounge
fill(14, 32, 19, 37, "u");               //   purple rug in its sofa corner
fill(21, 32, 21, 37, "#");
fill(22, 32, 34, 37, "k");               // Kitchen
fill(35, 32, 35, 37, "#");
fill(36, 32, 49, 37, "w");               // Lobby
fill(36, 33, 40, 36, "b");               //   blue rug in its waiting area
fill(41, 38, 44, 40, "w");               // front entrance (through the south wall)
fill(41, 41, 44, 45, "p");               // garden path to the entrance
fill(20, 41, 45, 42, "p");               // path along the front of the building

const isWall = (c, r) => c >= 0 && r >= 0 && c < W && r < H && g[r][c] === "#";

// ---------- 2. Layers ----------
const layer = () => new Array(W * H).fill(0);
const floor = layer(), rugs = layer(), walls = layer(), furniture = layer(), decor = layer(), above = layer();
const at = (c, r) => r * W + c;

const FLOOR = { w: "wood", u: "carpetPurple", y: "carpetGrey", b: "carpetBlue", l: "tileLilac", k: "tileKitchen", p: "path" };
for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
  const ch = g[r][c];
  if (ch === "#") continue;
  floor[at(c, r)] = gidOf(ch === "g" ? ((c * 7 + r * 13) % 5 === 0 ? "grassB" : "grassA") : FLOOR[ch]);
}

// Walls in 3/4 view: a wall with floor right below shows its lower face, two below its upper
// face, anything else shows the dark top. Outer walls get windows on their faces.
const runBelow = (c, r) => { let n = 0; for (let y = r + 1; y < H && isWall(c, y); y++) n++; return n; };
for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
  if (!isWall(c, r)) continue;
  const run = runBelow(c, r);
  const kind = run === 0 ? "Low" : run === 1 ? "High" : null;
  if (!kind) { walls[at(c, r)] = gidOf("wallTop"); continue; }
  // Windows in pairs (glass walls inside too), away from corners and doors
  const window = c % 6 !== 0 && c % 6 !== 3 && c > 6 && c < 49 &&
    isWall(c - 1, r) && isWall(c + 1, r) && runBelow(c - 1, r) === run && runBelow(c + 1, r) === run;
  walls[at(c, r)] = gidOf((window ? "window" : "wall") + kind);
}

// Put an object (any size) with its top-left tile at (c, r). Tree tops etc. go on the Above layer.
function put(name, c, r, target = furniture) {
  const o = TILES.objects[name];
  for (let y = 0; y < o.h; y++) for (let x = 0; x < o.w; x++) {
    const lay = y < o.aboveRows ? above : target;
    lay[at(c + x, r + y)] = gidOf(name, x, y);
  }
}
// Decorations hung on a wall face (wall pictures, TV, whiteboard)
const hang = (name, c, r) => put(name, c, r, decor);

// A desk island: 3 desks wide, back to back. Chairs above (facing down) and below (facing up).
function island(c, r, seed) {
  const kinds = ["", "Dual", "Laptop"];
  for (let i = 0; i < 3; i++) {
    put("chairFront", c + i, r);
    put("deskBack" + kinds[(seed + i) % 3], c + i, r + 1);
    put("deskFront" + kinds[(seed + i + 1) % 3], c + i, r + 2);
    put("chairBack", c + i, r + 3);
  }
}
function longTable(c, r, width) {
  for (let i = 0; i < width; i++) put(i === 0 ? "tableL" : i === width - 1 ? "tableR" : "tableM", c + i, r);
}

// ---------- 3. Furniture ----------
// Meeting Room (cols 6–20, rows 8–16): 20-seat table, TV, whiteboard
longTable(8, 12, 10);
for (let c = 8; c <= 17; c++) { put("chairFront", c, 11); put("chairBack", c, 13); }
hang("tv", 12, 6);
put("whiteboardEasel", 19, 9);
put("plant", 6, 8); put("plantTall", 20, 15); put("plant", 6, 16);
put("bookshelf", 7, 8); put("bookshelf", 8, 8); put("bookshelf", 18, 8); put("lamp", 20, 8);
put("armchairRight", 6, 11); put("armchairRight", 6, 13); put("waterCooler", 19, 16);
hang("clock", 17, 7);

// Team area (top): 2 islands, bookshelves along the wall
island(23, 10, 0);
island(27, 10, 1);
island(31, 10, 2);
put("bookshelf", 23, 8); put("bookshelf", 24, 8); put("plant", 22, 8); put("plant", 34, 8);
put("whiteboardEasel", 33, 8); put("plantTall", 22, 14); put("plantTall", 34, 14);
hang("pictureOrange", 27, 7); hang("pictureLandscape", 31, 7);

// Huddle Room (cols 36–49, rows 8–16): 8-seat table, whiteboard
longTable(41, 12, 4);
for (let c = 41; c <= 44; c++) { put("chairFront", c, 11); put("chairBack", c, 13); }
hang("whiteboard", 41, 6);
put("plant", 36, 8); put("plant", 49, 8); put("bookshelf", 49, 15); put("lamp", 36, 16);
put("bookshelf", 46, 8); put("bookshelf", 47, 8); put("bookshelf", 48, 8);
put("sofaBlueDown", 37, 10); put("roundTable", 38, 12); put("armchairRight", 37, 12); put("armchairLeft", 39, 12);
put("plantTall", 36, 14); put("whiteboardEasel", 47, 12); put("flowerPot", 49, 12);

// Middle: two more team areas and a sofa corner
island(7, 22, 2);
island(11, 22, 0);
island(15, 22, 1);
island(37, 22, 1);
island(41, 22, 2);
island(45, 22, 0);
put("sofaDown", 26, 22);
put("coffeeTable", 26, 24);
put("sofaUp", 26, 26);
put("armchairRight", 24, 24); put("armchairLeft", 30, 24);
put("plantTall", 23, 21); put("plant", 32, 21); put("flowerPot", 32, 27); put("lamp", 23, 27);
put("plant", 6, 20); put("plant", 49, 20); put("waterCooler", 34, 20); put("printer", 21, 20);
put("plantTall", 19, 20); put("plantTall", 36, 20); put("bookshelf", 22, 20); put("bookshelf", 33, 20);
put("flowerPot", 6, 28); put("flowerPot", 49, 28); put("bench", 20, 28); put("bench", 34, 28);

// Lounge (cols 6–20, rows 32–37): ping-pong, sofa, armchairs, TV
put("pingPong", 7, 33);
put("sofaBlueDown", 15, 33);
put("coffeeTable", 15, 35);
put("armchairDown", 13, 33);
put("bookshelf", 6, 32); put("bookshelf", 11, 32); put("plant", 20, 32); put("plantTall", 20, 36); put("lamp", 11, 37);
put("sofaUp", 15, 37); put("armchairRight", 14, 35); put("armchairLeft", 18, 35); put("flowerPot", 6, 37);
put("plant", 10, 32);
hang("tv", 15, 30); hang("pictureLandscape", 8, 30);

// Kitchen (cols 22–34, rows 32–37): counters along the wall, fridge, café tables
put("counter", 22, 32); put("counterSink", 23, 32); put("counterCoffee", 24, 32);
put("counterFruit", 25, 32); put("counter", 26, 32);
put("fridge", 34, 31);
put("roundTable", 26, 35); put("stool", 25, 35); put("stool", 27, 35);
put("roundTable", 31, 35); put("stool", 30, 35); put("stool", 32, 35);
put("plant", 22, 37); put("waterCooler", 33, 32);
put("counter", 28, 32); put("counterFruit", 29, 32); put("counterCoffee", 30, 32); put("counter", 31, 32);
put("plantTall", 22, 33); put("flowerPot", 34, 37); put("bench", 28, 37);
hang("clock", 30, 30);

// Lobby (cols 36–49, rows 32–37): reception, plants by the entrance
put("receptionDesk", 45, 34); put("chairFront", 46, 33);
put("plantTall", 40, 36); put("plantTall", 45, 36);
put("sofaDown", 37, 33); put("plant", 36, 37); put("bookshelf", 49, 32);
put("coffeeTable", 37, 35); put("armchairLeft", 40, 35); put("plant", 36, 32); put("plant", 40, 32);
put("waterCooler", 48, 32); put("flowerPot", 49, 37); put("printer", 47, 32);
hang("pictureOrange", 38, 30); hang("clock", 47, 30);

// Garden: trees around the building, a pond with benches, flowers, bushes
const trees = [
  ["treeRound", 0, 0], ["pine", 3, 0], ["treePink", 8, 1], ["pine", 12, 1], ["treeRound", 15, 0],
  ["pine", 31, 0], ["treeRound", 35, 1], ["pine", 39, 0], ["treePink", 43, 0], ["pine", 47, 1], ["treeRound", 52, 0],
  ["pine", 1, 6], ["treeRound", 1, 11], ["pine", 2, 17], ["treePink", 0, 22], ["pine", 2, 28], ["treeRound", 1, 33],
  ["pine", 53, 6], ["treeRound", 52, 11], ["pine", 54, 17], ["treeRound", 52, 22], ["pine", 53, 28], ["treePink", 52, 33],
  ["treeRound", 1, 40], ["pine", 6, 42], ["treeRound", 10, 41], ["pine", 15, 43], ["treePink", 48, 43],
  ["pine", 52, 39], ["treeRound", 53, 43],
];
trees.push(
  ["treeRound", 4, 2], ["pine", 18, 0], ["pine", 33, 1], ["treeRound", 49, 2], ["bush", 44, 3],
  ["pine", 3, 9], ["bush", 3, 20], ["treeRound", 2, 25], ["pine", 3, 31], ["bush", 4, 36],
  ["bush", 51, 9], ["pine", 51, 20], ["treeRound", 53, 25], ["bush", 51, 31], ["pine", 54, 36],
  ["pine", 3, 43], ["treeRound", 13, 43], ["bush", 9, 44], ["pine", 46, 43], ["treeRound", 50, 41], ["pine", 19, 44],
  ["treePink", 34, 43],
);
for (const [name, c, r] of trees) put(name, c, r);
// Bushes along the front of the building, on either side of the entrance
for (const c of [7, 10, 13, 16, 19, 34, 37, 47]) put("bush", c, 41);
put("pond", 23, 1);
put("bench", 20, 2); put("bench", 27, 2);
put("bush", 19, 1); put("bush", 29, 1); put("bush", 18, 43); put("bush", 38, 43); put("bush", 47, 41);
for (const [c, r] of [[6, 2], [17, 3], [33, 3], [45, 3], [3, 14], [3, 25], [52, 15], [52, 26], [12, 44], [25, 44], [33, 44], [50, 44], [36, 41]]) {
  put("flowers", c, r, rugs);
}
put("bench", 31, 43); put("bench", 22, 43);

// ---------- 4. Zones (named areas), spawn area ----------
let nextId = 1;
const rect = (name, c0, r0, c1, r1, props = {}) => ({
  id: nextId++, name, x: c0 * S, y: r0 * S, width: (c1 - c0 + 1) * S, height: (r1 - r0 + 1) * S,
  rotation: 0, visible: true,
  properties: Object.entries(props).map(([n, v]) => ({ name: n, type: typeof v === "boolean" ? "bool" : "string", value: v })),
});
// Order matters: the first zone that contains a spot wins (rooms first, the garden last)
const zones = [
  rect("Meeting Room", 6, 8, 20, 16, { id: "m", private: true }),
  rect("Huddle Room", 36, 8, 49, 16, { id: "h", private: true }),
  rect("Lounge", 6, 32, 20, 37, { id: "lounge" }),
  rect("Kitchen", 22, 32, 34, 37, { id: "kitchen" }),
  rect("Lobby", 36, 32, 49, 40, { id: "lobby" }),
  rect("Open Office", 6, 8, 49, 31, { id: "office" }),
  rect("Garden", 0, 0, W - 1, H - 1, { id: "garden" }),
];
const spawn = [rect("Spawn", 20, 20, 35, 28)];

const tileLayer = (id, name, data) => ({ id, name, type: "tilelayer", width: W, height: H, x: 0, y: 0, opacity: 1, visible: true, data });
const objLayer = (id, name, objects) => ({ id, name, type: "objectgroup", draworder: "topdown", x: 0, y: 0, opacity: 1, visible: true, objects });

// Tiles you can walk onto (chairs, sofas, flowers...), marked in the tileset
const walkableTiles = [];
for (const o of Object.values(TILES.objects)) if (o.walkable) for (const row of o.ids) walkableTiles.push(...row);

const tmj = {
  type: "map", version: "1.10", tiledversion: "1.11.0", orientation: "orthogonal", renderorder: "right-down",
  width: W, height: H, tilewidth: S, tileheight: S, infinite: false, compressionlevel: -1,
  nextlayerid: 9, nextobjectid: nextId,
  layers: [
    tileLayer(1, "Floor", floor),
    tileLayer(2, "Rugs", rugs),
    tileLayer(3, "Walls", walls),
    tileLayer(4, "Furniture", furniture),
    tileLayer(5, "Decor", decor),
    tileLayer(6, "Above", above),
    objLayer(7, "Zones", zones),
    objLayer(8, "Spawn", spawn),
  ],
  tilesets: [{
    firstgid: FIRST_GID, name: "office-tiles", image: "office-tiles.png",
    imagewidth: TILES.columns * S, imageheight: TILES.rows * S,
    tilewidth: S, tileheight: S, margin: 0, spacing: 0, columns: TILES.columns, tilecount: TILES.columns * TILES.rows,
    tiles: walkableTiles.map((id) => ({ id, properties: [{ name: "walkable", type: "bool", value: true }] })),
  }],
};
fs.writeFileSync(OUT, JSON.stringify(tmj));
console.log("wrote", OUT, (fs.statSync(OUT).size / 1024).toFixed(1) + " KB");
console.log(g.map((row) => row.join("")).join("\n"));
