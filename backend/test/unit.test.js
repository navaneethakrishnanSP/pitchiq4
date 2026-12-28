const test = require("node:test");
const assert = require("node:assert/strict");
const { loadConfig } = require("../src/config");
const { createGeminiClient, parseModelJSON } = require("../src/services/gemini");
const { normaliseReport, buildAnalysisPrompt } = require("../src/services/coach");

test("config: missing key throws, defaults apply, bad ints rejected", () => {
  assert.throws(() => loadConfig({}), /GEMINI_API_KEY/);
  const c = loadConfig({ GEMINI_API_KEY: "k", ALLOWED_ORIGINS: "https://a.com/, https://b.com" });
  assert.equal(c.gemini.model, "gemini-3.8-flash");
  assert.deepEqual(c.allowedOrigins, ["https://a.com", "https://b.com"]);
  assert.throws(() => loadConfig({ GEMINI_API_KEY: "k", PORT: "abc" }), /PORT/);
});

test("gemini client sends key in header, not URL, and asks for JSON", async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, init };
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "{\"a\":1}" }] } }] }), { status: 200 });
  };
  const g = createGeminiClient({ apiKey: "SECRET", model: "m-1", baseUrl: "https://x/v1beta", fetchImpl });
  assert.equal(await g.generate("hi", { json: true }), "{\"a\":1}");
  assert.equal(seen.url, "https://x/v1beta/models/m-1:generateContent");
  assert.ok(!seen.url.includes("SECRET"));
  assert.equal(seen.init.headers["x-goog-api-key"], "SECRET");
  assert.equal(JSON.parse(seen.init.body).generationConfig.responseMimeType, "application/json");
});

test("gemini client maps a 404 to an actionable model message", async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ error: { message: "not found" } }), { status: 404 });
  const g = createGeminiClient({ apiKey: "k", model: "gemini-2.0-flash", baseUrl: "https://x", fetchImpl });
  await assert.rejects(g.generate("hi"), e => e.status === 502 && /GEMINI_MODEL/.test(e.message));
});

test("gemini client reports empty responses with the finish reason", async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ candidates: [{ finishReason: "SAFETY" }] }), { status: 200 });
  const g = createGeminiClient({ apiKey: "k", model: "m", baseUrl: "https://x", fetchImpl });
  await assert.rejects(g.generate("hi"), /SAFETY/);
});

test("parseModelJSON tolerates fences and surrounding prose", () => {
  assert.deepEqual(parseModelJSON("```json\n{\"a\":1}\n```"), { a: 1 });
  assert.deepEqual(parseModelJSON("Here you go: {\"a\":2} hope it helps"), { a: 2 });
  assert.throws(() => parseModelJSON("no json here"), /malformed/);
});

test("normaliseReport coerces bad fields and aligns slides to the deck", () => {
  const session = { slides: [{ title: "A" }, { title: "B" }], slideDurations: [10, 20], suggestedPerSlide: 15 };
  const r = normaliseReport({ overallScore: 140, paceRating: "Zoom", strengths: "nope", slideAnalysis: [{ score: -5 }] }, session);
  assert.equal(r.overallScore, 100);
  assert.equal(r.paceRating, "Good");
  assert.deepEqual(r.strengths, []);
  assert.equal(r.slideAnalysis.length, 2);
  assert.equal(r.slideAnalysis[0].score, 0);
  assert.equal(r.slideAnalysis[1].title, "B");
  assert.equal(r.slideAnalysis[1].timeSpentSec, 20);
});

test("analysis prompt includes notes and words-per-minute", () => {
  const p = buildAnalysisPrompt({
    presenterName: "Ana", language: "es-ES", sessionDurationSec: 60, totalElapsed: 60, totalWords: 150,
    fillerCounts: {}, slides: [{ title: "T", raw: "r", notes: "say the thing" }], slideDurations: [60],
    suggestedPerSlide: 60, finalTranscripts: ["hola"],
  });
  assert.match(p, /150 words per minute/);
  assert.match(p, /say the thing/);
  assert.match(p, /es-ES/);
});
