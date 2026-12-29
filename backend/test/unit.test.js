process.env.LOG_LEVEL = "silent";
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadConfig } = require("../src/config");
const { createGeminiClient, parseModelJSON } = require("../src/services/gemini");
const { normaliseReport, buildAnalysisPrompt } = require("../src/services/coach");

test("config: missing key throws, defaults apply, bad ints rejected", () => {
  assert.throws(() => loadConfig({}), /GEMINI_API_KEY/);
  const c = loadConfig({ GEMINI_API_KEY: "k", ALLOWED_ORIGINS: "https://a.com/, https://b.com" });
  assert.deepEqual(c.gemini.models, ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite"]);
  assert.deepEqual(loadConfig({ GEMINI_API_KEY: "k", GEMINI_MODEL: "m", GEMINI_FALLBACK_MODELS: "" }).gemini.models, ["m"]);
  assert.deepEqual(c.allowedOrigins, ["https://a.com", "https://b.com"]);
  assert.throws(() => loadConfig({ GEMINI_API_KEY: "k", PORT: "abc" }), /PORT/);
});

test("gemini client sends key in header, not URL, and asks for JSON", async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, init };
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "{\"a\":1}" }] } }] }), { status: 200 });
  };
  const g = createGeminiClient({ apiKey: "SECRET", models: ["m-1"], baseUrl: "https://x/v1beta", fetchImpl });
  assert.equal(await g.generate("hi", { json: true }), "{\"a\":1}");
  assert.equal(seen.url, "https://x/v1beta/models/m-1:generateContent");
  assert.ok(!seen.url.includes("SECRET"));
  assert.equal(seen.init.headers["x-goog-api-key"], "SECRET");
  assert.equal(JSON.parse(seen.init.body).generationConfig.responseMimeType, "application/json");
});

test("gemini client maps a 404 to an actionable model message", async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ error: { message: "not found" } }), { status: 404 });
  const g = createGeminiClient({ apiKey: "k", models: ["gemini-2.0-flash"], baseUrl: "https://x", fetchImpl });
  await assert.rejects(g.generate("hi"), e => e.status === 502 && /GEMINI_MODEL/.test(e.message));
});

test("gemini client reports empty responses with the finish reason", async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ candidates: [{ finishReason: "SAFETY" }] }), { status: 200 });
  const g = createGeminiClient({ apiKey: "k", models: ["m"], baseUrl: "https://x", fetchImpl });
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

// plan: model -> list of outcomes, one per call
function scripted(plan) {
  const calls = [];
  const fetchImpl = async url => {
    const model = /models\/([^:]+):/.exec(url)[1];
    calls.push(model);
    const step = plan[model].shift();
    if (step === "slow") throw Object.assign(new Error("t"), { name: "TimeoutError" });
    if (step !== 200) return new Response("{}", { status: step });
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: model }] } }] }), { status: 200 });
  };
  const client = createGeminiClient({ apiKey: "k", models: Object.keys(plan), baseUrl: "https://x", retryDelayMs: 0, fetchImpl });
  return { calls, client };
}

test("falls back when a model is slow, retired or busy", async () => {
  const { calls, client } = scripted({ a: ["slow"], b: [404], c: [503], d: [200] });
  assert.equal(await client.generate("hi"), "d");
  assert.deepEqual(calls, ["a", "b", "c", "d"]);
});

test("busy models get one more try, slow ones do not", async () => {
  const { calls, client } = scripted({ a: ["slow"], b: [503, 200] });
  assert.equal(await client.generate("hi"), "b");
  assert.deepEqual(calls, ["a", "b", "b"]);
});

test("a bad request or key fails at once instead of trying other models", async () => {
  const { calls, client } = scripted({ a: [400], b: [200] });
  await assert.rejects(client.generate("hi"), /AI service error/);
  assert.deepEqual(calls, ["a"]);
});

test("a model that timed out is tried last on the next request", async () => {
  const { calls, client } = scripted({ a: ["slow"], b: [200, 200] });
  await client.generate("hi");
  await client.generate("hi");
  assert.deepEqual(calls, ["a", "b", "b"]);
});

test("an answer cut off by the token limit is an error, not a result", async () => {
  const body = { candidates: [{ content: { parts: [{ text: "You only spent" }] }, finishReason: "MAX_TOKENS" }] };
  const g = createGeminiClient({ apiKey: "k", models: ["m"], baseUrl: "https://x", fetchImpl: async () => new Response(JSON.stringify(body)) });
  await assert.rejects(g.generate("hi"), /cut off/);
});

test("a silent model is overtaken, cancelled and then avoided", async () => {
  const calls = [];
  let cancelled = false;
  const fetchImpl = (url, { signal }) => {
    const model = /models\/([^:]+):/.exec(url)[1];
    calls.push(model);
    if (model === "silent") {
      return new Promise((_, reject) => signal.addEventListener("abort", () => { cancelled = true; reject(signal.reason); }));
    }
    return Promise.resolve(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "ok" }] } }] })));
  };
  const client = createGeminiClient({ apiKey: "k", models: ["silent", "quick"], baseUrl: "https://x", hedgeMs: 20, fetchImpl });
  assert.equal(await client.generate("hi"), "ok");
  assert.equal(cancelled, true);
  await client.generate("hi");
  assert.deepEqual(calls, ["silent", "quick", "quick"]);
});

test("the first model still wins if it answers after the backup started", async () => {
  const answer = (text, ms, signal) => new Promise((resolve, reject) => {
    setTimeout(() => resolve(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }))), ms);
    signal.addEventListener("abort", () => reject(signal.reason));
  });
  const fetchImpl = (url, { signal }) => (url.includes("/a:") ? answer("a", 60, signal) : answer("b", 2000, signal));
  const client = createGeminiClient({ apiKey: "k", models: ["a", "b"], baseUrl: "https://x", hedgeMs: 20, fetchImpl });
  assert.equal(await client.generate("hi"), "a");
});
