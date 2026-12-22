// Draws the library-wall background: rows of shelves where every row has
// its own random mix of book colours, widths and heights.
// Uses a fixed "seed" so the wall looks the same every visit (no jumping around).
(function () {
  const TILE_W = 1200;  // the pattern repeats after this many pixels across...
  const ROW_H = 170;    // ...each shelf row is this tall...
  const ROWS = 6;       // ...and this many different rows before repeating down
  const BOOK_BOTTOM = 150;

  const COLORS = [
    "#7a2e2e", "#2f4a3a", "#8a6a2f", "#3b3f6b", "#6b3a5a", "#a0522d",
    "#2e5e5e", "#5c4a2e", "#314a6b", "#8b6b3d", "#4a5d2e", "#6b2e3a",
    "#5a2a1f", "#3d5c4a", "#7d5a3c", "#44355e", "#94683a", "#2c4057",
  ];

  // Small predictable random-number generator (same seed → same wall)
  let seed = 20261222;
  function rand() {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  const between = (min, max) => min + rand() * (max - min);
  const pick = list => list[Math.floor(rand() * list.length)];

  const scale = Math.min(2, window.devicePixelRatio || 1); // sharper on phones
  const canvas = document.createElement("canvas");
  canvas.width = TILE_W * scale;
  canvas.height = ROW_H * ROWS * scale;
  const ctx = canvas.getContext && canvas.getContext("2d");
  if (!ctx) return; // very old browser: keep the plain CSS background
  ctx.scale(scale, scale);

  // Dark wall behind everything
  ctx.fillStyle = "#2a1a10";
  ctx.fillRect(0, 0, TILE_W, ROW_H * ROWS);

  for (let row = 0; row < ROWS; row++) {
    const top = row * ROW_H;
    let x = between(0, 20);

    while (x < TILE_W) {
      // Now and then, an empty gap on the shelf
      if (rand() < 0.05) { x += between(20, 60); continue; }

      const w = Math.round(between(12, 30));
      if (x + w > TILE_W) break; // don't cut a book in half at the tile edge
      const h = Math.round(between(92, 126));
      const y = top + BOOK_BOTTOM - h;
      const color = pick(COLORS);

      // Book spine
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
      // Soft shading on the right edge for roundness
      ctx.fillStyle = "rgba(0, 0, 0, 0.22)";
      ctx.fillRect(x + w - 3, y, 3, h);
      // Decorative bands near the top and bottom of some spines
      if (rand() < 0.6) {
        ctx.fillStyle = rand() < 0.5 ? "rgba(240, 210, 140, 0.45)" : "rgba(0, 0, 0, 0.25)";
        ctx.fillRect(x, y + 10, w, 3);
        ctx.fillRect(x, y + h - 14, w, 3);
      }

      x += w + (rand() < 0.3 ? 2 : 1);
    }

    // Shelf plank under the books
    ctx.fillStyle = "#5a3720";
    ctx.fillRect(0, top + BOOK_BOTTOM, TILE_W, 8);
    ctx.fillStyle = "#2e1b0e";
    ctx.fillRect(0, top + BOOK_BOTTOM + 8, TILE_W, ROW_H - BOOK_BOTTOM - 8);
  }

  // Dim overlay on top (keeps cards readable) + the drawn wall
  const body = document.body;
  body.style.backgroundImage =
    "linear-gradient(rgba(20, 12, 6, 0.62), rgba(20, 12, 6, 0.62)), " +
    `url(${canvas.toDataURL("image/png")})`;
  body.style.backgroundSize = `auto, ${TILE_W}px ${ROW_H * ROWS}px`;
  body.style.backgroundRepeat = "repeat";
})();
