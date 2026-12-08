// join.js — the "choose your look" part of the join screen.
// Shows a walking preview of your character and buttons for skin, hair, hairstyle and shirt.
// Your choice (and name) is remembered in this browser (localStorage) for next time.

let currentLook = loadSaved();

// The look the player picked; game.js sends it to the server when joining
function chosenLook() {
  return currentLook;
}

function loadSaved() {
  try {
    const saved = JSON.parse(localStorage.getItem("look"));
    if (saved) return validLook(saved);
  } catch {
    // nothing saved yet, or it was garbage: fall through
  }
  return randomLook();
}

(function initLookPicker() {
  const preview = document.getElementById("look-preview");
  const ctx = preview.getContext("2d");
  ctx.imageSmoothingEnabled = false; // sharp pixels when scaled up
  let sheet = makeAvatarSheet(currentLook);

  // One row of choices: colour circles (or text buttons for the hairstyle)
  function buildRow(part, options, colorOf) {
    const row = document.getElementById(`${part}-swatches`);
    options.forEach((option, i) => {
      const btn = document.createElement("button");
      btn.type = "button"; // not a submit button: clicking it must not join yet
      if (colorOf) {
        btn.className = "swatch";
        btn.style.background = colorOf(option);
        btn.title = `${part} ${i + 1}`;
      } else {
        btn.className = "style-btn";
        btn.textContent = option;
      }
      btn.addEventListener("click", () => setLook({ ...currentLook, [part]: i }));
      row.append(btn);
    });
  }
  buildRow("skin", AVATAR.SKINS, (c) => c[0]);
  buildRow("hair", AVATAR.HAIRS, (c) => c[0]);
  buildRow("style", AVATAR.STYLES, null);
  buildRow("shirt", AVATAR.SHIRTS, (c) => c[0]);

  function setLook(look) {
    currentLook = look;
    localStorage.setItem("look", JSON.stringify(look));
    sheet = makeAvatarSheet(look);
    for (const part of ["skin", "hair", "style", "shirt"]) {
      [...document.getElementById(`${part}-swatches`).children].forEach((btn, i) =>
        btn.classList.toggle("selected", i === look[part])
      );
    }
  }
  setLook(currentLook);

  document.getElementById("random-look").addEventListener("click", () => setLook(randomLook()));

  // Remember the name too
  const nameInput = document.getElementById("name-input");
  nameInput.value = localStorage.getItem("name") || "";
  document.getElementById("join-form").addEventListener("submit", () => localStorage.setItem("name", nameInput.value.trim()));

  // Animate the preview: walk down for a while, then turn around (left, up, right)
  const order = ["down", "left", "up", "right"];
  let tick = 0;
  const timer = setInterval(() => {
    if (document.getElementById("join-screen").classList.contains("hidden")) return clearInterval(timer);
    const dir = order[Math.floor(tick / 16) % 4];
    const frame = [1, 0, 2, 0][tick % 4];
    ctx.clearRect(0, 0, preview.width, preview.height);
    const { W, H } = AVATAR;
    const scale = 5; // 16x24 pixels → 80x120, centred in the 96x144 box
    ctx.drawImage(sheet, frame * W, AVATAR.DIRS.indexOf(dir) * H, W, H,
      (preview.width - W * scale) / 2, (preview.height - H * scale) / 2, W * scale, H * scale);
    tick++;
  }, 150);
})();
