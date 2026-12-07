// map.js — the office layout, drawn as text so it's easy to read and edit.
// Later we'll replace this with a map made in the Tiled editor.
//
//   #  wall          .  floor        D  desk
//   m  meeting room  c  lounge rug   P  plant
const OFFICE_MAP = [
  "##############################",
  "#..................#mmmmmmmmm#",
  "#..DD..DD..DD......#mmmmmmmmm#",
  "#..................#mmmDDDmmm#",
  "#..................#mmmDDDmmm#",
  "#..DD..DD..DD......#mmmmmmmmm#",
  "#..................#mmmmmmmmm#",
  "#..................####m######",
  "#............................#",
  "#............................#",
  "#.....PP.............PP......#",
  "##########.#########.#########",
  "#PccccccccccccccccccccccccccP#",
  "#cccccccccccccccccccccccccccc#",
  "#cccccccccccccccccccccccccccc#",
  "#cccccccccccccccccccccccccccc#",
  "#cccccccccccccccccccccccccccc#",
  "#cccccccccccccccccccccccccccc#",
  "#PccccccccccccccccccccccccccP#",
  "##############################",
];

// Which character becomes which tile index in the tileset
const TILE_INDEX = { ".": 0, "#": 1, "D": 2, "m": 3, "P": 4, "c": 5 };

// Tiles you can't walk through
const SOLID_TILES = [1, 2, 4];

// Named areas — used for the HUD now, and for "everyone in this room can hear each other" later
const ZONE_NAMES = { m: "Meeting Room", c: "Lounge" };
