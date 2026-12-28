// Thin Gemini REST client. The API key is sent in a header, never in the URL,
// so it cannot leak into proxy or access logs.

class UpstreamError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
    this.expose = true;
  }
}

function createGeminiClient({ apiKey, model, baseUrl, timeoutMs = 90_000, fetchImpl = fetch }) {
  const url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`;

  async function generate(prompt, { maxTokens = 8192, json = false, temperature = 0.7 } = {}) {
    const generationConfig = { temperature, maxOutputTokens: maxTokens };
    if (json) generationConfig.responseMimeType = "application/json";

    let res;
    try {
      res = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      const timedOut = e.name === "TimeoutError" || e.name === "AbortError";
      throw new UpstreamError(timedOut ? "The AI model took too long to respond. Try again." : "Could not reach the AI service.", 504);
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail = data?.error?.message || `HTTP ${res.status}`;
      if (res.status === 404) {
        throw new UpstreamError(`Model "${model}" is not available (${detail}). Set GEMINI_MODEL to a current model.`);
      }
      if (res.status === 429) throw new UpstreamError("The AI service is rate-limited right now. Try again in a minute.", 503);
      throw new UpstreamError(`AI service error: ${detail}`);
    }

    const parts = data?.candidates?.[0]?.content?.parts || [];
    const text = parts.map(p => p.text || "").join("").trim();
    if (!text) {
      const reason = data?.candidates?.[0]?.finishReason || data?.promptFeedback?.blockReason || "unknown";
      throw new UpstreamError(`The AI returned an empty response (reason: ${reason}).`);
    }
    return text;
  }

  return { generate, model };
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
