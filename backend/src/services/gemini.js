// Thin Gemini REST client. The API key is sent in a header, never in the URL,
// so it cannot leak into proxy or access logs.

const log = require("../log");

class UpstreamError extends Error {
  // kind: "slow" and "busy" are worth trying on another model, "missing" too; "other" is not.
  constructor(message, status = 502, kind = "other") {
    super(message);
    this.status = status;
    this.kind = kind;
    this.expose = true;
  }
}

const COOLDOWN_MS = 5 * 60_000;

function createGeminiClient({ apiKey, models, baseUrl, timeoutMs = 60_000, retryDelayMs = 2000, fetchImpl = fetch }) {
  // Models that recently timed out or are gone go to the back of the queue for a while,
  // so one slow model does not delay every request.
  const avoidUntil = new Map();
  const avoided = model => (avoidUntil.get(model) || 0) > Date.now();

  async function call(model, prompt, { maxTokens = 8192, json = false, temperature = 0.7 } = {}) {
    const generationConfig = { temperature, maxOutputTokens: maxTokens };
    if (json) generationConfig.responseMimeType = "application/json";

    let res, data;
    try {
      res = await fetchImpl(`${baseUrl}/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      data = await res.json().catch(e => {
        if (e.name === "TimeoutError" || e.name === "AbortError") throw e;
        return {};
      });
    } catch (e) {
      if (e.name === "TimeoutError" || e.name === "AbortError") {
        throw new UpstreamError("The AI model took too long to respond. Try again.", 504, "slow");
      }
      throw new UpstreamError("Could not reach the AI service.", 504, "busy");
    }

    if (!res.ok) {
      const detail = data?.error?.message || `HTTP ${res.status}`;
      if (res.status === 404) {
        throw new UpstreamError(`Model "${model}" is not available (${detail}). Set GEMINI_MODEL to a current model.`, 502, "missing");
      }
      if (res.status === 429) throw new UpstreamError("The AI service is rate-limited right now. Try again in a minute.", 503, "busy");
      if (res.status >= 500) throw new UpstreamError("The AI service is overloaded right now. Try again in a minute.", 503, "busy");
      throw new UpstreamError(`AI service error: ${detail}`);
    }

    const parts = data?.candidates?.[0]?.content?.parts || [];
    const text = parts.map(p => p.text || "").join("").trim();
    if (!text) {
      const reason = data?.candidates?.[0]?.finishReason || data?.promptFeedback?.blockReason || "unknown";
      throw new UpstreamError(`The AI returned an empty response (reason: ${reason}).`);
    }
    if (data.candidates[0].finishReason === "MAX_TOKENS") {
      throw new UpstreamError("The AI's answer was too long and got cut off. Please try again.");
    }
    return text;
  }

  // Try each model in order, then give the ones that failed fast a second chance.
  async function generate(prompt, opts) {
    let lastError;
    let queue = [...models.filter(m => !avoided(m)), ...models.filter(avoided)];
    for (let round = 0; round < 2 && queue.length; round++) {
      if (round) await new Promise(r => setTimeout(r, retryDelayMs));
      const again = [];
      for (const model of queue) {
        try {
          return await call(model, prompt, opts);
        } catch (e) {
          if (!(e instanceof UpstreamError) || e.kind === "other") throw e;
          log.warn(`model ${model} failed (${e.kind}): ${e.message}`);
          if (e.kind === "busy") again.push(model);
          else avoidUntil.set(model, Date.now() + COOLDOWN_MS);
          lastError = e;
        }
      }
      queue = again;
    }
    throw lastError;
  }

  return { generate, model: models[0] };
}

function parseModelJSON(raw) {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try { return JSON.parse(cleaned.slice(start, end + 1)); } catch { /* fall through */ }
    }
    throw new UpstreamError("The AI returned a malformed report. Please try again.");
  }
}

module.exports = { createGeminiClient, parseModelJSON, UpstreamError };
