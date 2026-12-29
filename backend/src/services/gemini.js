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

function createGeminiClient({ apiKey, models, baseUrl, timeoutMs = 60_000, hedgeMs = 25_000, retryDelayMs = 2000, fetchImpl = fetch }) {
  // Models that recently timed out or are gone go to the back of the queue for a while,
  // so one slow model does not delay every request.
  const avoidUntil = new Map();
  const avoid = model => avoidUntil.set(model, Date.now() + COOLDOWN_MS);
  const avoided = model => (avoidUntil.get(model) || 0) > Date.now();

  async function call(model, prompt, { maxTokens = 8192, json = false, temperature = 0.7 } = {}, cancel) {
    const generationConfig = { temperature, maxOutputTokens: maxTokens };
    if (json) generationConfig.responseMimeType = "application/json";

    let res, data;
    try {
      res = await fetchImpl(`${baseUrl}/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig }),
        signal: AbortSignal.any([cancel, AbortSignal.timeout(timeoutMs)]),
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

  // Runs one pass over `queue`. The next model starts when the current one fails, or when it
  // has been silent for hedgeMs; slow models keep running and the first answer wins.
  function race(queue, prompt, opts) {
    return new Promise((resolve, reject) => {
      const running = new Map(); // model -> { controller, order }
      const again = [];
      let next = 0, timer, lastError, settled = false;

      const settle = (fn, value) => {
        settled = true;
        clearTimeout(timer);
        for (const { controller } of running.values()) controller.abort();
        fn(value);
      };

      const launch = () => {
        clearTimeout(timer);
        if (next >= queue.length) {
          if (!running.size) settle(resolve, { again, lastError });
          return;
        }
        const model = queue[next];
        const order = next++;
        const controller = new AbortController();
        running.set(model, { controller, order });
        timer = setTimeout(launch, hedgeMs);

        call(model, prompt, opts, controller.signal).then(
          text => {
            if (settled) return;
            running.delete(model);
            for (const [m, r] of running) if (r.order < order) avoid(m); // beaten despite a head start
            settle(resolve, { text });
          },
          e => {
            if (settled) return;
            running.delete(model);
            if (!(e instanceof UpstreamError) || e.kind === "other") return settle(reject, e);
            log.warn(`model ${model} failed (${e.kind}): ${e.message}`);
            if (e.kind === "busy") again.push(model);
            else avoid(model);
            lastError = e;
            launch();
          },
        );
      };
      launch();
    });
  }

  async function generate(prompt, opts) {
    const queue = [...models.filter(m => !avoided(m)), ...models.filter(avoided)];
    let result = await race(queue, prompt, opts);
    if (result.text === undefined && result.again.length) {
      await new Promise(r => setTimeout(r, retryDelayMs));
      result = await race(result.again, prompt, opts); // temporary failures get a second chance
    }
    if (result.text === undefined) throw result.lastError;
    return result.text;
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
