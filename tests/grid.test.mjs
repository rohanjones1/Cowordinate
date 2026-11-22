import test from "node:test";
import assert from "node:assert/strict";
import { detectGrid, indexGrid, sampleBlocks } from "../web/grid.mjs";

function page() {
  const width = 480,
    height = 520,
    data = new Uint8ClampedArray(width * height * 4).fill(255);
  function fill(x, y, w, h) {
    for (let row = y; row < y + h; row++)
      for (let col = x; col < x + w; col++) {
        const i = (row * width + col) * 4;
        data[i] = data[i + 1] = data[i + 2] = 0;
      }
  }
  function draw(x, y, cols, rows, dx, dy, black) {
    for (let c = 0; c <= cols; c++) fill(x + c * dx, y, 1, rows * dy + 1);
    for (let r = 0; r <= rows; r++) fill(x, y + r * dy, cols * dx + 1, 1);
    for (const i of black)
      fill(x + (i % cols) * dx, y + Math.floor(i / cols) * dy, dx, dy);
  }
  return { image: { width, height, data }, draw, fill };
}
test("prefers the large rectangular-cell grid even with a matching newspaper rule", () => {
  const p = page();
  p.draw(190, 30, 15, 15, 18, 19, [3, 8, 18, 23]);
  p.fill(190, 390, 271, 1);
  p.draw(4, 340, 15, 15, 9, 11, [0, 9, 13]);
  const g = detectGrid(p.image);
  assert.equal(g.rows, 15);
  assert.equal(g.cols, 15);
  assert.deepEqual(
    [...g.blocks].flatMap((v, i) => (v === "#" ? [i] : [])),
    [3, 8, 18, 23],
  );
  assert.equal(g.bounds.x, 190 / 480);
  assert.equal(g.bounds.y, 30 / 520);
});
test("a manual rectangle and dimensions work without detectable grid rules", () => {
  const p = page();
  p.fill(120, 100, 60, 40);
  assert.equal(detectGrid(p.image), null);
  const b = { x: 60 / 480, y: 100 / 520, w: 180 / 480, h: 80 / 520 };
  assert.equal(sampleBlocks(p.image, b, 2, 3), ".#....");
});
test("crossings share a number and Across entries stop at the row boundary", () => {
  const { numbers, words } = indexGrid("....#....", 3, 3);
  assert.deepEqual(numbers, [1, 0, 2, 0, 0, 0, 3, 0, 0]);
  assert.deepEqual(words.Across[2].cells, [0, 1, 2]);
  assert.deepEqual(words.Down[2].cells, [2, 5, 8]);
  assert.equal(words.Down[0].number, words.Across[0].number);
  assert.equal(words.Across[4], undefined);
});
