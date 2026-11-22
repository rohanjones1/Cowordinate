import test from "node:test";
import assert from "node:assert/strict";
import { dailyPDFURL, nextDate, printDate } from "../web/daily.mjs";
import { readLetters } from "../web/answer.mjs";

test("builds the dated PDF URL across year and leap day boundaries", () => {
  assert.match(dailyPDFURL(nextDate("2026-12-31")), /\/Jan0127\.pdf$/);
  assert.match(dailyPDFURL(nextDate("2028-02-28")), /\/Feb2928\.pdf$/);
});

test("reads the printed date below the board rather than a date in a clue", () => {
  const items = [
    { text: "11/18/26", pageX: 0.25, pageY: 0.52 },
    { text: "11/19/26", pageX: 0.96, pageY: 0.52 },
  ];
  assert.equal(
    printDate(items, { x: 0.4, y: 0.08, w: 0.6, h: 0.42 }),
    "2026-11-19",
  );
});

test("checks grouped solution text against every open and blocked cell", () => {
  const grid = {
    bounds: { x: 0, y: 0, w: 1, h: 1 },
    rows: 2,
    cols: 3,
    blocks: "..#...",
  };
  const viewport = { width: 30, height: 20 };
  const across = { x: 2, y: 8, height: 6, width: 16, text: "A B" };
  const down = { x: 2, y: 18, height: 6, width: 25, text: "C D E" };
  assert.equal(readLetters([across, down], viewport, grid), "AB#CDE");
  assert.equal(readLetters([across], viewport, grid), null);
  assert.equal(
    readLetters(
      [{ ...across, width: 25, text: "A B C" }, down],
      viewport,
      grid,
    ),
    null,
  );
  assert.equal(
    readLetters([{ ...across, text: "A BC" }, down], viewport, grid),
    null,
  );
});
