import test from "node:test";
import assert from "node:assert/strict";
import { createRecognizer, speechSupported } from "../src/lib/speech.js";

function fakeWindow() {
  const instances = [];
  class SR {
    constructor() { this.starts = 0; instances.push(this); }
    start() { this.starts += 1; this.onstart?.(); }
    stop() { this.onend?.(); }
  }
  return { win: { webkitSpeechRecognition: SR }, instances };
}

test("restarts after the browser's auto-stop while listening", () => {
  const { win, instances } = fakeWindow();
  const r = createRecognizer({ lang: "en-GB" }, win);
  r.start();
  instances[0].onend();               // browser ends the session on its own
  assert.equal(instances[0].starts, 2);
  assert.equal(instances[0].lang, "en-GB");
});

test("stop() really stops: no restart after onend", () => {
  const { win, instances } = fakeWindow();
  const active = [];
  const r = createRecognizer({ lang: "en-US", onActive: a => active.push(a) }, win);
  r.start();
  r.stop();
  assert.equal(instances[0].starts, 1);
  assert.equal(active.at(-1), false);
});

test("final and interim results are routed separately", () => {
  const { win, instances } = fakeWindow();
  const finals = [], interims = [];
  createRecognizer({ lang: "en-US", onFinal: f => finals.push(f), onInterim: i => interims.push(i) }, win).start();
  instances[0].onresult({
    resultIndex: 0,
    results: [Object.assign([{ transcript: "hello world" }], { isFinal: true }), Object.assign([{ transcript: "and" }], { isFinal: false })],
  });
  assert.deepEqual(finals, ["hello world"]);
  assert.deepEqual(interims, ["and"]);
});

test("permission denial is fatal and stops restarts", () => {
  const { win, instances } = fakeWindow();
  const fatal = [];
  createRecognizer({ lang: "en-US", onFatal: e => fatal.push(e) }, win).start();
  instances[0].onerror({ error: "not-allowed" });
  instances[0].onend();
  assert.deepEqual(fatal, ["not-allowed"]);
  assert.equal(instances[0].starts, 1);
});

test("unsupported browser returns null", () => {
  assert.equal(createRecognizer({ lang: "en-US" }, {}), null);
  assert.equal(speechSupported({}), false);
});
