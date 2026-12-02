// Print PDFs keep the clue text in column reading order, independently of
// the grid drawing. Keep the item positions to distinguish a printed label
// from a number appearing in the body of a clue.
export async function readClueItems(page) {
  const viewport = page.getViewport({ scale: 1 });
  const { items } = await page.getTextContent();
  return items
    .filter((item) => item.str?.trim())
    .map((item) => {
      const [x, y] = viewport.convertToViewportPoint(
        item.transform[4],
        item.transform[5],
      );
      return {
        text: item.str.trim(),
        x,
        y,
        width: item.width,
        height: item.height,
        pageX: (x + item.width / 2) / viewport.width,
        pageY: (y - item.height / 2) / viewport.height,
      };
    });
}

function appendText(text, part, previous) {
  if (!text) return part.text;
  const sameLine = Math.abs(previous.y - part.y) < part.height * 0.22;
  const joined =
    sameLine &&
    Math.abs(part.x - previous.x - previous.width) < part.height * 0.07;
  // A printed "17-, 27- or 45-Across" keeps the space after 27-.
  const wrapsHyphen =
    !sameLine &&
    (/\p{L}[-\u2010\u2011]$/u.test(text) ||
      (/\d-$/.test(text) && /^(Across|Down)\b/.test(part.text)));
  return text + (joined || wrapsHyphen ? "" : " ") + part.text;
}

export function extractClues(items, bounds, entries) {
  const clues = { Across: {}, Down: {} };
  const expected = { Across: new Set(), Down: new Set() };
  for (const word of entries) expected[word.direction].add(word.number);
  const outsideGrid = items.filter(
    ({ pageX: x, pageY: y }) =>
      x < bounds.x ||
      x > bounds.x + bounds.w ||
      y < bounds.y ||
      y > bounds.y + bounds.h,
  );
  let direction,
    number,
    previous,
    lastNumber = 0;
  for (let i = 0; i < outsideGrid.length; i++) {
    const part = outsideGrid[i],
      text = part.text;
    const heading = /^(across|down)\s*:?$/i.exec(text);
    if (heading) {
      direction = heading[1].toLowerCase() === "across" ? "Across" : "Down";
      number = null;
      lastNumber = 0;
      continue;
    }
    if (!direction) continue;
    if (
      /^(?:answer to (?:the )?previous puzzle|puzzle by\b|play all of our games\b)/i.test(
        text,
      )
    ) {
      direction = null;
      continue;
    }
    const match = /^(\d{1,4})(?:[.)]?\s+(.+)|[.)]?)$/.exec(text);
    const next = outsideGrid[i + 1];
    // A separate numeral sits on the same baseline immediately to the left
    // of the clue. A combined number/body item already carries its own label.
    const adjacent =
      next &&
      Math.abs(next.y - part.y) < part.height * 0.45 &&
      next.x >= part.x &&
      next.x - part.x - part.width < part.height * 2;
    if (
      match &&
      Number(match[1]) > lastNumber &&
      (match[2] ? expected[direction].has(Number(match[1])) : adjacent)
    ) {
      lastNumber = Number(match[1]);
      number = expected[direction].has(lastNumber) ? lastNumber : null;
      if (number) clues[direction][number] = match[2] || "";
    } else if (number) {
      clues[direction][number] = appendText(
        clues[direction][number],
        part,
        previous,
      );
    }
    previous = part;
  }
  return clues;
}

export function isEntryFilled(entry, letters) {
  return entry.cells.every((cell) => letters[cell]);
}

// A filled word starts at its first square.
export function firstEmptyCell(entry, letters) {
  return entry.cells.find((cell) => !letters[cell]) ?? entry.cells[0];
}

export function adjacentUnfinishedEntry(entries, current, step, letters) {
  const count = entries.length;
  let index = entries.indexOf(current);
  if (index < 0 && step < 0) index = 0;
  for (let visited = 0; visited < count; visited++) {
    index = (index + step + count) % count;
    if (!isEntryFilled(entries[index], letters)) return entries[index];
  }
  return null;
}

// Where the cursor goes after typing into cells[pos]. letters already holds
// the new letter. A word with blanks left jumps to its next blank, wrapping
// to the start. A complete word advances one square, skipping locked ones.
export function nextTypingCell(cells, pos, letters, locked = new Set()) {
  for (let step = 1; step < cells.length; step++) {
    const i = cells[(pos + step) % cells.length];
    if (!letters[i]) return i;
  }
  for (let next = pos + 1; next < cells.length; next++)
    if (!locked.has(cells[next])) return cells[next];
  return cells[pos];
}
