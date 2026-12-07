// ui.js — the chat panel and status picker. These are normal HTML elements
// sitting on top of the game canvas, not part of Phaser.

// Status dot colours (used by game.js for the dot next to each name)
const STATUS_COLORS = { available: 0x2ecc71, busy: 0xe74c3c, away: 0xf1c40f };

// Phaser stores colours as numbers (0xe63946); CSS wants text ("#e63946")
function toCssColor(num) {
  return "#" + num.toString(16).padStart(6, "0");
}

function initUI(socket, scene) {
  const messages = document.getElementById("chat-messages");
  const form = document.getElementById("chat-form");
  const input = document.getElementById("chat-input");
  const statusSelect = document.getElementById("status-select");

  document.getElementById("chat").classList.remove("hidden");

  // ----- Sending a message -----
  form.addEventListener("submit", (e) => {
    e.preventDefault(); // stop the browser from reloading the page (default form behaviour)
    const text = input.value.trim();
    if (text) socket.emit("chat", text);
    input.value = "";
    input.blur(); // leave the chat box so the arrow keys move you again
  });

  // Enter = start typing, Escape = stop typing
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && document.activeElement !== input) {
      e.preventDefault();
      input.focus();
    } else if (e.key === "Escape" && document.activeElement === input) {
      input.blur();
    }
  });

  // While typing, forget which movement keys were held, so you don't keep walking
  input.addEventListener("focus", () => scene.input.keyboard.resetKeys());
  input.addEventListener("blur", () => scene.input.keyboard.resetKeys());

  // ----- Status -----
  statusSelect.addEventListener("change", () => {
    socket.emit("setStatus", statusSelect.value);
    statusSelect.blur(); // give the keyboard back to the game
  });

  // ----- Showing messages -----
  function append(row) {
    messages.appendChild(row);
    while (messages.children.length > 100) messages.firstChild.remove(); // keep the panel light
    messages.scrollTop = messages.scrollHeight;                         // scroll to newest
  }

  function addMessage(msg) {
    const row = document.createElement("div");
    const name = document.createElement("span");
    name.className = "msg-name";
    name.style.color = toCssColor(msg.color);
    name.textContent = msg.name + ": ";
    const text = document.createElement("span");
    // textContent (not innerHTML!) so a message like "<script>..." shows as text
    // instead of running as code in everyone's browser.
    text.textContent = msg.text;
    row.append(name, text);
    append(row);
  }

  function addSystemMessage(text) {
    const row = document.createElement("div");
    row.className = "msg-system";
    row.textContent = text;
    append(row);
  }

  // These are the functions game.js can call
  return {
    addMessage,
    addSystemMessage,

    loadHistory(history) {
      messages.replaceChildren(); // clear first, so a reconnect doesn't duplicate messages
      history.forEach(addMessage);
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
