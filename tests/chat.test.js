// Chat: group chat, speech bubbles, safety (XSS, spam), history, status, private messages.
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { at, sleep, eventually, startOffice, joinOffice, sendChat } = require("./helpers");

describe("Chat and status", { timeout: 120000 }, () => {
  let office, asha, ravi, cara;

  before(async () => {
    office = await startOffice();
    asha = await joinOffice(office.url, "Asha");
    ravi = await joinOffice(office.url, "Ravi");
    cara = await joinOffice(office.url, "Cara");
    // Spread out so nobody is in a video call
    await asha.moveTo(at(8, 15));
    await ravi.moveTo(at(15, 15));
    await cara.moveTo(at(25, 15));
    for (const p of [asha, ravi, cara]) await p.openPanel("chat");
  });

  after(async () => {
    for (const p of [asha, ravi, cara]) await p?.close();
    office?.stop();
  });

  it("a group message reaches everyone, with a speech bubble", async () => {
    await sendChat(asha, "hello everyone");
    for (const p of [asha, ravi, cara]) {
      await eventually(async () => (await p.allChatText()).includes("Asha: hello everyone"), { message: `${p.name} sees it` });
    }
    const bubble = await ravi.page.evaluate(
      () => Object.values(game.scene.getScene("office").players).find((p) => p.name === "Asha").bubble?.text
    );
    assert.equal(bubble, "hello everyone");
  });

  it("typing in the chat box doesn't move your avatar (even W, A, S, D)", async () => {
    await sleep(600); // anti-spam gap
    const before = await asha.position();
    await sendChat(asha, "wasd wasd");
    assert.deepEqual(await asha.position(), before);
  });

  it("shows HTML in messages as text, never running it (XSS)", async () => {
    await sleep(600);
    await sendChat(asha, "<b>bold</b><img src=x onerror=alert(1)>");
    await eventually(async () => (await ravi.allChatText()).includes("<b>bold</b>"), { message: "Ravi sees the raw text" });
    const hasRealTags = await ravi.page.$eval("#chat-logs", (el) => !!el.querySelector("b, img"));
    assert.equal(hasRealTags, false);
  });

  it("drops messages sent too fast, and tells the sender", async () => {
    await sleep(600);
    await sendChat(asha, "first");
    await sendChat(asha, "second (too fast)");
    await eventually(async () => (await asha.allChatText()).includes("too fast"), { message: "slow-down notice" });
    await sleep(500);
    assert.equal((await ravi.allChatText()).includes("second (too fast)"), false);
  });

  it("status changes show up for everyone, and late joiners get history + statuses", async () => {
    await ravi.page.select("#status-select", "busy");
    const ravisDot = (p) =>
      p.page.evaluate(() =>
        Object.values(game.scene.getScene("office").players).find((p) => p.name === "Ravi").dot.fillColor.toString(16)
      );
    await eventually(async () => (await ravisDot(asha)) === "e74c3c", { message: "Asha sees Ravi's red dot" });

    const dev = await joinOffice(office.url, "Dev");
    try {
      assert.ok((await dev.allChatText()).includes("Asha: hello everyone"), "Dev sees earlier messages");
      assert.equal(await ravisDot(dev), "e74c3c", "Dev sees Ravi is busy");
    } finally {
      await dev.close();
    }
    await ravi.page.select("#status-select", "available");
  });

  it("clicking someone's avatar opens a menu with a Message button", async () => {
    await asha.page.evaluate(() => document.activeElement.blur());
    const pos = await asha.page.evaluate(() => {
      const s = game.scene.getScene("office");
      const cam = s.cameras.main;
      const r = Object.values(s.players).find((p) => p.name === "Ravi");
      const canvas = s.game.canvas.getBoundingClientRect(); // the game sits to the right of the sidebar
      return {
        x: canvas.left + (r.sprite.x - cam.worldView.x) * cam.zoom,
        y: canvas.top + (r.sprite.y - cam.worldView.y) * cam.zoom,
      };
    });
    await asha.page.mouse.click(pos.x, pos.y);
    const menu = await asha.page.$eval("#player-menu", (m) => (m.classList.contains("hidden") ? null : m.innerText));
    assert.ok(menu?.includes("Ravi") && menu.includes("Message"), `menu text: ${menu}`);
    await asha.page.click("#player-menu button");
    assert.deepEqual(await asha.chatTabs(), ["Everyone", "*Ravi"]);
  });

  it("a private message reaches only that person, with no speech bubble", async () => {
    await sleep(600);
    await asha.page.keyboard.type("secret plan");
    await asha.page.keyboard.press("Enter");

    await eventually(async () => (await ravi.allChatText()).includes("Asha: secret plan"), { message: "Ravi gets it" });
    assert.deepEqual(await ravi.chatTabs(), ["*Everyone", "Asha 1"], "Ravi gets a tab with an unread badge");
    await sleep(500);
    assert.equal((await cara.allChatText()).includes("secret"), false, "Cara must not see it");
    assert.deepEqual(await cara.chatTabs(), ["*Everyone"]);
    const bubbleOnCarasScreen = await cara.page.evaluate(
      () => Object.values(game.scene.getScene("office").players).find((p) => p.name === "Asha").bubble?.text ?? null
    );
    assert.notEqual(bubbleOnCarasScreen, "secret plan");
  });

  it("messaging someone who has left gives a clear notice", async () => {
    await ravi.close();
    ravi = null;
    await eventually(async () => (await asha.openChatText()).includes("Ravi left the office"), { message: "left notice" });
    await sleep(600);
    await asha.page.click("#chat-input");
    await asha.page.keyboard.type("are you there?");
    await asha.page.keyboard.press("Enter");
    await eventually(async () => (await asha.openChatText()).includes("isn't in the office"), { message: "error notice" });
  });

  it("had no JavaScript errors", () => {
    assert.deepEqual([...asha.errors, ...cara.errors], []);
  });
});
