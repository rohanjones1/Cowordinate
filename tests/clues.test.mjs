import test from "node:test";
import assert from "node:assert/strict";
import { extractClues, adjacentUnfinishedEntry } from "../web/clues.mjs";
import { indexGrid } from "../web/grid.mjs";

const { entries, words } = indexGrid("....#....", 3, 3);
const bounds = { x: 0.5, y: 0, w: 0.5, h: 0.5 };
function item(text, x, y, width = 5) {
  return { text, x, y, width, height: 8, pageX: x / 200, pageY: y / 200 };
}
test("column changes, wrapped compounds and suspended clue references", () => {
  const items = [
    item("ACROSS", 15, 10),
    item("1", 1, 22),
    item("Well-", 12, 22),
    item("known name", 12, 32),
    item("3", 48, 20),
    item("See 2-", 58, 20),
    item("or 4-Down", 58, 30),
    item("DOWN", 58, 50),
    item("1 Look here", 48, 65),
    item("2", 48, 80),
    item("Other way", 58, 80),
    item("4", 150, 25),
    item("ANSWER TO PREVIOUS PUZZLE", 12, 120),
    item("OLD FILL", 12, 135),
  ];
  assert.deepEqual(extractClues(items, bounds, entries), {
    Across: { 1: "Well-known name", 3: "See 2- or 4-Down" },
    Down: { 1: "Look here", 2: "Other way" },
  });
});
test("Tab and Shift+Tab follow entries, including crossings and list boundaries", () => {
  const first = words.Across[0],
    lastAcross = words.Across[6],
    firstDown = words.Down[0],
    last = words.Down[2];
  assert.deepEqual(entries, [first, lastAcross, firstDown, last]);
  const letters = Array(9).fill("");
  assert.equal(
    adjacentUnfinishedEntry(entries, words.Across[1], 1, letters),
    lastAcross,
  );
  assert.equal(
    adjacentUnfinishedEntry(entries, lastAcross, 1, letters),
    firstDown,
  );
  assert.equal(
    adjacentUnfinishedEntry(entries, firstDown, -1, letters),
    lastAcross,
  );
  assert.equal(adjacentUnfinishedEntry(entries, first, -1, letters), last);
  assert.equal(adjacentUnfinishedEntry(entries, last, 1, letters), first);
  assert.equal(adjacentUnfinishedEntry([], null, 1, letters), null);
});

test("Tab skips filled entries in both directions and revisits erased crossings", () => {
  const [first, lastAcross, firstDown, lastDown] = entries;
  const letters = ["A", "B", "C", "D", "", "", "E", "", ""];
  assert.equal(
    adjacentUnfinishedEntry(entries, lastAcross, 1, letters),
    lastDown,
  );
  assert.equal(
    adjacentUnfinishedEntry(entries, lastDown, -1, letters),
    lastAcross,
  );
  assert.equal(
    adjacentUnfinishedEntry(entries, lastDown, 1, letters),
    lastAcross,
  );

  letters[0] = "";
  assert.equal(adjacentUnfinishedEntry(entries, lastDown, 1, letters), first);
  assert.equal(
    adjacentUnfinishedEntry(entries, lastAcross, 1, letters),
    firstDown,
  );
  assert.equal(adjacentUnfinishedEntry(entries, null, -1, letters), lastDown);

  assert.equal(
    adjacentUnfinishedEntry(entries, first, 1, Array(9).fill("A")),
    null,
  );
});
