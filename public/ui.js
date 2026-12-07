// ui.js — the chat panel (group chat + private chats), status picker, and the
// menu that pops up when you click someone. These are normal HTML elements
// sitting on top of the game canvas, not part of Phaser.

// Status dot colours (used by game.js for the dot next to each name)
const STATUS_COLORS = { available: 0x2ecc71, busy: 0xe74c3c, away: 0xf1c40f };
const STATUS_LABELS = { available: "🟢 Available", busy: "🔴 Busy", away: "🟡 Away" };

// Phaser stores colours as numbers (0xe63946); CSS wants text ("#e63946")
function toCssColor(num) {
  return "#" + num.toString(16).padStart(6, "0");
}

function initUI(socket, scene) {
  const tabsEl = document.getElementById("chat-tabs");
  const logsEl = document.getElementById("chat-logs");
  const form = document.getElementById("chat-form");
  const input = document.getElementById("chat-input");
  const statusSelect = document.getElementById("status-select");
  const menu = document.getElementById("player-menu");

  document.getElementById("chat").classList.remove("hidden");

  // ================= Conversations (tabs) =================
  // Key "all" = group chat with everyone. Any other key = the other person's id.
  // Each conversation: { id, name, log (its message list), tab, badge, unread }
  const conversations = {};
  let active = "all";

  function ensureConversation(id, name) {
    if (conversations[id]) return conversations[id];

    const log = document.createElement("div");
    log.className = "chat-log hidden";
    logsEl.append(log);

    const tab = document.createElement("button");
    tab.type = "button";
    tab.className = "chat-tab";
    const label = document.createElement("span");
    label.textContent = id === "all" ? "Everyone" : name;
    const badge = document.createElement("span");
    badge.className = "badge hidden";
    tab.append(label, badge);

    if (id !== "all") {
      const close = document.createElement("span");
      close.className = "tab-close";
      close.textContent = "×";
      close.title = "Close chat";
      close.addEventListener("click", (e) => {
        e.stopPropagation(); // don't also trigger the tab's own click
        closeConversation(id);
      });
      tab.append(close);
    }

    tab.addEventListener("click", () => switchTo(id));
    tabsEl.append(tab);

    return (conversations[id] = { id, name, log, tab, badge, unread: 0 });
  }

  function switchTo(id) {
    active = id;
    for (const c of Object.values(conversations)) {
      c.log.classList.toggle("hidden", c.id !== id);
      c.tab.classList.toggle("active", c.id === id);
    }
    const c = conversations[id];
    c.unread = 0;
    updateBadge(c);
    input.placeholder = id === "all" ? "Message everyone (press Enter)" : `Private message to ${c.name}`;
    c.log.scrollTop = c.log.scrollHeight;
  }

  function closeConversation(id) {
    const c = conversations[id];
    if (!c) return;
    c.log.remove();
    c.tab.remove();
    delete conversations[id];
    if (active === id) switchTo("all");
  }

  function updateBadge(c) {
    c.badge.textContent = c.unread;
    c.badge.classList.toggle("hidden", c.unread === 0);
  }

  // Start a private chat with someone (from the avatar menu or by clicking a name)
  function openDirectChat(id) {
    const player = scene.players[id];
    if (!player || id === scene.selfId) return;
    ensureConversation(id, player.name);
    switchTo(id);
    input.focus();
  }

  ensureConversation("all");
  switchTo("all");

  // ================= Showing messages =================
  function append(convoId, row, countUnread = true) {
    const c = conversations[convoId];
    if (!c) return;
    c.log.appendChild(row);
    while (c.log.children.length > 100) c.log.firstChild.remove(); // keep it light
    c.log.scrollTop = c.log.scrollHeight;                           // scroll to newest
    if (convoId !== active && countUnread) {
      c.unread++;
      updateBadge(c);
    }
  }

  function messageRow(name, color, text, senderId) {
    const row = document.createElement("div");
    const nameEl = document.createElement("span");
    nameEl.className = "msg-name";
    nameEl.style.color = toCssColor(color);
    nameEl.textContent = name + ": ";
    // Click someone's name to message them privately
    if (senderId && senderId !== scene.selfId) {
      nameEl.classList.add("clickable");
      nameEl.title = `Message ${name} privately`;
      nameEl.addEventListener("click", () => openDirectChat(senderId));
    }
    const textEl = document.createElement("span");
    // textContent (not innerHTML!) so a message like "<script>..." shows as text
    // instead of running as code in everyone's browser.
    textEl.textContent = text;
    row.append(nameEl, textEl);
    return row;
  }

  function systemRow(text) {
    const row = document.createElement("div");
    row.className = "msg-system";
    row.textContent = text;
    return row;
  }

  // ================= Sending =================
  form.addEventListener("submit", (e) => {
    e.preventDefault(); // stop the browser from reloading the page (default form behaviour)
    const text = input.value.trim();
    if (text) {
      if (active === "all") socket.emit("chat", text);
      else socket.emit("dm", { to: active, text });
    }
    input.value = "";
    input.blur(); // leave the chat box so the arrow keys move you again
  });

  // Enter = start typing, Escape = stop typing / close menu
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && document.activeElement !== input) {
      e.preventDefault();
      input.focus();
    } else if (e.key === "Escape") {
      if (document.activeElement === input) input.blur();
      closeMenu();
    }
  });

  // While typing, forget which movement keys were held, so you don't keep walking
  input.addEventListener("focus", () => scene.input.keyboard.resetKeys());
  input.addEventListener("blur", () => scene.input.keyboard.resetKeys());

  // ================= Status =================
  statusSelect.addEventListener("change", () => {
    socket.emit("setStatus", statusSelect.value);
    statusSelect.blur(); // give the keyboard back to the game
  });

  // ================= Menu when you click someone =================
  let menuOpenEvent = null;

  function openPlayerMenu(player, event) {
    menuOpenEvent = event;
    menu.replaceChildren();

    const title = document.createElement("div");
    title.className = "menu-title";
    title.textContent = player.name;
    const status = document.createElement("div");
    status.className = "menu-status";
    status.textContent = STATUS_LABELS[player.status] ?? "";
    const messageBtn = document.createElement("button");
    messageBtn.textContent = "💬 Message";
    messageBtn.addEventListener("click", () => {
      closeMenu();
      openDirectChat(player.id);
    });
    menu.append(title, status, messageBtn);

    // Show it next to the mouse, but never off the edge of the screen
    menu.classList.remove("hidden");
    menu.style.left = Math.min(event.clientX + 10, window.innerWidth - menu.offsetWidth - 10) + "px";
    menu.style.top = Math.min(event.clientY + 10, window.innerHeight - menu.offsetHeight - 10) + "px";
  }

  function closeMenu() {
    menu.classList.add("hidden");
  }

  // Clicking anywhere outside the menu closes it
  document.addEventListener("pointerdown", (e) => {
    if (e === menuOpenEvent || menu.contains(e.target)) return;
    closeMenu();
  });

  // ================= What game.js can call =================
  return {
    openPlayerMenu,

    addMessage(msg) {
      append("all", messageRow(msg.name, msg.color, msg.text, msg.id));
    },

    // A private message, either one we received or one we sent
    addDirectMessage(dm) {
      const iSentIt = dm.from === scene.selfId;
      const otherId = iSentIt ? dm.to : dm.from;
      const otherName = iSentIt ? dm.toName : dm.fromName;
      ensureConversation(otherId, otherName);
      append(otherId, messageRow(dm.fromName, dm.color, dm.text, dm.from));
    },

    addSystemMessage(text) {
      append("all", systemRow(text), false);
    },

    // Shown in the current tab (e.g. "sending too fast")
    addNotice(text) {
      append(active, systemRow(text), false);
    },

    playerLeft(id, name) {
      if (conversations[id]) append(id, systemRow(`${name} left the office`), false);
    },

    loadHistory(history) {
      conversations.all.log.replaceChildren(); // clear first, so a reconnect doesn't duplicate
      history.forEach((msg) => append("all", messageRow(msg.name, msg.color, msg.text, msg.id), false));
    },

    // After a reconnect the server thinks we're "available" again — remind it
    resendStatus() {
      if (statusSelect.value !== "available") socket.emit("setStatus", statusSelect.value);
    },

    // True while the keyboard belongs to the chat box or status picker, not the game
    isTyping() {
      return document.activeElement === input || document.activeElement === statusSelect;
    },
  };
}
