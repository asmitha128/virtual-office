// Avatars: choosing a look, everyone seeing it, walking animation, remembering the look, server checks.
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { at, sleep, eventually, startOffice, joinOffice } = require("./helpers");
const { AVATAR, validLook } = require("../public/avatar.js");

describe("Avatars", { timeout: 120000 }, () => {
  let office, asha, ravi;
  const ashaLook = { skin: 3, hair: 4, style: 2, shirt: 6 };

  // What one player's game shows for another player: their look and current animation frame
  const seen = (viewer, name) =>
    viewer.page.evaluate((name) => {
      const p = Object.values(game.scene.getScene("office").players).find((p) => p.name === name);
      return p && { look: p.look, texture: p.char.texture.key, frame: p.char.frame.name };
    }, name);

  before(async () => {
    office = await startOffice();
    asha = await joinOffice(office.url, "Asha", { look: ashaLook });
    ravi = await joinOffice(office.url, "Ravi");
    await asha.moveTo(at(22, 19));
    await ravi.moveTo(at(30, 19));
  });

  after(async () => {
    await asha?.close();
    await ravi?.close();
    office?.stop();
  });

  it("the look you pick on the join screen is what everyone sees", async () => {
    assert.deepEqual((await seen(asha, "Asha")).look, ashaLook);
    const onRavisScreen = await seen(ravi, "Asha");
    assert.deepEqual(onRavisScreen.look, ashaLook);
    assert.equal(onRavisScreen.texture, "avatar-3-4-2-6");
  });

  it("walking turns your character and plays the walking frames, for you and for others", async () => {
    await asha.page.keyboard.down("ArrowLeft");
    const myFrames = new Set();
    const theirFrames = new Set();
    for (let i = 0; i < 12; i++) {
      myFrames.add((await seen(asha, "Asha")).frame);
      theirFrames.add((await seen(ravi, "Asha")).frame);
      await sleep(60);
    }
    await asha.page.keyboard.up("ArrowLeft");
    for (const frames of [myFrames, theirFrames]) {
      assert.ok(frames.has("left-1") || frames.has("left-2"), `walking frames: ${[...frames]}`);
    }
    await eventually(async () => (await seen(ravi, "Asha")).frame === "left-0", { message: "stands still, facing left" });
    await eventually(async () => (await seen(asha, "Asha")).frame === "left-0", { message: "I stand still too" });
  });

  it("walking into a wall turns you to face it, without walking on the spot", async () => {
    await asha.moveTo([400, 280]); // Meeting Room, right below the top wall
    await asha.page.keyboard.down("ArrowUp");
    await sleep(400);
    const frame = (await seen(asha, "Asha")).frame;
    await asha.page.keyboard.up("ArrowUp");
    assert.equal(frame, "up-0");
  });

  it("your look (and name) are remembered for next time", async () => {
    const page = await asha.browser.newPage(); // same browser = same saved settings
    await page.goto(office.url);
    const selected = await page.$$eval(".swatches", (rows) =>
      Object.fromEntries(rows.map((r) => [r.id.replace("-swatches", ""), [...r.children].findIndex((b) => b.classList.contains("selected"))]))
    );
    assert.deepEqual(selected, ashaLook);
    assert.equal(await page.$eval("#name-input", (i) => i.value), "Asha");
    await page.close();
  });

  it("the server only accepts valid looks", () => {
    assert.deepEqual(validLook(ashaLook), ashaLook);
    for (const bad of [null, "pink", { skin: 99, hair: 0, style: 0, shirt: 0 }, { skin: "1", hair: 0, style: 0, shirt: 0 }, { skin: -1 }]) {
      const fixed = validLook(bad);
      assert.ok(fixed.skin < AVATAR.SKINS.length && fixed.shirt < AVATAR.SHIRTS.length, `bad look ${JSON.stringify(bad)} replaced`);
      assert.deepEqual(Object.keys(fixed), ["skin", "hair", "style", "shirt"]);
    }
  });

  it("standing still on a chair sits you down, facing the desk, for everyone", async () => {
    await asha.moveTo([31 * 32 + 22, 10 * 32 + 21]); // a bit off the middle of a desk chair (col 31, row 10)
    await eventually(async () => (await seen(asha, "Asha")).frame === `down-${AVATAR.SIT}`, { message: "Asha sits" });
    assert.deepEqual(await asha.position(), { x: 31 * 32 + 16, y: 10 * 32 + 16, zone: "office" }, "slid into the middle of the chair");
    await eventually(async () => (await seen(ravi, "Asha")).frame === `down-${AVATAR.SIT}`, { message: "Ravi sees her sitting" });

    // Walk away = stand up
    await asha.walk("ArrowUp", 300);
    assert.notEqual((await seen(asha, "Asha")).frame.split("-")[1], String(AVATAR.SIT));
  });

  it("you face the way the seat faces (armchair facing right)", async () => {
    await asha.moveTo(at(22, 24)); // lounge armchair, facing the coffee table on its right
    await eventually(async () => (await seen(asha, "Asha")).frame === `right-${AVATAR.SIT}`, { message: "sits facing right" });
  });

  it("had no JavaScript errors", () => {
    assert.deepEqual([...asha.errors, ...ravi.errors], []);
  });
});
