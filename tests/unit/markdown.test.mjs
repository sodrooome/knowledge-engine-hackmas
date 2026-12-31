// Table parsing in the answer renderer (the pure parts; rendering itself needs a DOM).
import { test } from "node:test";
import assert from "node:assert/strict";
import { isTableStart, tableCells } from "../../public/js/markdown.js";

test("a header row followed by a separator row starts a table", () => {
  assert.equal(isTableStart(["| a | b |", "|---|---|"], 0), true);
  assert.equal(isTableStart(["a | b", "--- | ---"], 0), true);
  assert.equal(isTableStart(["| a | b |", "| :--- | :---: |"], 0), true);
});

test("pipes without a separator row are not a table", () => {
  assert.equal(isTableStart(["| a | b |"], 0), false); // last line
  assert.equal(isTableStart(["| a | b |", "| 1 | 2 |"], 0), false);
  assert.equal(isTableStart(["no pipes", "---"], 0), false);
  assert.equal(isTableStart(["a | b", "text - with dash"], 0), false);
});

test("cells are split and trimmed, with or without outer pipes", () => {
  assert.deepEqual(tableCells("| a | b |"), ["a", "b"]);
  assert.deepEqual(tableCells("a | b"), ["a", "b"]);
  assert.deepEqual(tableCells("|  x  |   |"), ["x", ""]);
});

test("an escaped pipe stays inside its cell", () => {
  assert.deepEqual(tableCells("| a \\| b | c |"), ["a | b", "c"]);
});
