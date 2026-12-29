// Runtime configuration, read once from the environment.
// Every knob a self-hoster might want to change lives here.

const DEFAULT_MODEL = "gemini-3.8-flash";
// Tried in order when the main model is slow, overloaded, over quota or retired.
const DEFAULT_FALLBACKS = "gemini-3.6-flash,gemini-3.5-flash-lite";
const DEFAULT_GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";

function int(name, fallback, env) {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`${name} must be a non-negative integer, got "${raw}"`);
  }
  return n;
}

function list(raw) {
  return (raw || "")
    .split(",")
    .map(s => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

function loadConfig(env = process.env) {
  const apiKey = (env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not set. Copy backend/.env.example to backend/.env and add your key.");
  }

  const model = (env.GEMINI_MODEL || DEFAULT_MODEL).trim();
  return {
    port:            int("PORT", 4000, env),
    gemini: {
      apiKey,
      models:        [...new Set([model, ...list(env.GEMINI_FALLBACK_MODELS ?? DEFAULT_FALLBACKS)])],
      baseUrl:       (env.GEMINI_BASE_URL || DEFAULT_GEMINI_BASE).trim().replace(/\/+$/, ""),
      timeoutMs:     int("GEMINI_TIMEOUT_MS", 60_000, env),
      hedgeMs:       int("GEMINI_HEDGE_MS", 25_000, env),
    },
    allowedOrigins:  list(env.ALLOWED_ORIGINS),
    trustProxy:      int("TRUST_PROXY", 1, env),
    staticDir:       (env.STATIC_DIR || "").trim(),
    limits: {
      uploadMb:        int("MAX_UPLOAD_MB", 50, env),
      maxSlides:       int("MAX_SLIDES", 150, env),
      chatQuestions:   int("CHAT_MAX_QUESTIONS", 10, env),
      analysesPerHour: int("RATE_ANALYSE_PER_HOUR", 30, env),
      chatsPerHour:    int("RATE_CHAT_PER_HOUR", 200, env),
      requestsPer15m:  int("RATE_GLOBAL_PER_15M", 300, env),
    },
  };
}

module.exports = { loadConfig, DEFAULT_MODEL };
