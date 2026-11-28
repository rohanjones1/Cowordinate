// The mask uses a row-major index. Word boundaries are shared by numbering,
// highlighting, keyboard navigation and the editable import preview.
export function indexGrid(blocks, rows, cols) {
  const numbers = Array(blocks.length).fill(0);
  const words = { Across: [], Down: [] };
  let number = 0;
  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i] !== ".") continue;
    const x = i % cols;
    const across =
      (x === 0 || blocks[i - 1] === "#") &&
      x + 1 < cols &&
      blocks[i + 1] === ".";
    const down =
      (i < cols || blocks[i - cols] === "#") &&
      i + cols < rows * cols &&
      blocks[i + cols] === ".";
    if (across || down) numbers[i] = ++number;
    for (const [starts, direction, stride] of [
      [across, "Across", 1],
      [down, "Down", cols],
    ]) {
      if (!starts) continue;
      const cells = [];
      for (let j = i; blocks[j] === "."; j += stride) {
        if (direction === "Across" && j !== i && j % cols === 0) break;
        cells.push(j);
      }
      const word = { number, direction, cells };
      for (const j of cells) words[direction][j] = word;
    }
  }
  const entries = ["Across", "Down"].flatMap((direction) =>
    words[direction].filter((word, i) => word.cells[0] === i),
  );
  return { numbers, words, entries };
}

export function sampleBlocks(image, bounds, rows, cols) {
  const { width, height, data } = image;
  const dx = (bounds.w * width) / cols,
    dy = (bounds.h * height) / rows;
  let blocks = "";
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      let dark = 0;
      // Stay clear of grid rules and the clue number at the upper left.
      for (let sy = 0; sy < 5; sy++)
        for (let sx = 0; sx < 5; sx++) {
          const x = Math.min(
            width - 1,
            Math.floor(bounds.x * width + (col + 0.26 + 0.12 * sx) * dx),
          );
          const y = Math.min(
            height - 1,
            Math.floor(bounds.y * height + (row + 0.3 + 0.11 * sy) * dy),
          );
          if (data[4 * (y * width + x)] < 112) dark++;
        }
      blocks += dark >= 19 ? "#" : ".";
    }
  }
  return blocks;
}

function centers(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const start = lines[i];
    while (i + 1 < lines.length && lines[i + 1] - lines[i] <= 2) i++;
    out.push((start + lines[i]) / 2);
  }
  return out;
}
function spaced(positions) {
  if (positions.length < 4 || positions.length > 65) return false;
  const step = (positions.at(-1) - positions[0]) / (positions.length - 1);
  return (
    step >= 5 &&
    positions.every(
      (p, i) =>
        Math.abs(p - positions[0] - i * step) < Math.max(2.6, step * 0.12),
    )
  );
}

// An unrelated newspaper rule can have the exact width of the grid.
function regularRuns(lines) {
  const runs = [];
  let start = 0;
  while (start + 3 < lines.length) {
    const step = lines[start + 1] - lines[start];
    let end = start + 1;
    while (
      end + 1 < lines.length &&
      Math.abs(lines[end + 1] - lines[end] - step) <= Math.max(2.5, step * 0.1)
    )
      end++;
    if (end - start >= 3) runs.push(lines.slice(start, end + 1));
    start = end;
  }
  return runs;
}

export function findGrids(image) {
  const { width, height, data } = image;
  const groups = [];
  const minRun = Math.max(40, width * 0.12);
  const tolerance = Math.max(3, width * 0.003);
  // Horizontal grid rules have roughly the same start and end, even when
  // individual black squares merge into the rule.
  for (let y = 0; y < height; y++) {
    let start = 0;
    for (let x = 0; x <= width; x++) {
      if (x < width && data[(y * width + x) * 4] < 124) continue;
      if (x - start >= minRun) {
        let g = groups.find(
          (g) =>
            Math.abs(start - g.left) <= tolerance &&
            Math.abs(x - 1 - g.right) <= tolerance,
        );
        if (!g) {
          g = { left: start, right: x - 1, lines: [] };
          groups.push(g);
        }
        g.lines.push(y);
      }
      start = x + 1;
    }
  }
  const grids = [];
  for (const g of groups)
    for (const ys of regularRuns(centers(g.lines))) {
      if (!spaced(ys)) continue;
      const top = ys[0],
        bottom = ys.at(-1);
      const vertical = [];
      for (
        let x = Math.max(0, g.left - 3);
        x <= Math.min(width - 1, g.right + 3);
        x++
      ) {
        let dark = 0;
        const first = Math.ceil(top),
          last = Math.floor(bottom);
        for (let y = first; y <= last; y++)
          if (data[4 * (y * width + x)] < 148) dark++;
        if (dark / (last - first + 1) > 0.92) vertical.push(x);
      }
      const xs = centers(vertical);
      if (!spaced(xs)) continue;
      const cols = xs.length - 1,
        rows = ys.length - 1;
      const bounds = {
        x: xs[0] / width,
        y: top / height,
        w: (xs.at(-1) - xs[0]) / width,
        h: (bottom - top) / height,
      };
      const blocks = sampleBlocks(image, bounds, rows, cols);
      // Prefer large grids with clean open-cell interiors. This discounts
      // yesterday's small grid with letters already printed in its cells.
      let clean = 0,
        open = 0;
      for (let i = 0; i < blocks.length; i++) {
        if (blocks[i] === "#") continue;
        open++;
        let ink = 0;
        for (let sy = 0; sy < 7; sy++)
          for (let sx = 0; sx < 7; sx++) {
            const x = Math.floor(
              (bounds.x + (bounds.w * ((i % cols) + 0.19 + sx * 0.1)) / cols) *
                width,
            );
            const y = Math.floor(
              (bounds.y +
                (bounds.h * (Math.floor(i / cols) + 0.31 + sy * 0.08)) / rows) *
                height,
            );
            if (data[4 * (y * width + x)] < 150) ink++;
          }
        if (ink <= 2) clean++;
      }
      if (!open) continue;
      const score = bounds.w * bounds.h * (0.15 + (0.85 * clean) / open);
      grids.push({ rows, cols, bounds, blocks, score });
    }
  return grids;
}

export function bestGrid(grids) {
  return grids.reduce(
    (best, grid) => (!best || grid.score > best.score ? grid : best),
    null,
  );
}

export const detectGrid = (image) => bestGrid(findGrids(image));
