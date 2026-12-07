// map.js — the office layout, drawn as text so it's easy to read and edit.
// Later we'll replace this with a map made in the Tiled editor.
//
//   #  wall          .  floor        D  desk
//   m  meeting room  h  huddle room  c  lounge rug   P  plant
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
  "#ccccccccccccccccccc##########",
  "#ccccccccccccccccccc#hhhhhhhh#",
  "#ccccccccccccccccccc#hhhDDhhh#",
  "#ccccccccccccccccccchhhhDDhhh#",
  "#ccccccccccccccccccc#hhhhhhhh#",
  "#Pcccccccccccccccccc#hhhhhhhh#",
  "##############################",
];

// Which character becomes which tile index in the tileset
const TILE_INDEX = { ".": 0, "#": 1, "D": 2, "m": 3, "P": 4, "c": 5, "h": 6 };

// Tiles you can't walk through
const SOLID_TILES = [1, 2, 4];

// Named areas, shown in the top bar
const ZONE_NAMES = { m: "Meeting Room", h: "Huddle Room", c: "Lounge" };

// Private rooms: everyone inside is in one call, and nobody outside can hear in.
// (The lounge is NOT private: it uses normal walk-up-to-someone proximity.)
const PRIVATE_ROOMS = ["m", "h"];

// Signs drawn on the floor at the top of each room (tile column/row of the sign's centre)
const ROOM_SIGNS = [
  { text: "Meeting Room", col: 24.5, row: 1.5 },
  { text: "Huddle Room", col: 25, row: 14.5 },
];

const MAP_TILE_SIZE = 32;

// Which map letter is at this pixel position? (e.g. "m", "c", ".")
function tileCharAt(x, y) {
  const col = Math.floor(x / MAP_TILE_SIZE);
  const row = Math.floor(y / MAP_TILE_SIZE);
  return OFFICE_MAP[row]?.[col];
}

// Which private room is this position in? Returns "m", "h", or null (not in a room).
function privateRoomAt(x, y) {
  const ch = tileCharAt(x, y);
  return PRIVATE_ROOMS.includes(ch) ? ch : null;
}

// Let the Node server use this same file (in the browser, "module" doesn't exist, so this is skipped)
if (typeof module !== "undefined") {
  module.exports = { OFFICE_MAP, PRIVATE_ROOMS, ZONE_NAMES, tileCharAt, privateRoomAt };
}
