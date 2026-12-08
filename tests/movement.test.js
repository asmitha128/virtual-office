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
    await asha.moveTo(at(23, 18)); // the corridor between the top rooms
    await asha.walk("d", 600); // walk right
    const where = await asha.position();
    // Headless Chrome runs slower than real (≈45 fps), so only check that she clearly moved:
    // the exact distance isn't what this test is about
    assert.ok(where.x > at(23, 18)[0] + 24, `Asha should have moved right, got (${where.x}, ${where.y})`);
    await eventually(
      async () => {
        const seen = await ravi.seesAt("Asha");
        return seen && Math.abs(seen.x - where.x) <= 2 && Math.abs(seen.y - where.y) <= 2;
      },
      { message: "Ravi sees Asha where she is" }
    );
  });

  it("walls stop you", async () => {
    await asha.moveTo([400, 280]); // Meeting Room, just below the top wall (rows 5–7 are wall)
    await asha.walk("ArrowUp", 600);
    const where = await asha.position();
    assert.ok(where.y >= 8 * 32 + 10, `should stop at the wall, got y=${where.y}`);
    assert.equal(where.x, 400, "should not slide sideways along a solid wall");
  });

  it("desks stop you, but you can sit on a chair", async () => {
    await asha.moveTo(at(23, 15));   // below a desk island (chair in row 13, desks in rows 11–12)
    await asha.walk("ArrowUp", 1000);
    const where = await asha.position();
    assert.ok(where.y > 13 * 32 && where.y < 14 * 32, `should end up on the chair, got y=${where.y}`);
  });

  // Each start position overlaps the wall beside a doorway: corner sliding should
  // nudge you into the doorway instead of leaving you stuck against the wall.
  // Every walk ends against a wall or furniture, so walking speed doesn't change the result.
  const doors = [
    ["Meeting Room door from the corridor, against its left edge", [389, 656], "ArrowUp", 2000, "m"],
    ["Meeting Room door from the corridor, against its right edge", [475, 656], "ArrowUp", 2000, "m"],
    ["leaving the Meeting Room, against the left edge", [389, 496], "ArrowDown", 2000, "office"],
    ["Huddle Room door, against its right edge", [1403, 656], "ArrowUp", 2000, "h"],
    ["leaving the Huddle Room, against the right edge", [1403, 496], "ArrowDown", 2000, "office"],
    ["Lounge door, against its left edge", [389, 912], "ArrowDown", 2000, "lounge"],
    ["Lounge door, against its right edge", [475, 912], "ArrowDown", 2000, "lounge"],
    ["Kitchen door, against its left edge", [869, 912], "ArrowDown", 2000, "kitchen"],
    ["out of the front entrance into the garden", [1360, 1168], "ArrowDown", 2500, "garden"],
  ];

  for (const [name, start, key, ms, expectedZone] of doors) {
    it(`door: ${name}`, async () => {
      await asha.moveTo(start);
      await asha.walk(key, ms);
      const where = await asha.position();
      assert.equal(where.zone, expectedZone, `ended at (${where.x}, ${where.y}) in zone '${where.zone}'`);
    });
  }

  it("doesn't drift sideways when walking on open floor", async () => {
    await asha.moveTo([768, 592]); // in the corridor, straddling two free columns
    await asha.walk("ArrowUp", 400);
    assert.equal((await asha.position()).x, 768);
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
