// tools/draw-tiles.js — draws ALL the office art (floors, walls, furniture, garden) into
// public/assets/office-tiles.png, plus office-tiles.json which says where each object is.
// Run: node tools/draw-tiles.js        (then: node tools/build-map.js)
//
// Every tile is 16x16 pixels. The art is drawn with simple shapes (rectangles, ellipses,
// outlines) by the functions below, so changing a colour or a shape is a one-line edit.
// Objects can be bigger than one tile (a sofa is 3x1, a tree is 2x2): they get cut into tiles.
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const T = 16;

// ---------- Colours ----------
const C = {
  out: "#2c2e3a",
  // floors
  wood1: "#f3e2cc", wood2: "#e8d2b6", wood3: "#dcc3a3",
  purple1: "#7d80c4", purple2: "#878acb", purple3: "#7174b8",
  grey1: "#a3a8b2", grey2: "#acb1ba", grey3: "#989da8",
  blue1: "#6f9bd6", blue2: "#79a5dd", blue3: "#6690cc",
  lilac1: "#eef0f8", lilac2: "#e0e4f1",
  kit1: "#f7f7f5", kit2: "#e2e6eb",
  grass1: "#b9e3aa", grass2: "#a7d898", grass3: "#cdebbf",
  path1: "#e2dcd2", path2: "#cbc4b8",
  // walls
  wallTop: "#474c5b", wallTop2: "#3d4150", wallFace: "#5f6576", wallFace2: "#6b7183", base: "#3a3e4b",
  glass: "#a3dde8", glass2: "#d3f1f6", frame: "#eef2f6",
  // furniture
  desk: "#f5f6f9", deskTop: "#ffffff", deskEdge: "#d2d7df", deskLeg: "#9aa1ad",
  mon: "#2c2f38", screen: "#4b8cf0", screen2: "#a3cbff", screen3: "#56d39a", monBack: "#434855",
  key: "#c6cbd4",
  chair: "#363b48", chair2: "#4c5365", chair3: "#6a7287",
  sofa1: "#f2a681", sofa2: "#dc8d69", sofa3: "#fcc7a8", sofaOut: "#93563b",
  bsofa1: "#5f93d8", bsofa2: "#4a7cc2", bsofa3: "#8fb6ea", bsofaOut: "#2c4f80",
  table1: "#d99d63", table2: "#bd8150", table3: "#ecba84",
  shelf1: "#b37c48", shelf2: "#7c512c", shelf3: "#5e3b1f",
  leaf1: "#3d9850", leaf2: "#5bbd67", leaf3: "#8bdb8d", pot1: "#f4f4f4", pot2: "#cdd2d9",
  trunk: "#8b5b3c", trunk2: "#6d4329",
  tree0: "#2f7c40", tree1: "#47a656", tree2: "#64c06d", tree3: "#93dc90",
  pink0: "#c4527f", pink1: "#e77aa6", pink2: "#f59cc0", pink3: "#fcc9de",
  pine0: "#215f43", pine1: "#2e875a", pine2: "#47a873",
  shadow: "#9fcf90",
  water1: "#5db6e6", water2: "#8fd2f2", water3: "#c4ecfa", stone1: "#bbb5ab", stone2: "#9f998f",
  pp1: "#3aa864", pp2: "#2a7d4a",
  white: "#fbfbfc", red: "#e5534b", orange: "#f39a4c", yellow: "#f6d365", pink: "#f28bb5", green: "#56c271",
};

// ---------- A tiny drawing surface ----------
class Img {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.d = new Uint8Array(w * h * 4);
  }
  px(x, y, c) {
    x = Math.floor(x); y = Math.floor(y);
    if (!c || x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const o = (y * this.w + x) * 4;
    this.d[o] = parseInt(c.slice(1, 3), 16);
    this.d[o + 1] = parseInt(c.slice(3, 5), 16);
    this.d[o + 2] = parseInt(c.slice(5, 7), 16);
    this.d[o + 3] = 255;
  }
  rect(x, y, w, h, c) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.px(x + i, y + j, c); return this; }
  hline(x, y, w, c) { return this.rect(x, y, w, 1, c); }
  vline(x, y, h, c) { return this.rect(x, y, 1, h, c); }
  // Filled rectangle with a 1px outline
  box(x, y, w, h, fill, outline) { this.rect(x, y, w, h, outline); return this.rect(x + 1, y + 1, w - 2, h - 2, fill); }
  ellipse(cx, cy, rx, ry, c) {
    for (let y = Math.floor(cy - ry); y <= cy + ry; y++)
      for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
        const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.px(x, y, c);
      }
    return this;
  }
  // Filled ellipse with a 1px outline
  oval(cx, cy, rx, ry, fill, outline) { this.ellipse(cx, cy, rx, ry, outline); return this.ellipse(cx, cy, rx - 1, ry - 1, fill); }
  // Text pixel art: one letter per pixel, "." = transparent
  art(x, y, rows, palette) {
    rows.forEach((row, j) => [...row].forEach((ch, i) => ch !== "." && this.px(x + i, y + j, palette[ch])));
    return this;
  }
  flipX() {
    const f = new Img(this.w, this.h);
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
      const a = (y * this.w + x) * 4, b = (y * this.w + (this.w - 1 - x)) * 4;
      for (let k = 0; k < 4; k++) f.d[b + k] = this.d[a + k];
    }
    return f;
  }
}

// Repeatable "random" numbers, so the art is the same every time you run this
function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- Registry: every object, its size in tiles, and how it behaves ----------
// seat: which way you face when sitting on it ("down", "up", "left", "right", or "auto" = toward
// the furniture next to it), or none
const OBJECTS = []; // { name, w, h, img, walkable, aboveRows, seat }
function obj(name, w, h, draw, opts = {}) {
  const img = new Img(w * T, h * T);
  draw(img);
  OBJECTS.push({ name, w, h, img, walkable: !!opts.walkable, aboveRows: opts.aboveRows || 0, seat: opts.seat || null });
  return img;
}
function mirror(name, of, opts = {}) {
  const src = OBJECTS.find((o) => o.name === of);
  OBJECTS.push({ ...src, name, img: src.img.flipX(), ...opts });
}

// ===================== FLOORS =====================
obj("wood", 1, 1, (g) => {
  g.rect(0, 0, 16, 16, C.wood1);
  for (let band = 0; band < 4; band++) {
    g.hline(0, band * 4 + 3, 16, C.wood2);                 // gap between plank rows
    g.vline([0, 8, 4, 12][band], band * 4, 3, C.wood3);    // staggered plank ends
  }
  const r = rng(1);
  for (let i = 0; i < 10; i++) g.px(r() * 16, Math.floor(r() * 4) * 4 + Math.floor(r() * 3), C.wood2);
});
function carpet(name, c1, c2, c3) {
  obj(name, 1, 1, (g) => {
    g.rect(0, 0, 16, 16, c1);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      if (y % 2 === 0 && (x + y) % 4 === 0) g.px(x, y, c2);
      if (y % 2 === 1 && (x + 16 - y) % 8 === 0) g.px(x, y, c3);
    }
  });
}
carpet("carpetPurple", C.purple1, C.purple2, C.purple3);
carpet("carpetGrey", C.grey1, C.grey2, C.grey3);
carpet("carpetBlue", C.blue1, C.blue2, C.blue3);
obj("tileLilac", 1, 1, (g) => {
  g.rect(0, 0, 16, 16, C.lilac1);
  for (let i = 0; i < 16; i++) { g.px(i, 0, C.lilac2); g.px(0, i, C.lilac2); g.px(i, 8, C.lilac2); g.px(8, i, C.lilac2); }
});
obj("tileKitchen", 1, 1, (g) => {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) g.px(x, y, ((x >> 3) + (y >> 3)) % 2 ? C.kit2 : C.kit1);
});
for (const [name, seed] of [["grassA", 7], ["grassB", 21]]) {
  obj(name, 1, 1, (g) => {
    g.rect(0, 0, 16, 16, C.grass1);
    const r = rng(seed);
    for (let i = 0; i < 7; i++) { const x = r() * 15, y = 1 + r() * 14; g.px(x, y, C.grass2); g.px(x + 1, y - 1, C.grass2); }
    for (let i = 0; i < 5; i++) g.px(r() * 16, r() * 16, C.grass3);
  });
}
obj("path", 1, 1, (g) => {
  g.rect(0, 0, 16, 16, C.path2);
  for (const [x, y, w, h] of [[1, 1, 6, 6], [9, 1, 6, 5], [1, 9, 5, 6], [8, 8, 7, 7]]) {
    g.rect(x, y, w, h, C.path1);
    g.px(x, y, C.path2); g.px(x + w - 1, y + h - 1, C.path2); // rounded corners
  }
});

// ===================== WALLS =====================
obj("wallTop", 1, 1, (g) => {
  g.rect(0, 0, 16, 16, C.wallTop);
  const r = rng(3);
  for (let i = 0; i < 6; i++) g.px(r() * 16, r() * 16, C.wallTop2);
});
const faceHigh = (g) => { g.rect(0, 0, 16, 16, C.wallFace); g.rect(0, 0, 16, 2, C.wallTop2); g.hline(0, 2, 16, C.wallFace2); };
const faceLow = (g) => { g.rect(0, 0, 16, 16, C.wallFace); g.hline(0, 12, 16, C.wallFace2); g.rect(0, 13, 16, 3, C.base); };
obj("wallHigh", 1, 1, faceHigh);
obj("wallLow", 1, 1, faceLow);
obj("windowHigh", 1, 1, (g) => {
  faceHigh(g);
  g.rect(1, 4, 14, 12, C.frame);
  g.rect(2, 5, 12, 11, C.glass);
  g.rect(7, 5, 2, 11, C.frame);
  for (let i = 0; i < 4; i++) { g.px(3 + i, 9 - i, C.glass2); g.px(10 + i, 13 - i, C.glass2); }
});
obj("windowLow", 1, 1, (g) => {
  faceLow(g);
  g.rect(1, 0, 14, 11, C.frame);
  g.rect(2, 0, 12, 10, C.glass);
  g.rect(7, 0, 2, 10, C.frame);
  for (let i = 0; i < 4; i++) { g.px(3 + i, 6 - i, C.glass2); g.px(10 + i, 4 - i, C.glass2); }
  g.rect(0, 10, 16, 2, C.white);
});

// ===================== THINGS ON WALLS (Decor layer) =====================
obj("pictureOrange", 1, 1, (g) => {
  g.box(3, 3, 10, 9, C.white, C.out);
  g.ellipse(9, 7, 3, 3, C.orange); g.rect(4, 8, 4, 3, C.yellow);
});
obj("pictureLandscape", 1, 1, (g) => {
  g.box(2, 3, 12, 9, "#bfe6f5", C.shelf2);
  g.rect(3, 8, 10, 3, C.green); g.ellipse(6, 8, 3, 2, C.leaf1); g.ellipse(11, 5, 1.5, 1.5, C.yellow);
});
obj("clock", 1, 1, (g) => {
  g.oval(8, 7, 5, 5, C.white, C.out);
  g.vline(8, 4, 4, C.out); g.hline(8, 7, 3, C.red);
});
obj("tv", 2, 1, (g) => {
  g.box(2, 2, 28, 13, "#26314a", C.out);
  g.rect(4, 4, 24, 9, "#33507e");
  g.rect(5, 5, 9, 3, C.screen2); g.rect(16, 5, 10, 7, C.screen); g.rect(5, 9, 9, 3, C.screen3);
});
obj("whiteboard", 2, 1, (g) => {
  g.box(1, 2, 30, 12, C.white, "#8a93a3");
  g.hline(4, 5, 10, C.screen); g.hline(4, 7, 14, C.screen); g.hline(4, 9, 7, C.red);
  g.box(20, 4, 8, 6, C.white, C.green); g.hline(22, 7, 4, C.green);
  g.rect(3, 13, 26, 2, "#b6bcc7");
});

// ===================== OFFICE FURNITURE =====================
// Desk islands: the upper desk's person sits above it (we see the BACK of their monitor),
// the lower desk's person sits below it (we see the screen). Pushed together, the two monitors
// stand back to back in the middle of the island. Each seat gets the same kind of computer on
// both sides ("", "Dual" or "Laptop"), centred, with the keyboard right in front of the person.
function screenLines(g, x, y, w, h, seed) {
  const r = rng(seed);
  for (let j = 0; j < h; j += 2) g.hline(x, y + j, 2 + Math.floor(r() * (w - 2)), [C.screen2, C.screen3, C.screen2][(j / 2) % 3]);
}
for (const [variant, seed] of [["", 1], ["Dual", 2], ["Laptop", 3]]) {
  // Lower desk: person sits below, facing up, sees the screen
  obj("deskFront" + variant, 1, 1, (g) => {
    g.rect(0, 0, 16, 12, C.desk);
    g.rect(0, 12, 16, 2, C.deskEdge);
    g.vline(1, 14, 2, C.deskLeg); g.vline(14, 14, 2, C.deskLeg);
    if (variant === "") {
      g.box(3, 0, 10, 7, C.screen, C.mon); screenLines(g, 4, 1, 7, 5, seed);
      g.rect(7, 7, 2, 1, C.mon); g.hline(6, 8, 4, C.mon);
    } else if (variant === "Dual") {
      g.box(1, 0, 7, 6, C.screen, C.mon); g.box(8, 0, 7, 6, C.screen, C.mon);
      screenLines(g, 2, 1, 4, 4, seed); screenLines(g, 9, 1, 4, 4, seed + 5);
      g.rect(7, 6, 2, 1, C.mon); g.hline(6, 7, 4, C.mon);
    } else {
      g.box(4, 1, 8, 6, C.screen, "#8e96a3"); screenLines(g, 5, 2, 5, 4, seed);
      g.box(3, 7, 10, 3, "#d3d8df", "#8e96a3");
    }
    if (variant !== "Laptop") { g.rect(5, 10, 6, 1, C.key); g.px(12, 10, C.key); }
  });
  // Upper desk: person sits above, facing down; we see the back of their monitor
  obj("deskBack" + variant, 1, 1, (g) => {
    g.rect(0, 0, 16, 16, C.desk);
    g.hline(0, 0, 16, C.deskEdge);
    if (variant === "") {
      g.hline(6, 7, 4, C.mon); g.rect(7, 8, 2, 1, C.mon);
      g.box(3, 9, 10, 7, C.monBack, C.mon);
    } else if (variant === "Dual") {
      g.hline(6, 8, 4, C.mon); g.rect(7, 9, 2, 1, C.mon);
      g.box(1, 10, 7, 6, C.monBack, C.mon); g.box(8, 10, 7, 6, C.monBack, C.mon);
    } else {
      // The open lid stands upright at the far edge of the desk, so from this side we see its
      // back (with a logo) standing up, hiding the keyboard; only the base's corners peek out
      g.rect(3, 7, 10, 2, "#aab1bc");                 // base, sticking out either side of the lid
      g.box(4, 3, 8, 10, "#c9ced6", "#7d8593");        // back of the lid, upright
      g.hline(5, 4, 6, "#dde1e7");                     // light catching its top edge
      g.ellipse(8, 8, 1.5, 1.5, C.white);              // logo
      g.hline(4, 13, 8, "#6d7480");                    // hinge
      g.hline(4, 14, 8, C.deskEdge);                   // its shadow on the desk
    }
    if (variant !== "Laptop") { g.rect(5, 4, 6, 1, C.key); g.px(3, 4, C.key); }
  });
}

// Office chairs. "Front": the person faces down (toward you). "Back": the person faces up.
obj("chairFront", 1, 1, (g) => {
  g.box(4, 3, 8, 6, C.chair2, C.out); g.hline(5, 4, 6, C.chair3);
  g.box(3, 8, 10, 5, C.chair, C.out);
  g.rect(7, 13, 2, 1, C.out); g.hline(5, 14, 6, C.out);
  g.px(4, 15, C.out); g.px(11, 15, C.out); g.px(7, 15, C.out); g.px(8, 15, C.out);
}, { walkable: true, seat: "down" });
obj("chairBack", 1, 1, (g) => {
  g.box(3, 0, 10, 4, C.chair, C.out);
  g.box(4, 3, 8, 7, C.chair2, C.out); g.hline(5, 4, 6, C.chair3);
  g.rect(7, 10, 2, 1, C.out); g.hline(5, 11, 6, C.out);
  g.px(4, 12, C.out); g.px(11, 12, C.out); g.px(7, 12, C.out); g.px(8, 12, C.out);
}, { walkable: true, seat: "up" });

// Long white meeting table: left end, middle, right end
for (const part of ["L", "M", "R"]) {
  obj("table" + part, 1, 1, (g) => {
    g.rect(0, 2, 16, 10, C.desk);
    g.hline(0, 2, 16, C.deskEdge);
    g.rect(0, 12, 16, 2, C.deskEdge);
    if (part === "L") { g.vline(0, 2, 12, C.deskEdge); g.vline(1, 14, 2, C.deskLeg); }
    if (part === "R") { g.vline(15, 2, 12, C.deskEdge); g.vline(14, 14, 2, C.deskLeg); }
    if (part === "M") { g.box(4, 5, 4, 3, C.white, C.deskEdge); g.box(10, 6, 3, 3, C.white, "#9aa1ad"); }
  });
}
obj("receptionDesk", 3, 1, (g) => {
  g.box(0, 1, 48, 7, C.white, "#c3c9d2");
  g.box(0, 7, 48, 8, C.table1, C.table2);
  for (let x = 8; x < 48; x += 8) g.vline(x, 8, 6, C.table2);
  g.box(30, 0, 11, 6, C.monBack, C.mon);
  g.rect(5, 2, 3, 2, C.pot2); g.ellipse(6.5, 1.5, 2.5, 1.8, C.leaf2);
});
obj("bookshelf", 1, 1, (g) => {
  g.box(1, 0, 14, 16, C.shelf1, C.shelf2);
  const r = rng(11);
  for (const top of [1, 8]) {
    g.rect(2, top, 12, 6, C.shelf3);
    for (let x = 2; x < 14;) {
      const w = 1 + Math.floor(r() * 2), h = 4 + Math.floor(r() * 3);
      g.rect(x, top + 6 - h, w, h, [C.red, C.screen, C.yellow, C.green, C.white, C.orange, C.pink][Math.floor(r() * 7)]);
      x += w + (r() < 0.2 ? 1 : 0);
    }
  }
});
obj("whiteboardEasel", 1, 1, (g) => {
  g.vline(3, 10, 6, "#7c8494"); g.vline(12, 10, 6, "#7c8494");
  g.box(1, 1, 14, 10, C.white, "#7c8494");
  g.hline(3, 3, 6, C.screen); g.hline(3, 5, 9, C.red); g.rect(9, 6, 4, 3, C.green);
});
obj("printer", 1, 1, (g) => {
  g.box(3, 3, 10, 4, C.white, C.out);
  g.box(2, 6, 12, 7, "#d1d5db", C.out);
  g.hline(3, 9, 10, "#9ca3af"); g.px(11, 8, C.green);
  g.rect(5, 13, 6, 1, C.white);
});
obj("waterCooler", 1, 1, (g) => {
  g.box(5, 0, 6, 6, "#a8dcf5", C.out); g.rect(6, 4, 4, 1, "#5fb0e0");
  g.box(4, 5, 8, 10, "#e9edf0", C.out); g.px(6, 7, C.red); g.px(9, 7, C.screen); g.hline(5, 11, 6, "#c4cbd2");
});
obj("lamp", 1, 1, (g) => {
  g.oval(8, 14, 3.5, 1.5, "#5a5f6b", C.out);
  g.vline(8, 5, 9, "#5a5f6b");
  g.rect(5, 1, 6, 5, C.yellow); g.hline(4, 5, 8, "#e8b84a"); g.hline(6, 0, 4, "#e8b84a");
});

// Sofas: facing down (you see the seat) and facing up (you see the backrest)
function sofaDown(g, p, w) {
  g.box(0, 2, w, 13, p[0], p[3]);
  g.rect(1, 3, w - 2, 5, p[1]); g.hline(2, 3, w - 4, p[2]);
  for (let x = 4 + 13; x < w - 4; x += 13) g.vline(x, 8, 5, p[1]);
  g.box(0, 4, 4, 11, p[1], p[3]); g.box(w - 4, 4, 4, 11, p[1], p[3]);
  g.hline(1, 13, w - 2, p[1]);
}
function sofaUp(g, p, w) {
  g.box(0, 1, w, 13, p[0], p[3]);
  for (let x = 4 + 13; x < w - 4; x += 13) g.vline(x, 2, 5, p[1]);
  g.rect(1, 7, w - 2, 6, p[1]); g.hline(2, 7, w - 4, p[2]);
  g.box(0, 1, 4, 13, p[1], p[3]); g.box(w - 4, 1, 4, 13, p[1], p[3]);
}
const PEACH = [C.sofa1, C.sofa2, C.sofa3, C.sofaOut];
const BLUE = [C.bsofa1, C.bsofa2, C.bsofa3, C.bsofaOut];
obj("sofaDown", 3, 1, (g) => sofaDown(g, PEACH, 48), { walkable: true, seat: "down" });
obj("sofaUp", 3, 1, (g) => sofaUp(g, PEACH, 48), { walkable: true, seat: "up" });
obj("sofaBlueDown", 3, 1, (g) => sofaDown(g, BLUE, 48), { walkable: true, seat: "down" });
obj("armchairDown", 1, 1, (g) => sofaDown(g, PEACH, 16), { walkable: true, seat: "down" });
obj("armchairRight", 1, 1, (g) => { // backrest on the left, you sit facing right
  g.box(2, 1, 13, 14, C.sofa1, C.sofaOut);
  g.box(2, 1, 5, 14, C.sofa2, C.sofaOut); g.vline(3, 2, 12, C.sofa3);
  g.box(2, 1, 13, 4, C.sofa2, C.sofaOut); g.box(2, 11, 13, 4, C.sofa2, C.sofaOut);
}, { walkable: true, seat: "right" });
mirror("armchairLeft", "armchairRight", { seat: "left" });
obj("coffeeTable", 3, 1, (g) => {
  g.box(2, 3, 44, 8, C.table1, C.table2); g.hline(4, 4, 40, C.table3);
  g.rect(3, 11, 42, 2, C.table2);
  g.rect(5, 13, 2, 2, C.table2); g.rect(41, 13, 2, 2, C.table2);
  g.box(10, 5, 3, 3, C.white, "#9aa1ad"); g.box(27, 5, 8, 4, C.yellow, "#d8ae3a"); g.box(36, 6, 3, 3, C.white, "#9aa1ad");
});
obj("roundTable", 1, 1, (g) => {
  g.oval(8, 7, 7, 5, C.white, "#b8bfca"); g.ellipse(8, 6, 5, 3, "#ffffff");
  g.rect(7, 12, 2, 2, "#8a93a3"); g.hline(5, 14, 6, "#8a93a3");
  g.box(4, 5, 3, 3, C.white, "#9aa1ad"); g.px(5, 6, C.trunk);
});
obj("stool", 1, 1, (g) => {
  g.rect(7, 10, 2, 4, "#8a93a3"); g.hline(5, 14, 6, "#8a93a3");
  g.oval(8, 8, 5, 3.5, C.orange, "#b5622a"); g.hline(5, 7, 5, "#f8b77a");
}, { walkable: true, seat: "auto" }); // "auto": face the table next to it
obj("pingPong", 3, 2, (g) => {
  g.box(1, 2, 46, 22, C.pp1, "#1e6a3b");
  g.rect(3, 4, 42, 1, C.white); g.rect(3, 21, 42, 1, C.white); g.rect(3, 4, 1, 18, C.white); g.rect(44, 4, 1, 18, C.white);
  g.rect(4, 12, 40, 1, C.white);
  g.rect(23, 0, 2, 25, C.frame); g.vline(25, 1, 24, "#9aa1ad");
  g.rect(2, 24, 44, 3, C.pp2);
  g.rect(4, 27, 2, 4, C.out); g.rect(42, 27, 2, 4, C.out);
  g.oval(11, 9, 2.5, 2.5, C.red, "#9b2d28"); g.oval(37, 16, 2.5, 2.5, C.red, "#9b2d28"); g.oval(30, 7, 1, 1, C.white, C.white);
});

// Kitchen
function counter(g) {
  g.rect(0, 0, 16, 5, "#d5d9e0"); g.hline(0, 0, 16, "#e9ecf0");
  g.rect(0, 5, 16, 11, "#fafafa");
  g.box(1, 6, 7, 9, "#fafafa", "#c7ccd4"); g.box(8, 6, 7, 9, "#fafafa", "#c7ccd4");
  g.px(6, 10, "#9aa1ad"); g.px(9, 10, "#9aa1ad");
}
obj("counter", 1, 1, counter);
obj("counterSink", 1, 1, (g) => { counter(g); g.box(3, 1, 10, 4, "#b9c0ca", "#8e96a3"); g.rect(7, 0, 2, 2, C.out); });
obj("counterCoffee", 1, 1, (g) => {
  counter(g); g.box(4, 0, 8, 6, C.out, "#15161c"); g.px(10, 2, C.red); g.rect(6, 3, 3, 2, "#5a3a26");
});
obj("counterFruit", 1, 1, (g) => {
  counter(g); g.oval(8, 2.5, 5, 2.5, C.white, "#b8bfca");
  g.ellipse(6, 2, 1.5, 1.5, C.red); g.ellipse(9, 2, 1.5, 1.5, C.orange); g.ellipse(11, 3, 1.2, 1.2, C.yellow);
});
obj("fridge", 1, 2, (g) => {
  g.box(1, 1, 14, 30, "#f2f4f7", "#9aa1ad");
  g.hline(2, 12, 12, "#c3c9d2");
  g.vline(12, 4, 6, "#9aa1ad"); g.vline(12, 15, 8, "#9aa1ad");
  g.box(4, 16, 4, 3, C.yellow, "#d8ae3a"); // a sticky note
});

// Plants
obj("plant", 1, 1, (g) => {
  g.box(5, 10, 6, 6, C.pot1, C.pot2); g.hline(4, 10, 8, C.pot2);
  g.ellipse(8, 6, 6, 4.5, C.leaf1);
  g.ellipse(5.5, 5, 3, 2.5, C.leaf2); g.ellipse(10.5, 5.5, 3, 2.5, C.leaf2); g.ellipse(8, 3.5, 2.5, 2, C.leaf2);
  g.px(5, 4, C.leaf3); g.px(10, 4, C.leaf3); g.px(8, 2, C.leaf3);
});
obj("plantTall", 1, 2, (g) => {
  g.box(4, 25, 8, 7, C.pot1, C.pot2); g.hline(3, 25, 10, C.pot2);
  g.vline(8, 6, 19, C.leaf1); g.vline(6, 10, 15, C.leaf1); g.vline(10, 12, 13, C.leaf1);
  for (const [x, y] of [[8, 4], [5, 8], [11, 9], [4, 14], [12, 15], [6, 19], [10, 20], [8, 12]]) {
    g.ellipse(x, y, 3, 2, C.leaf2); g.px(x - 1, y - 1, C.leaf3);
  }
}, { aboveRows: 1 });
obj("flowerPot", 1, 1, (g) => {
  g.box(5, 10, 6, 6, "#e98a5d", "#b8613a");
  g.ellipse(8, 7, 5, 3.5, C.leaf1);
  for (const [x, y] of [[6, 5], [9, 4], [11, 7], [5, 8], [8, 7]]) { g.ellipse(x, y, 1.6, 1.6, C.pink); g.px(x, y, C.yellow); }
});

// ===================== GARDEN =====================
function roundTree(g, p) {
  g.ellipse(16, 29, 10, 2.5, C.shadow);
  g.box(14, 20, 4, 10, C.trunk, C.trunk2);
  g.ellipse(16, 12, 14, 11.5, p[0]);
  g.ellipse(16, 12, 13, 10.5, p[1]);
  g.ellipse(11, 9, 6, 4.5, p[2]); g.ellipse(21, 8, 5, 4, p[2]); g.ellipse(16, 15, 7, 4, p[2]);
  g.ellipse(9.5, 7.5, 2.5, 1.5, p[3]); g.ellipse(20, 6, 2, 1.2, p[3]); g.ellipse(15, 13.5, 2, 1, p[3]);
}
obj("treeRound", 2, 2, (g) => roundTree(g, [C.tree0, C.tree1, C.tree2, C.tree3]), { aboveRows: 1 });
obj("treePink", 2, 2, (g) => roundTree(g, [C.pink0, C.pink1, C.pink2, C.pink3]), { aboveRows: 1 });
obj("pine", 1, 2, (g) => {
  g.ellipse(8, 30, 6, 1.8, C.shadow);
  g.box(7, 24, 3, 7, C.trunk, C.trunk2);
  for (let i = 0; i < 4; i++) {
    const top = 1 + i * 6, h = 9, half = 3 + i * 1.3;
    for (let y = 0; y < h; y++) {
      const w = (half * (y + 1)) / h;
      g.hline(Math.round(8 - w) - 1, top + y, Math.round(w * 2) + 2, C.pine0);
      g.hline(Math.round(8 - w), top + y, Math.round(w * 2), y < h / 2 ? C.pine2 : C.pine1);
    }
  }
}, { aboveRows: 1 });
obj("bush", 1, 1, (g) => {
  g.ellipse(8, 14, 7, 2, C.shadow);
  g.ellipse(8, 9, 7.5, 6, C.tree0); g.ellipse(8, 9, 6.5, 5, C.tree1);
  g.ellipse(6, 7, 3, 2.5, C.tree2); g.ellipse(11, 8, 2.5, 2, C.tree2); g.px(5, 6, C.tree3); g.px(11, 7, C.tree3);
});
obj("flowers", 1, 1, (g) => {
  const r = rng(5);
  for (let i = 0; i < 6; i++) {
    const x = 2 + r() * 12, y = 2 + r() * 12, c = [C.pink, C.yellow, C.white, C.red][i % 4];
    g.px(x, y + 1, C.leaf1); g.px(x, y, c); g.px(x - 1, y, c); g.px(x + 1, y, c); g.px(x, y - 1, c);
  }
}, { walkable: true });
obj("pond", 3, 2, (g) => {
  g.ellipse(24, 16, 23.5, 15.5, C.stone2);
  g.ellipse(24, 16, 22.5, 14.5, C.stone1);
  g.ellipse(24, 16.5, 19.5, 11.5, C.water1);
  g.ellipse(20, 13, 10, 4, C.water2); g.hline(14, 12, 6, C.water3); g.hline(28, 21, 5, C.water3);
  for (const [x, y] of [[33, 14], [13, 20], [29, 22]]) { g.ellipse(x, y, 2.5, 1.8, C.leaf2); g.px(x, y, C.leaf1); }
  g.ellipse(14, 19, 1, 1, C.pink);
  const r = rng(9);
  for (let i = 0; i < 18; i++) { const a = r() * Math.PI * 2; g.px(24 + Math.cos(a) * 21.5, 16 + Math.sin(a) * 13.8, C.stone2); }
});
obj("bench", 2, 1, (g) => {
  g.box(1, 3, 30, 4, C.table1, C.table2); g.box(1, 7, 30, 4, C.table1, C.table2);
  g.rect(3, 11, 2, 4, C.out); g.rect(27, 11, 2, 4, C.out);
}, { walkable: true, seat: "down" });

// ---------- Pack everything into one sheet (16 tiles wide), then save ----------
const COLS = 16;
let cx = 0, cy = 0, shelfH = 0;
const placed = [];
for (const o of OBJECTS) {
  if (cx + o.w > COLS) { cx = 0; cy += shelfH; shelfH = 0; }
  placed.push({ o, col: cx, row: cy });
  cx += o.w;
  shelfH = Math.max(shelfH, o.h);
}
const rows = cy + shelfH;
const sheet = new Img(COLS * T, rows * T);
const manifest = { tileSize: T, columns: COLS, rows, objects: {} };
for (const { o, col, row } of placed) {
  for (let y = 0; y < o.h * T; y++) for (let x = 0; x < o.w * T; x++) {
    const a = (y * o.img.w + x) * 4, b = ((row * T + y) * sheet.w + col * T + x) * 4;
    for (let k = 0; k < 4; k++) sheet.d[b + k] = o.img.d[a + k];
  }
  // ids[r][c] = tile number in the sheet for that part of the object
  const ids = [];
  for (let r = 0; r < o.h; r++) ids.push(Array.from({ length: o.w }, (_, c) => (row + r) * COLS + col + c));
  manifest.objects[o.name] = { w: o.w, h: o.h, ids, walkable: o.walkable, aboveRows: o.aboveRows, seat: o.seat };
}

function savePng(img, file) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.w, 0); ihdr.writeUInt32BE(img.h, 4); ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc(img.h * (img.w * 4 + 1)); // each row starts with filter byte 0
  for (let y = 0; y < img.h; y++) Buffer.from(img.d.buffer, y * img.w * 4, img.w * 4).copy(raw, y * (img.w * 4 + 1) + 1);
  fs.writeFileSync(file, Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
  ]));
}
const dir = path.join(__dirname, "../public/assets");
savePng(sheet, path.join(dir, "office-tiles.png"));
fs.writeFileSync(path.join(dir, "office-tiles.json"), JSON.stringify(manifest, null, 1));
console.log(`office-tiles.png: ${OBJECTS.length} objects, ${COLS}x${rows} tiles`);
