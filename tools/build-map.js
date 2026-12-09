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

const W = 46, H = 32, S = 16;
const FIRST_GID = 1;
const gidOf = (name, c = 0, r = 0) => {
  const o = TILES.objects[name];
  if (!o) throw new Error("unknown tile: " + name);
  return FIRST_GID + o.ids[r][c];
};

// ---------- 1. Room plan: what kind of floor (or wall) each cell is ----------
//   g grass   p path   w wood   u purple carpet   y grey carpet   b blue carpet
//   l lilac tiles   k kitchen tiles   # wall
// The layout is compact on purpose, so the whole building fits on one laptop screen:
//   top row:    four meeting rooms side by side (Meeting Room, Sky, Orchid, Pebble)
//   below them: a corridor, then the desks (left), kitchen, open floor with the entrance,
//               and the lounge (right)
const g = Array.from({ length: H }, () => Array(W).fill("g"));
const fill = (c0, r0, c1, r1, ch) => { for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) g[r][c] = ch; };

// The building: outer walls at columns 2 and 43, rows 2–4 (north, 3 tiles tall) and 25–27 (south)
fill(2, 2, 43, 27, "#");
fill(3, 5, 42, 24, "w");                 // inside: wooden floor everywhere to start with

// Top row: the four meeting rooms (rows 5–10), with a wall below them (rows 11–13)
// and walls between them (columns 15, 24 and 33). Each has a doorway in its bottom wall.
const ROOMS = [
  // [first col, last col, floor, doorway first col, doorway width]
  [3, 14, "l", 8, 3],                    // Meeting Room: the big one, 20 seats
  [16, 23, "b", 19, 2],                  // Sky Room, 12 seats
  [25, 32, "u", 28, 2],                  // Orchid Room, 12 seats
  [34, 42, "y", 37, 2],                  // Pebble Room, 12 seats
];
fill(3, 11, 42, 13, "#");
for (const c of [15, 24, 33]) fill(c, 5, c, 10, "#");
for (const [c0, c1, floorCh, door, doorW] of ROOMS) {
  fill(c0, 5, c1, 10, floorCh);
  fill(door, 11, door + doorW - 1, 13, "w");
}

// Bottom part (rows 14–24): corridor (rows 14–15), then desks, kitchen, open floor, lounge
fill(3, 16, 13, 24, "y");                // desks, grey carpet
fill(15, 16, 21, 21, "k");               // kitchen corner
fill(29, 16, 35, 23, "b");               // lounge: sofa corner, blue carpet
fill(37, 16, 42, 24, "l");               // lounge: games corner

// Front entrance through the south wall, and a garden path
fill(24, 25, 26, 27, "w");
fill(24, 28, 26, H - 1, "p");
fill(6, 28, 40, 28, "p");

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
  const window = c % 6 !== 0 && c % 6 !== 3 && c > 3 && c < W - 4 &&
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

// A desk island, `width` desks wide, back to back. Chairs above (facing down) and below (facing up).
// Both people in a column get the same kind of computer, so the monitors line up back to back.
function island(c, r, seed, width) {
  const kinds = ["", "Dual", "Laptop"];
  for (let i = 0; i < width; i++) {
    put("chairFront", c + i, r);
    put("deskBack" + kinds[(seed + i) % 3], c + i, r + 1);
    put("deskFront" + kinds[(seed + i) % 3], c + i, r + 2);
    put("chairBack", c + i, r + 3);
  }
}
function longTable(c, r, width) {
  for (let i = 0; i < width; i++) put(i === 0 ? "tableL" : i === width - 1 ? "tableR" : "tableM", c + i, r);
}

// ---------- 3. Furniture ----------
// Meeting rooms: a long table with chairs on both sides, a TV on the wall above, plants
for (const [c0, c1] of ROOMS) {
  const big = c1 - c0 > 10;
  const t0 = c0 + 1, len = big ? 10 : 6;           // table: 10 long (20 seats) or 6 long (12 seats)
  longTable(t0, 8, len);
  for (let c = t0; c < t0 + len; c++) { put("chairFront", c, 7); put("chairBack", c, 9); }
  hang("tv", Math.floor((c0 + c1) / 2), 3);
  put("plant", c0, 5); put("plantTall", c1, 9);
  if (big) { put("bookshelf", c0 + 1, 5); put("bookshelf", c0 + 2, 5); put("lamp", c1 - 1, 5); put("whiteboardEasel", c1, 6); put("plant", c0, 10); }
  else put("lamp", c1, 5);
}
hang("clock", 12, 3);
// On the rooms' bottom wall, facing the corridor
hang("whiteboard", 4, 12); hang("pictureOrange", 17, 12); hang("pictureLandscape", 31, 12); hang("pictureOrange", 40, 12);

// Desks: 20 seats in four groups (6 + 6 + 4 + 4), with walkways between them
island(4, 16, 0, 3);     // group A: 6 seats
island(9, 16, 1, 3);     // group B: 6 seats
island(4, 21, 2, 2);     // group C: 4 seats
island(9, 21, 0, 2);     // group D: 4 seats
put("printer", 13, 16); put("waterCooler", 13, 20); put("plantTall", 13, 23);

// Kitchen corner (cols 15–21, rows 16–21)
put("counter", 15, 16); put("counterSink", 16, 16); put("counterCoffee", 17, 16); put("counterFruit", 18, 16); put("counter", 19, 16);
put("fridge", 21, 16); put("waterCooler", 20, 16);
put("roundTable", 17, 19); put("stool", 16, 19); put("stool", 18, 19);
put("plant", 15, 21); put("plant", 21, 21);

// Lounge: sofa corner (cols 29–35) and games corner (cols 37–42)
put("sofaDown", 31, 17);
put("coffeeTable", 31, 19);
put("sofaUp", 31, 21);
put("armchairRight", 30, 19); put("armchairLeft", 34, 19);
put("plantTall", 29, 16); put("plant", 35, 16); put("lamp", 29, 23); put("flowerPot", 35, 23);
put("pingPong", 38, 17);
put("armchairDown", 38, 21); put("armchairDown", 40, 21); put("roundTable", 39, 22);
put("plant", 42, 16); put("plantTall", 42, 23); put("bookshelf", 37, 24);
put("plant", 23, 24); put("plant", 27, 24);   // either side of the entrance

// Garden: a thin strip all around (the building is what matters), trees, a pond, flowers
const trees = [
  ["treeRound", 0, 0], ["pine", 4, 0], ["treePink", 7, 0], ["pine", 11, 0], ["treeRound", 13, 0],
  ["pine", 26, 0], ["treeRound", 28, 0], ["pine", 32, 0], ["treePink", 35, 0], ["pine", 39, 0], ["treeRound", 44, 0],
  ["pine", 0, 9], ["pine", 1, 15], ["pine", 0, 21], ["pine", 44, 6], ["pine", 45, 12], ["pine", 44, 18], ["pine", 45, 23],
  ["treeRound", 0, 30], ["pine", 4, 30], ["treePink", 9, 30], ["pine", 14, 30], ["treeRound", 19, 30],
  ["treeRound", 28, 30], ["pine", 32, 30], ["treePink", 36, 30], ["pine", 40, 30], ["treeRound", 44, 30],
];
for (const [name, c, r] of trees) put(name, c, r);
put("pond", 20, 0);
put("bench", 17, 1); put("bench", 24, 1);
for (const [c, r] of [[1, 3], [44, 3], [0, 13], [45, 9], [1, 26], [44, 26], [2, 29], [42, 29], [12, 29], [34, 29]]) put("flowers", c, r, rugs);
for (const c of [7, 17, 22, 30, 38]) put("bush", c, 29);
put("bench", 10, 29); put("bench", 33, 29);

// ---------- 4. Zones (named areas), spawn area ----------
let nextId = 1;
const rect = (name, c0, r0, c1, r1, props = {}) => ({
  id: nextId++, name, x: c0 * S, y: r0 * S, width: (c1 - c0 + 1) * S, height: (r1 - r0 + 1) * S,
  rotation: 0, visible: true,
  properties: Object.entries(props).map(([n, v]) => ({ name: n, type: typeof v === "boolean" ? "bool" : "string", value: v })),
});
// Order matters: the first zone that contains a spot wins (rooms first, the garden last)
const zones = [
  rect("Meeting Room", 3, 5, 14, 10, { id: "m", private: true }),
  rect("Sky Room", 16, 5, 23, 10, { id: "sky", private: true }),
  rect("Orchid Room", 25, 5, 32, 10, { id: "orchid", private: true }),
  rect("Pebble Room", 34, 5, 42, 10, { id: "pebble", private: true }),
  rect("Kitchen", 15, 16, 21, 21, { id: "kitchen" }),
  rect("Lounge", 29, 16, 42, 24, { id: "lounge" }),
  rect("Open Office", 3, 5, 42, 27, { id: "office" }),
  rect("Garden", 0, 0, W - 1, H - 1, { id: "garden" }),
];
// New people appear somewhere on the open floor (big enough that 20–30 people don't all land
// next to each other and start video calls the moment they arrive)
const spawn = [rect("Spawn", 3, 14, 42, 24)];   // (only free tiles in it are used)
// What the camera fits on screen: the building, walls included (the garden may be cut off)
const view = [rect("View", 2, 2, 43, 27)];

const tileLayer = (id, name, data) => ({ id, name, type: "tilelayer", width: W, height: H, x: 0, y: 0, opacity: 1, visible: true, data });
const objLayer = (id, name, objects) => ({ id, name, type: "objectgroup", draworder: "topdown", x: 0, y: 0, opacity: 1, visible: true, objects });

// Tiles you can walk onto (chairs, sofas, flowers...), marked in the tileset.
// Seats also say which way you face when you sit on them.
const tileProps = [];
for (const o of Object.values(TILES.objects)) {
  if (!o.walkable) continue;
  for (const row of o.ids) for (const id of row) {
    const properties = [{ name: "walkable", type: "bool", value: true }];
    if (o.seat) properties.push({ name: "seat", type: "string", value: o.seat });
    tileProps.push({ id, properties });
  }
}

const tmj = {
  type: "map", version: "1.10", tiledversion: "1.11.0", orientation: "orthogonal", renderorder: "right-down",
  width: W, height: H, tilewidth: S, tileheight: S, infinite: false, compressionlevel: -1,
  nextlayerid: 10, nextobjectid: nextId,
  layers: [
    tileLayer(1, "Floor", floor),
    tileLayer(2, "Rugs", rugs),
    tileLayer(3, "Walls", walls),
    tileLayer(4, "Furniture", furniture),
    tileLayer(5, "Decor", decor),
    tileLayer(6, "Above", above),
    objLayer(7, "Zones", zones),
    objLayer(8, "Spawn", spawn),
    objLayer(9, "View", view),
  ],
  tilesets: [{
    firstgid: FIRST_GID, name: "office-tiles", image: "office-tiles.png",
    imagewidth: TILES.columns * S, imageheight: TILES.rows * S,
    tilewidth: S, tileheight: S, margin: 0, spacing: 0, columns: TILES.columns, tilecount: TILES.columns * TILES.rows,
    tiles: tileProps,
  }],
};
fs.writeFileSync(OUT, JSON.stringify(tmj));
console.log("wrote", OUT, (fs.statSync(OUT).size / 1024).toFixed(1) + " KB");
console.log(g.map((row) => row.join("")).join("\n"));
