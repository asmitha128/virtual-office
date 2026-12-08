// Movement: multiplayer sync, walls, doors (corner sliding), joining and leaving.
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { at, eventually, startOffice, joinOffice } = require("./helpers");

describe("Movement", { timeout: 120000 }, () => {
  let office, asha, ravi;

  before(async () => {
    office = await startOffice();
    asha = await joinOffice(office.url, "Asha");
    ravi = await joinOffice(office.url, "Ravi");
  });

  after(async () => {
    await asha?.close();
    await ravi?.close();
    office?.stop();
  });

  it("both players see each other online", async () => {
    await eventually(async () => (await asha.page.$eval("#online-count", (e) => e.textContent)) === "2 online", {
      message: "Asha sees 2 online",
    });
  });

  it("when one player walks, the other sees them arrive at the same spot", async () => {
    await asha.moveTo(at(3, 9));
    await asha.walk("d", 600); // walk right
    const where = await asha.position();
    assert.ok(where.x > at(3, 9)[0] + 50, "Asha should have moved right");
    await eventually(
      async () => {
        const seen = await ravi.seesAt("Asha");
        return seen && Math.abs(seen.x - where.x) <= 2 && Math.abs(seen.y - where.y) <= 2;
      },
      { message: "Ravi sees Asha where she is" }
    );
  });

  it("walls stop you", async () => {
    await asha.moveTo([300, 60]); // just below the top wall
    await asha.walk("ArrowUp", 600);
    const where = await asha.position();
    assert.ok(where.y >= 32 + 10, `should stop at the wall, got y=${where.y}`);
    assert.equal(where.x, 300, "should not slide sideways along a solid wall");
  });

  // Doors are 1 tile wide; corner sliding should get you through even when off-centre
  const doors = [
    ["Meeting Room door from below, 20px left of centre", [732, 272], "ArrowUp", "m"],
    ["Meeting Room door from below, 20px right of centre", [772, 272], "ArrowUp", "m"],
    ["leaving the Meeting Room, 18px off-centre", [770, 190], "ArrowDown", "."],
    ["left lounge door from above, 11px off-centre", [325, 336], "ArrowDown", "c"],
    ["right lounge door from above, 14px off-centre", [670, 336], "ArrowDown", "c"],
    ["Huddle Room door from the lounge, 9px off-centre", [592, 519], "ArrowRight", "h"],
    ["leaving the Huddle Room, 10px off-centre", [720, 538], "ArrowLeft", "c"],
  ];
  for (const [name, start, key, expectedTile] of doors) {
    it(`door: ${name}`, async () => {
      await asha.moveTo(start);
      await asha.walk(key, 1500);
      const where = await asha.position();
      assert.equal(where.tile, expectedTile, `ended at (${where.x}, ${where.y}) on tile '${where.tile}'`);
    });
  }

  it("doesn't drift sideways when walking on open floor", async () => {
    await asha.moveTo([100, 272]);
    await asha.walk("ArrowUp", 400);
    assert.equal((await asha.position()).x, 100);
  });

  it("when a player leaves, they disappear for everyone", async () => {
    await ravi.close();
    ravi = null;
    await eventually(async () => (await asha.page.$eval("#online-count", (e) => e.textContent)) === "1 online", {
      message: "Asha sees 1 online",
    });
    assert.equal(await asha.seesAt("Ravi"), null);
  });

  it("had no JavaScript errors", () => {
    assert.deepEqual(asha.errors, []);
  });
});
