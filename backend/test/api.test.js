process.env.LOG_LEVEL = "silent";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createApp } = require("../src/app");
const { loadConfig } = require("../src/config");
const { makeDeck, fakeGemini } = require("./helpers");

const REPORT = JSON.stringify({
  overallScore: 81, overallFeedback: "Solid.", paceRating: "Good", clarityRating: "Good",
  engagementRating: "High", strengths: ["a", "b", "c"], improvements: ["x", "y", "z"],
  fillerWordAdvice: "Pause instead of um.", topTip: "Slow down.",
  slideAnalysis: [{ slideNum: 1, title: "Intro", rating: "Good", score: 80 }],
});

async function serve(gemini, env = {}) {
  const config = loadConfig({ GEMINI_API_KEY: "test", ...env });
  const server = createApp(config, gemini).listen(0);
  await new Promise(r => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, close: () => new Promise(r => server.close(r)) };
}

const session = (over = {}) => ({
  presenterName: "Ana", language: "en-GB", sessionDurationSec: 120, totalElapsed: 100, totalWords: 200,
  fillerCounts: { um: 3 }, slides: [{ title: "Intro", raw: "Intro text" }, { title: "End", raw: "" }],
  slideDurations: [60, 40], suggestedPerSlide: 60, finalTranscripts: ["hello um world", "thanks"], ...over,
});

const post = (base, path, body) => fetch(base + path, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});

test("health and config endpoints", async t => {
  const s = await serve(fakeGemini(REPORT), { CHAT_MAX_QUESTIONS: "7" });
  t.after(s.close);
  assert.equal((await (await fetch(s.base + "/health")).json()).status, "ok");
  const cfg = await (await fetch(s.base + "/api/config")).json();
  assert.equal(cfg.chatQuestions, 7);
});

test("upload parses a real .pptx and rejects other extensions", async t => {
  const s = await serve(fakeGemini(REPORT));
  t.after(s.close);
  const deck = await makeDeck([{ title: "Hello" }, { title: "World" }]);

  const fd = new FormData();
  fd.append("file", new Blob([deck]), "talk.pptx");
  const ok = await (await fetch(s.base + "/api/upload", { method: "POST", body: fd })).json();
  assert.equal(ok.slideCount, 2);

  const bad = new FormData();
  bad.append("file", new Blob([deck]), "talk.ppt");
  const res = await fetch(s.base + "/api/upload", { method: "POST", body: bad });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /Only \.pptx/);
});

test("upload over the size limit returns 400, not a hang", async t => {
  const s = await serve(fakeGemini(REPORT), { MAX_UPLOAD_MB: "0" });
  t.after(s.close);
  const fd = new FormData();
  fd.append("file", new Blob([Buffer.alloc(10)]), "big.pptx");
  const res = await fetch(s.base + "/api/upload", { method: "POST", body: fd });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /too large/);
});

test("analyse returns a normalised report with one entry per slide", async t => {
  const g = fakeGemini(REPORT);
  const s = await serve(g);
  t.after(s.close);
  const res = await post(s.base, "/api/analyse", session());
  assert.equal(res.status, 200);
  const { report } = await res.json();
  assert.equal(report.overallScore, 81);
  assert.equal(report.slideAnalysis.length, 2);
  assert.equal(report.slideAnalysis[1].title, "End");
  assert.equal(report.slideAnalysis[1].timeSpentSec, 40);
  assert.equal(g.calls[0].opts.json, true);
  assert.match(g.calls[0].prompt, /en-GB/);
});

test("analyse rejects a session with no speech", async t => {
  const s = await serve(fakeGemini(REPORT));
  t.after(s.close);
  const res = await post(s.base, "/api/analyse", session({ finalTranscripts: ["", " "] }));
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /No speech/);
});

test("async upstream failures reach the error handler with their status", async t => {
  const err = Object.assign(new Error("Model gone"), { status: 502, expose: true });
  const s = await serve(fakeGemini(err));
  t.after(s.close);
  const res = await post(s.base, "/api/analyse", session());
  assert.equal(res.status, 502);
  assert.equal((await res.json()).error, "Model gone");
});

test("unexpected errors do not leak internals", async t => {
  const s = await serve(fakeGemini(new Error("secret stack detail")));
  t.after(s.close);
  const res = await post(s.base, "/api/analyse", session());
  assert.equal(res.status, 500);
  assert.equal((await res.json()).error, "Internal server error");
});

test("chat allows exactly CHAT_MAX_QUESTIONS questions and does not duplicate the message", async t => {
  const g = fakeGemini("Coach reply");
  const s = await serve(g, { CHAT_MAX_QUESTIONS: "2" });
  t.after(s.close);
  const report = { overallScore: 50 };

  const first = await post(s.base, "/api/chat", { report, history: [], message: "Q1" });
  assert.equal(first.status, 200);
  assert.equal(g.calls[0].prompt.match(/Q1/g).length, 1);

  const history = [{ role: "user", content: "Q1" }, { role: "coach", content: "A1" }];
  assert.equal((await post(s.base, "/api/chat", { report, history, message: "Q2" })).status, 200);

  const full = [...history, { role: "user", content: "Q2" }, { role: "coach", content: "A2" }];
  const third = await post(s.base, "/api/chat", { report, history: full, message: "Q3" });
  assert.equal(third.status, 400);
});

test("CORS: unlisted origins get no allow header, listed ones do", async t => {
  const s = await serve(fakeGemini(REPORT), { ALLOWED_ORIGINS: "https://app.example.com" });
  t.after(s.close);
  const evil = await fetch(s.base + "/health", { headers: { Origin: "https://evil.example" } });
  assert.equal(evil.headers.get("access-control-allow-origin"), null);
  const good = await fetch(s.base + "/health", { headers: { Origin: "https://app.example.com" } });
  assert.equal(good.headers.get("access-control-allow-origin"), "https://app.example.com");
});

test("malformed JSON body gives 400", async t => {
  const s = await serve(fakeGemini(REPORT));
  t.after(s.close);
  const res = await fetch(s.base + "/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{oops" });
  assert.equal(res.status, 400);
});
