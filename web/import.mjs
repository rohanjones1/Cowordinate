import { app, el, icon, drawBoard } from "./ui.mjs";
import { detectGrid, sampleBlocks, indexGrid } from "./grid.mjs";
import { readClueItems, extractClues } from "./clues.mjs";
import { openPDF, renderPDF } from "./pdf.mjs";

import { printDate } from "./daily.mjs";

export async function startImport(file, selectedDate = "") {
  const doc = await openPDF({ data: new Uint8Array(await file.arrayBuffer()) });
  let image,
    bounds,
    blocks = "",
    items = [],
    clues,
    rows = 15,
    cols = 15,
    generation = 0,
    drag = null,
    saving = false;
  app.innerHTML = `
    <a class="back" href="/">${icon("back", 15)} Puzzle desk</a>
    <div class="page-heading">
      <div>
        <h1>Review your grid</h1>
        <p>Check the outline and black squares before opening the room.</p>
      </div>
    </div>
    <div class="review-layout">
      <section class="panel sheet-panel">
        <div class="section-head">
          <h2>${icon("file")} Source PDF</h2>
          <label class="page-picker">
            Page
            <select id="page"></select>
          </label>
        </div>
        <p>Drag corner to corner around the grid to replace the outline.</p>
        <div class="sheet-scroll">
          <div id="sheet" class="sheet"><div id="outline" hidden></div></div>
        </div>
      </section>
      <section class="panel review-options">
        <div class="section-head"><h2>${icon("grid")} Grid preview</h2></div>
        <p id="det-status" role="status">Finding grid lines…</p>
        <div class="dimensions">
          <label>
            Rows
            <input id="rows" type="number" min="2" max="64" value="15" />
          </label>
          <span>×</span>
          <label>
            Columns
            <input id="cols" type="number" min="2" max="64" value="15" />
          </label>
        </div>
        <div class="board preview" id="preview" role="grid" aria-label="Toggle black squares" tabindex="0"></div>
        <small class="tip">Click a square to switch between black and white.</small>
        <small id="clue-count" class="tip" role="status"></small>
        <label class="room-name">
          Room name
          <input id="title" maxlength="100" />
        </label>
        <p class="error" id="error" role="alert"></p>
        <button class="primary wide" id="create" disabled>Create room ${icon("arrow")}</button>
      </section>
    </div>
    `;
  el("title").value =
    file.name.replace(/\.pdf$/i, "").slice(0, 100) || "Crossword";
  const sheet = el("sheet"),
    outline = el("outline"),
    preview = el("preview"),
    pageSelect = el("page");
  for (let i = 1; i <= doc.numPages; i++)
    pageSelect.add(new Option(i + " of " + doc.numPages, i));
  function paintOutline(b) {
    outline.hidden = !b;
    if (!b) return;
    Object.assign(outline.style, {
      left: b.x * 100 + "%",
      top: b.y * 100 + "%",
      width: b.w * 100 + "%",
      height: b.h * 100 + "%",
    });
  }
  function ready() {
    el("create").disabled =
      saving ||
      !image ||
      !bounds ||
      !el("rows").checkValidity() ||
      !el("cols").checkValidity() ||
      !blocks.includes(".") ||
      !el("title").value.trim();
  }
  function paint() {
    paintOutline(bounds);
    if (bounds) {
      const index = indexGrid(blocks, rows, cols);
      clues = extractClues(items, bounds, index.entries);
      const found = index.entries.filter(
        (w) => clues[w.direction][w.number],
      ).length;
      el("clue-count").textContent =
        found + " of " + index.entries.length + " clues extracted.";
      drawBoard(preview, rows, cols, blocks, index.numbers);
    } else {
      el("clue-count").textContent = "";
      preview.replaceChildren();
    }
    preview.hidden = !bounds;
    ready();
  }
  function resample() {
    if (image && bounds) blocks = sampleBlocks(image, bounds, rows, cols);
    paint();
  }
  async function loadPage() {
    const ticket = ++generation;
    image = null;
    bounds = null;
    blocks = "";
    drag = null;
    sheet.querySelector("canvas")?.remove();
    paint();
    el("det-status").textContent = "Finding grid lines…";
    const page = Number(pageSelect.value);
    const [canvas, textItems] = await Promise.all([
      renderPDF(doc, page, 1500),
      doc
        .getPage(page)
        .then(readClueItems)
        .catch(() => []),
    ]);
    if (ticket !== generation) return;
    items = textItems;
    sheet.prepend(canvas);
    image = canvas
      .getContext("2d", { willReadFrequently: true })
      .getImageData(0, 0, canvas.width, canvas.height);
    const guess = detectGrid(image);
    if (guess) {
      ({ rows, cols, bounds, blocks } = guess);
      el("det-status").textContent =
        "Grid detected. Compare the preview with the printout.";
    } else {
      el("det-status").textContent =
        "Draw a rectangle around the crossword in the PDF, then set its rows and columns.";
    }
    el("rows").value = rows;
    el("cols").value = cols;
    paint();
  }
  pageSelect.onchange = () =>
    loadPage().catch(() => {
      el("det-status").textContent =
        "Could not render this page. Choose another page or PDF.";
    });
  for (const id of ["rows", "cols"]) {
    const input = el(id);
    input.required = true;
    input.oninput = () => {
      if (!el("rows").checkValidity() || !el("cols").checkValidity()) {
        ready();
        return;
      }
      rows = el("rows").valueAsNumber;
      cols = el("cols").valueAsNumber;
      resample();
    };
  }
  function point(e) {
    const r = sheet.getBoundingClientRect();
    const clamp = (v) => Math.max(0, Math.min(1, v));
    return {
      x: clamp((e.clientX - r.left) / r.width),
      y: clamp((e.clientY - r.top) / r.height),
    };
  }
  function rectangle(a, b) {
    return {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      w: Math.abs(a.x - b.x),
      h: Math.abs(a.y - b.y),
    };
  }
  sheet.onpointerdown = (e) => {
    if (!image || e.button !== 0 || saving) return;
    e.preventDefault();
    drag = point(e);
    sheet.setPointerCapture(e.pointerId);
  };
  sheet.onpointermove = (e) => {
    if (drag) paintOutline(rectangle(drag, point(e)));
  };
  sheet.onpointercancel = () => {
    drag = null;
    paintOutline(bounds);
  };
  sheet.onpointerup = (e) => {
    if (!drag) return;
    const b = rectangle(drag, point(e));
    drag = null;
    if (b.w < 0.02 || b.h < 0.02) {
      paintOutline(bounds);
      return;
    }
    bounds = b;
    resample();
    el("det-status").textContent =
      "Custom outline. Check the dimensions and click any squares to correct them.";
  };
  preview.onclick = (e) => {
    const square = e.target.closest(".square");
    if (!square || saving) return;
    const i = Number(square.dataset.i);
    blocks =
      blocks.slice(0, i) +
      (blocks[i] === "#" ? "." : "#") +
      blocks.slice(i + 1);
    paint();
  };
  el("title").oninput = ready;
  el("create").onclick = async () => {
    saving = true;
    ready();
    el("create").textContent = "Creating room…";
    el("error").textContent = "";
    const form = new FormData();
    form.append(
      "puzzle",
      JSON.stringify({
        title: el("title").value.trim(),
        page: Number(pageSelect.value),
        rows,
        cols,
        blocks,
        bounds,
        clues,
        date: printDate(items, bounds) || selectedDate,
      }),
    );
    form.append("pdf", file);
    try {
      const res = await fetch("/api/rooms", { method: "POST", body: form });
      if (!res.ok) throw Error(await res.text());
      const { id } = await res.json();
      location.assign("/r/" + id);
    } catch (e) {
      saving = false;
      ready();
      el("create").innerHTML = "Create room " + icon("arrow");
      el("error").textContent = e.message;
    }
  };
  await loadPage();
}
