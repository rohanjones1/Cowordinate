import { findGrids } from "./grid.mjs";
import { readClueItems } from "./clues.mjs";
import { nextDate, printDate } from "./daily.mjs";

export async function readPreviousAnswer(file, puzzle) {
  if (file.size > 32 * 1024 * 1024) throw Error("Choose a PDF up to 32 MB.");
  const { openPDF, renderPDF } = await import("./pdf.mjs");
  const doc = await openPDF({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    const page = await doc.getPage(1);
    const items = await readClueItems(page);
    const canvas = await renderPDF(doc, 1, 1500);
    const image = canvas
      .getContext("2d")
      .getImageData(0, 0, canvas.width, canvas.height);
    const grids = findGrids(image);
    const main = grids.reduce(
      (best, grid) => (!best || grid.score > best.score ? grid : best),
      null,
    );
    if (!main || printDate(items, main.bounds) !== nextDate(puzzle.date)) {
      throw Error("Choose the PDF dated one day after this puzzle.");
    }
    const marker = items.find((item) =>
      /^answer to (?:the )?previous puzzle$/i.test(item.text),
    );
    if (marker) {
      const candidates = grids.filter((grid) => {
        const { bounds, rows, cols } = grid;
        const offset = bounds.y - marker.pageY;
        return (
          offset > 0 &&
          offset < 0.08 &&
          marker.pageX > bounds.x &&
          marker.pageX < bounds.x + bounds.w &&
          rows === puzzle.rows &&
          cols === puzzle.cols
        );
      });
      // The printout's letters can look like solid squares at this size.
      // Match the occupied cells to the original mask using the PDF text.
      for (const grid of candidates) {
        const answer = readLetters(items, page.getViewport({ scale: 1 }), {
          ...grid,
          blocks: puzzle.blocks,
        });
        if (answer) return answer;
      }
    }
    throw Error("Could not match a complete answer grid in that PDF.");
  } finally {
    await doc.destroy();
  }
}

export function readLetters(items, viewport, grid) {
  const { bounds, rows, cols } = grid;
  const left = bounds.x * viewport.width,
    top = bounds.y * viewport.height;
  const dx = (bounds.w * viewport.width) / cols,
    dy = (bounds.h * viewport.height) / rows;
  const answer = [...grid.blocks];
  for (const item of items) {
    const row = Math.floor((item.y - item.height / 2 - top) / dy);
    if (row < 0 || row >= rows) continue;
    const first = Math.floor((item.x - left) / dx);
    if (first < 0 || first >= cols) continue;
    const letters = item.text.replaceAll(/\s/g, "");
    const last = Math.floor((item.x + item.width - left) / dx);
    // PDF.js can group consecutive letters into one text item. Require the
    // item to span exactly that many cells and never guess at a rebus.
    if (
      !/^[A-Z]+$/.test(letters) ||
      last >= cols ||
      last - first + 1 !== letters.length
    )
      return null;
    for (let j = 0; j < letters.length; j++) {
      const cell = row * cols + first + j;
      if (answer[cell] !== ".") return null;
      answer[cell] = letters[j];
    }
  }
  return answer.includes(".") ? null : answer.join("");
}
