const test = require("node:test");
const assert = require("node:assert/strict");
const { parsePPTX } = require("../src/services/pptxParser");
const { makeDeck } = require("./helpers");

test("slides follow presentation order, not file-name order", async () => {
  const buf = await makeDeck([
    { file: "slide2.xml", title: "Intro" },
    { file: "slide10.xml", title: "Middle" },
    { file: "slide1.xml", title: "Ending" },
  ]);
  const slides = await parsePPTX(buf);
  assert.deepEqual(slides.map(s => s.title), ["Intro", "Middle", "Ending"]);
  assert.deepEqual(slides.map(s => s.index), [1, 2, 3]);
});

test("falls back to numeric file order without presentation.xml", async () => {
  const buf = await makeDeck([{ file: "slide10.xml", title: "Ten" }, { file: "slide2.xml", title: "Two" }], { withPresentation: false });
  assert.deepEqual((await parsePPTX(buf)).map(s => s.title), ["Two", "Ten"]);
});

test("runs split mid-word are joined into one paragraph", async () => {
  const buf = await makeDeck([{ title: "Q3", body: [["Rev", "enue grew ", "12%"]] }]);
  const [s] = await parsePPTX(buf);
  assert.equal(s.body, "Revenue grew 12%");
});

test("title placeholder wins over first text; entities decode", async () => {
  const buf = await makeDeck([{ title: "R&D <Plan>", body: ["first bullet"] }]);
  const [s] = await parsePPTX(buf);
  assert.equal(s.title, "R&D <Plan>");
  assert.equal(s.raw, "R&D <Plan> first bullet");
});

test("speaker notes are extracted without the slide-number field", async () => {
  const buf = await makeDeck([{ title: "A", notes: "Mention the pilot results" }]);
  const [s] = await parsePPTX(buf);
  assert.equal(s.notes, "Mention the pilot results");
});

test("hidden slides are skipped and indices stay contiguous", async () => {
  const buf = await makeDeck([{ title: "A" }, { title: "Hidden", hidden: true }, { title: "C" }]);
  const slides = await parsePPTX(buf);
  assert.deepEqual(slides.map(s => [s.index, s.title]), [[1, "A"], [2, "C"]]);
});

test("untitled slide gets a positional title", async () => {
  const buf = await makeDeck([{ title: undefined }]);
  assert.equal((await parsePPTX(buf))[0].title, "Slide 1");
});

test("rejects non-zip input with a 400", async () => {
  await assert.rejects(parsePPTX(Buffer.from("not a zip")), e => e.status === 400 && /not a valid \.pptx/.test(e.message));
});

test("enforces the slide limit", async () => {
  const buf = await makeDeck([{ title: "1" }, { title: "2" }, { title: "3" }]);
  await assert.rejects(parsePPTX(buf, { maxSlides: 2 }), /limit is 2/);
});
