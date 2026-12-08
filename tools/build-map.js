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

const W = 46, H = 38, S = 16;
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

// The building: outer walls at columns 5 and 40, rows 5–7 (north, 3 tiles tall) and 30–32 (south)
fill(5, 5, 40, 32, "#");
fill(6, 8, 39, 29, "w");                 // inside: wooden floor everywhere to start with

// Space 1: the Meeting Room (top left), the only walled room
fill(6, 8, 18, 15, "l");
fill(19, 8, 19, 18, "#");                // its right wall
fill(6, 16, 19, 18, "#");                // its bottom wall...
fill(11, 16, 13, 18, "w");               // ...with a door

// Space 2: the work area. Desks in four groups, plus a kitchen corner
fill(20, 8, 27, 12, "k");                // kitchen corner (top middle)
fill(29, 9, 39, 16, "u");                // desks, group A and B (top right), purple carpet
fill(7, 20, 17, 27, "y");                // desks, group C and D (bottom left), grey carpet

// Space 3: the lounge (bottom right)
fill(21, 21, 31, 28, "b");               // sofa corner, blue carpet
fill(33, 20, 39, 28, "l");               // games corner

// Front entrance through the south wall, and a garden path
fill(28, 30, 30, 32, "w");
fill(28, 33, 30, H - 1, "p");
fill(8, 33, 38, 34, "p");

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
  const window = c % 6 !== 0 && c % 6 !== 3 && c > 6 && c < 39 &&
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
// Meeting Room (cols 6–18, rows 8–15): 20-seat table, TV, whiteboard
longTable(7, 12, 10);
for (let c = 7; c <= 16; c++) { put("chairFront", c, 11); put("chairBack", c, 13); }
hang("tv", 11, 6);
put("whiteboardEasel", 18, 9);
put("plant", 6, 8); put("bookshelf", 7, 8); put("bookshelf", 8, 8); put("lamp", 16, 8);
put("plantTall", 18, 14); put("plant", 6, 15);
hang("clock", 15, 7);

// Work area: 20 desk seats in four groups (6 + 6 + 4 + 4)
island(30, 10, 0, 3);    // group A: 6 seats
island(35, 10, 1, 3);    // group B: 6 seats
island(9, 21, 2, 2);     // group C: 4 seats
island(14, 21, 0, 2);    // group D: 4 seats
put("plant", 29, 9); put("plantTall", 39, 15); put("plant", 39, 9); put("printer", 34, 16);
put("whiteboardEasel", 7, 20); put("plant", 17, 20); put("plantTall", 7, 26); put("waterCooler", 17, 27);
hang("pictureOrange", 31, 6); hang("pictureLandscape", 37, 6);
hang("whiteboard", 12, 17);   // on the Meeting Room's outside wall, facing the desks

// Kitchen corner (cols 20–27, rows 8–12)
put("counter", 20, 8); put("counterSink", 21, 8); put("counterCoffee", 22, 8); put("counterFruit", 23, 8); put("counter", 24, 8);
put("fridge", 26, 7);
put("roundTable", 22, 11); put("stool", 21, 11); put("stool", 23, 11);
put("plant", 27, 12); put("waterCooler", 25, 8);

// Lounge: sofa corner (cols 21–31) and games corner (cols 33–39)
put("sofaDown", 24, 22);
put("coffeeTable", 24, 24);
put("sofaUp", 24, 26);
put("armchairRight", 22, 24); put("armchairLeft", 28, 24);
put("plantTall", 21, 21); put("plant", 31, 21); put("flowerPot", 31, 28); put("lamp", 21, 28);
put("bookshelf", 30, 21);
put("pingPong", 34, 21);
put("armchairDown", 34, 25); put("armchairDown", 36, 25); put("roundTable", 35, 26);
put("plant", 39, 20); put("plantTall", 39, 27); put("bookshelf", 33, 28);
put("plant", 27, 29); put("plant", 31, 29);   // either side of the entrance

// Garden: trees all around, a pond with benches at the top, flowers, bushes
const trees = [
  ["treeRound", 0, 0], ["pine", 3, 1], ["treePink", 7, 0], ["pine", 11, 1], ["treeRound", 13, 2],
  ["pine", 27, 1], ["treeRound", 30, 0], ["pine", 34, 1], ["treePink", 37, 0], ["pine", 41, 1], ["treeRound", 43, 2],
  ["pine", 1, 6], ["treeRound", 1, 10], ["pine", 3, 15], ["treePink", 0, 19], ["pine", 2, 24], ["treeRound", 1, 28],
  ["pine", 42, 6], ["treeRound", 42, 10], ["pine", 44, 15], ["treeRound", 42, 19], ["pine", 43, 24], ["treePink", 42, 28],
  ["treeRound", 1, 34], ["pine", 6, 35], ["treeRound", 11, 35], ["pine", 16, 36], ["treePink", 20, 35],
  ["pine", 34, 36], ["treeRound", 36, 35], ["pine", 41, 34], ["treeRound", 43, 35],
];
for (const [name, c, r] of trees) put(name, c, r);
put("pond", 18, 1);
put("bench", 15, 2); put("bench", 22, 2);
for (const [c, r] of [[5, 3], [25, 3], [39, 3], [3, 12], [3, 21], [42, 13], [42, 22], [9, 36], [24, 36], [32, 36], [3, 31]]) {
  put("flowers", c, r, rugs);
}
for (const c of [6, 10, 14, 18, 22, 32, 36]) put("bush", c, 35);
put("bench", 24, 34); put("bench", 33, 34);

// ---------- 4. Zones (named areas), spawn area ----------
let nextId = 1;
const rect = (name, c0, r0, c1, r1, props = {}) => ({
  id: nextId++, name, x: c0 * S, y: r0 * S, width: (c1 - c0 + 1) * S, height: (r1 - r0 + 1) * S,
  rotation: 0, visible: true,
  properties: Object.entries(props).map(([n, v]) => ({ name: n, type: typeof v === "boolean" ? "bool" : "string", value: v })),
});
// Order matters: the first zone that contains a spot wins (rooms first, the garden last)
const zones = [
  rect("Meeting Room", 6, 8, 18, 15, { id: "m", private: true }),
  rect("Kitchen", 20, 8, 27, 12, { id: "kitchen" }),
  rect("Lounge", 20, 20, 39, 29, { id: "lounge" }),
  rect("Open Office", 6, 8, 39, 32, { id: "office" }),
  rect("Garden", 0, 0, W - 1, H - 1, { id: "garden" }),
];
// New people appear somewhere on the open floor (big enough that 20–30 people don't all land
// next to each other and start video calls the moment they arrive)
const spawn = [rect("Spawn", 20, 13, 39, 19)];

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
    tiles: tileProps,
  }],
};
fs.writeFileSync(OUT, JSON.stringify(tmj));
console.log("wrote", OUT, (fs.statSync(OUT).size / 1024).toFixed(1) + " KB");
console.log(g.map((row) => row.join("")).join("\n"));
