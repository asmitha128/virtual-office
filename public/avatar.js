// avatar.js — draws the little pixel-art people, in code (no image files).
//
// A "look" is 4 numbers: { skin, hair, style, shirt }, each an index into the lists below.
// From a look we draw a sprite sheet: 4 directions x 4 frames (standing, step, other step, sitting),
// each frame 16x24 pixels (shown at 2x in the game).
//
// The same file runs in the browser (game + join-screen preview) and on the server,
// which only uses the lists to check that a look someone sends is valid.

const AVATAR = {
  W: 16,
  H: 24,
  DIRS: ["down", "left", "right", "up"], // rows of the sprite sheet
  FRAMES: 4,                             // columns: 0 = standing, 1 and 2 = walking, 3 = sitting
  SIT: 3,
  SKINS: [["#f7dcc0", "#e8c3a2"], ["#eec39b", "#d9a67c"], ["#c98f62", "#b07548"], ["#9c6741", "#83532f"], ["#6b4630", "#553522"]],
  HAIRS: [["#2a2221", "#1a1414"], ["#5b3a26", "#432a1b"], ["#a3642f", "#854f22"], ["#e3b85e", "#c99b43"], ["#c4452f", "#9e3423"], ["#8a8e99", "#6f737e"]],
  STYLES: ["Short", "Long", "Bun"],
  SHIRTS: [["#3d6fd6", "#2f58ad"], ["#e5534b", "#c13e37"], ["#3aa864", "#2c8a50"], ["#f2a33a", "#d6872a"], ["#8a5cd6", "#6f45b5"], ["#363b48", "#262a35"], ["#f28bb5", "#d86f9a"], ["#f2f2f2", "#cfd3da"]],
  PANTS: ["#3b4466", "#2c3350"],
  SHOES: "#2a2a2e",
  EYES: "#1d1f2b",
  OUTLINE: [38, 40, 51], // rgb
};

// Make sure a look is 4 whole numbers in range (anything else → a random look)
function validLook(look) {
  const ok = (v, list) => Number.isInteger(v) && v >= 0 && v < list.length;
  if (look && ok(look.skin, AVATAR.SKINS) && ok(look.hair, AVATAR.HAIRS) && ok(look.style, AVATAR.STYLES) && ok(look.shirt, AVATAR.SHIRTS)) {
    return { skin: look.skin, hair: look.hair, style: look.style, shirt: look.shirt };
  }
  return randomLook();
}

function randomLook() {
  const pick = (list) => Math.floor(Math.random() * list.length);
  return { skin: pick(AVATAR.SKINS), hair: pick(AVATAR.HAIRS), style: pick(AVATAR.STYLES), shirt: pick(AVATAR.SHIRTS) };
}

// A short text id for a look, e.g. "2-0-1-5" (used as the texture name in Phaser)
const lookKey = (look) => `${look.skin}-${look.hair}-${look.style}-${look.shirt}`;

// ---------- Drawing one frame ----------
// Paints the character (without outline and shadow) into ctx at (ox, oy).
function paintFrame(ctx, look, dir, frame, ox, oy) {
  const [skin, skinShade] = AVATAR.SKINS[look.skin];
  const [hair, hairShade] = AVATAR.HAIRS[look.hair];
  const [shirt, shirtShade] = AVATAR.SHIRTS[look.shirt];
  const [pants, pantsShade] = AVATAR.PANTS;
  const style = AVATAR.STYLES[look.style];
  const r = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(ox + x, oy + y, w, h); };

  // Walking: the body bobs up 1px on the step frames. Sitting: the body is 3px lower.
  const sitting = frame === AVATAR.SIT;
  const bob = sitting ? 3 : frame === 0 ? 0 : -1;
  const up = (y) => y + bob;

  if (sitting && dir === "down") {
    // Lap (thighs pointing at you, so they look short) and feet under the seat
    r(4, 20, 8, 2, pants); r(8, 20, 1, 2, pantsShade);
    r(4, 22, 3, 1, AVATAR.SHOES); r(9, 22, 3, 1, AVATAR.SHOES);
  } else if (sitting && dir === "up") {
    r(4, 20, 8, 2, pants); // from behind you only see a bit of lap
  } else if (dir === "down" || dir === "up") {
    // Legs (frame 1 lifts the left leg, frame 2 the right one)
    r(5, 17, 6, 2, pants);
    const leg = (x, lifted) => {
      r(x, 19, 3, lifted ? 1 : 2, pants);
      r(x, lifted ? 20 : 21, 3, 1, AVATAR.SHOES);
    };
    leg(5, frame === 1);
    leg(8, frame === 2);
    r(8, 18, 1, 1, pantsShade);
  }

  if (dir === "down" || dir === "up") {
    // Body and arms (arms swing opposite to the legs)
    r(4, up(11), 8, 6, shirt);
    r(4, up(16), 8, 1, shirtShade);
    const leftHand = frame === 1 ? 15 : frame === 2 ? 17 : 16;
    const rightHand = frame === 2 ? 15 : frame === 1 ? 17 : 16;
    r(3, up(11), 1, leftHand - 11, shirt); r(3, up(leftHand), 1, 1, skin);
    r(12, up(11), 1, rightHand - 11, shirt); r(12, up(rightHand), 1, 1, skin);

    // Head
    r(4, up(3), 8, 8, skin);
    r(7, up(11), 2, 1, skinShade); // neck

    if (dir === "down") {
      r(6, up(6), 1, 2, AVATAR.EYES); r(9, up(6), 1, 2, AVATAR.EYES);
      r(5, up(8), 1, 1, skinShade); r(10, up(8), 1, 1, skinShade); // cheeks
      // Hair, seen from the front
      r(4, up(2), 8, 3, hair); r(4, up(4), 8, 1, hairShade);
      r(4, up(5), 1, 2, hair); r(11, up(5), 1, 2, hair);
      if (style === "Long") { r(3, up(4), 1, 9, hair); r(12, up(4), 1, 9, hair); r(4, up(5), 1, 6, hair); r(11, up(5), 1, 6, hair); }
      if (style === "Bun") r(6, up(0), 4, 2, hair);
    } else {
      // Seen from behind: hair covers the head
      r(4, up(2), 8, 7, hair); r(4, up(8), 8, 1, hairShade);
      if (style === "Long") { r(3, up(4), 10, 9, hair); r(4, up(12), 8, 1, hairShade); }
      if (style === "Bun") { r(6, up(0), 4, 3, hair); r(6, up(2), 4, 1, hairShade); }
    }
    return;
  }

  // ----- Facing left (right is drawn as a mirror image of this) -----
  // Legs: standing = together; walking = one in front, one behind; sitting = thigh forward
  if (sitting) {
    r(3, 20, 7, 2, pants); r(3, 21, 7, 1, pantsShade);
    r(2, 22, 3, 1, AVATAR.SHOES);
  } else if (frame === 0) {
    r(6, 17, 4, 1, pants);
    r(6, 18, 4, 3, pants); r(5, 21, 5, 1, AVATAR.SHOES);
    r(8, 18, 1, 3, pantsShade);
  } else {
    r(6, 17, 4, 1, pants);
    const front = frame === 1 ? 4 : 5, back = frame === 1 ? 8 : 7;
    r(back, 18, 2, 3, pantsShade); r(back, 21, 3, 1, AVATAR.SHOES);
    r(front + 1, 18, 2, 3, pants); r(front, 21, 3, 1, AVATAR.SHOES);
  }
  // Body
  r(5, up(11), 6, 6, shirt);
  r(5, up(16), 6, 1, shirtShade);
  // Arm: upper arm straight down, lower arm swings forward / back with the step
  const handX = sitting ? 4 : frame === 1 ? 5 : frame === 2 ? 9 : 7;
  r(7, up(11), 2, 3, shirtShade);
  r(handX, up(14), 2, 1, shirtShade);
  r(handX, up(15), 2, 1, skin);
  // Head
  r(4, up(3), 7, 8, skin);
  r(3, up(7), 1, 1, skin); // nose
  r(7, up(11), 2, 1, skinShade);
  r(5, up(6), 1, 2, AVATAR.EYES);
  // Hair: covers the top and the back of the head
  r(4, up(2), 7, 3, hair); r(8, up(5), 3, 3, hair); r(4, up(4), 4, 1, hairShade);
  if (style === "Long") { r(8, up(5), 3, 8, hair); r(9, up(12), 2, 1, hairShade); }
  if (style === "Bun") { r(8, up(0), 3, 3, hair); r(8, up(2), 3, 1, hairShade); }
}

// Adds a dark 1px outline around everything drawn in this frame, then a soft shadow under the feet
function outlineAndShadow(ctx, ox, oy) {
  const { W, H, OUTLINE } = AVATAR;
  const img = ctx.getImageData(ox, oy, W, H);
  const d = img.data;
  const solid = (x, y) => x >= 0 && y >= 0 && x < W && y < H && d[(y * W + x) * 4 + 3] > 0;
  const edge = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!solid(x, y) && (solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1))) edge.push(y * W + x);
  }
  for (const i of edge) { d[i * 4] = OUTLINE[0]; d[i * 4 + 1] = OUTLINE[1]; d[i * 4 + 2] = OUTLINE[2]; d[i * 4 + 3] = 255; }
  ctx.putImageData(img, ox, oy);

  // The shadow goes *behind* what's already drawn
  ctx.save();
  ctx.globalCompositeOperation = "destination-over";
  ctx.fillStyle = "rgba(0, 0, 0, 0.2)";
  ctx.beginPath();
  ctx.ellipse(ox + 8, oy + 22.5, 5.5, 1.6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// The whole sprite sheet for a look: a canvas 3 frames wide and 4 directions tall
function makeAvatarSheet(look) {
  const { W, H, DIRS, FRAMES } = AVATAR;
  const canvas = document.createElement("canvas");
  canvas.width = W * FRAMES;
  canvas.height = H * DIRS.length;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  DIRS.forEach((dir, row) => {
    for (let f = 0; f < FRAMES; f++) {
      const ox = f * W, oy = row * H;
      if (dir === "right") {
        // Draw facing left on a scratch canvas, then flip it horizontally
        const tmp = document.createElement("canvas");
        tmp.width = W; tmp.height = H;
        const t = tmp.getContext("2d", { willReadFrequently: true });
        paintFrame(t, look, "left", f, 0, 0);
        outlineAndShadow(t, 0, 0);
        ctx.save();
        ctx.translate(ox + W, oy);
        ctx.scale(-1, 1);
        ctx.drawImage(tmp, 0, 0);
        ctx.restore();
      } else {
        paintFrame(ctx, look, dir, f, ox, oy);
        outlineAndShadow(ctx, ox, oy);
      }
    }
  });
  return canvas;
}

if (typeof module !== "undefined") {
  module.exports = { AVATAR, validLook, randomLook, lookKey };
}
