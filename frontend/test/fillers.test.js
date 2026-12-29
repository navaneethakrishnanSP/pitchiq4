import test from "node:test";
import assert from "node:assert/strict";
import { countFillers, highlightHTML, parseFillerList, escapeHTML, addCounts, countWords } from "../src/lib/fillers.js";

test("counts whole words and phrases, case-insensitive", () => {
  const c = countFillers("Um, so you  know, I mean UM it's umbrella season", ["um", "you know", "i mean"]);
  assert.deepEqual(c, { um: 2, "you know": 1, "i mean": 1 });
});

test("longer phrases win over their prefixes", () => {
  const c = countFillers("kind of kind", ["kind", "kind of"]);
  assert.deepEqual(c, { kind: 1, "kind of": 1 });
});

test("works for non-English fillers", () => {
  assert.deepEqual(countFillers("Ähm, also… euh", ["ähm", "euh"]), { "ähm": 1, euh: 1 });
});

test("highlight escapes HTML before marking fillers", () => {
  const html = highlightHTML("<img src=x onerror=alert(1)> um ok", ["um"]);
  assert.ok(!html.includes("<img"));
  assert.match(html, /&lt;img/);
  assert.match(html, /<mark class="fmark">um<\/mark>/);
});

test("escapeHTML handles quotes and ampersands", () => {
  assert.equal(escapeHTML(`a&b"c'<`), "a&amp;b&quot;c&#39;&lt;");
});

test("parseFillerList trims, lowercases, dedupes", () => {
  assert.deepEqual(parseFillerList(" Um, uh ,UM,\n you   know ,, "), ["um", "uh", "you know"]);
});

test("addCounts and countWords", () => {
  assert.deepEqual(addCounts({ um: 1 }, { um: 2, uh: 1 }), { um: 3, uh: 1 });
  assert.equal(countWords("  one two\nthree "), 3);
});
