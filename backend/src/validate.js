// Request-body validation for the analyse and chat endpoints. Everything that reaches the
// prompt builder has passed through here, with sizes capped so one request cannot blow up
// the token bill.

class BadRequest extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
    this.expose = true;
  }
}

const str = (v, max) => String(v ?? "").slice(0, max);
const num = (v, fallback = 0) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : fallback);

function analysisSession(body, { maxSlides }) {
  const b = body || {};
  if (!Array.isArray(b.slides) || !b.slides.length) throw new BadRequest("No slides provided.");
  if (b.slides.length > maxSlides) throw new BadRequest(`Too many slides (limit ${maxSlides}).`);
  if (!Array.isArray(b.slideDurations)) throw new BadRequest("No timing data.");
  if (!Array.isArray(b.finalTranscripts)) throw new BadRequest("No transcript data.");
  if (!b.finalTranscripts.some(t => String(t || "").trim())) {
    throw new BadRequest("No speech was recorded. Check your microphone permission and try again.");
  }

  const fillerCounts = {};
  for (const [k, v] of Object.entries(b.fillerCounts || {}).slice(0, 50)) {
    fillerCounts[str(k, 40)] = Math.round(num(v));
  }

  const n = b.slides.length;
  return {
    presenterName: str(b.presenterName, 80).trim() || "Presenter",
    language: str(b.language, 20).trim() || "en-US",
    sessionDurationSec: num(b.sessionDurationSec, 600) || 600,
    totalElapsed: num(b.totalElapsed),
    totalWords: Math.round(num(b.totalWords)),
    fillerCounts,
    slides: b.slides.map((s, i) => ({
      title: str(s?.title, 300) || `Slide ${i + 1}`,
      raw: str(s?.raw, 3000),
      notes: str(s?.notes, 3000),
    })),
    slideDurations: Array.from({ length: n }, (_, i) => num(b.slideDurations[i])),
    suggestedPerSlide: num(b.suggestedPerSlide, 60) || 60,
    finalTranscripts: Array.from({ length: n }, (_, i) => str(b.finalTranscripts[i], 8000)),
  };
}

function chatRequest(body, { chatQuestions }) {
  const b = body || {};
  const message = str(b.message, 2000).trim();
  if (!message) throw new BadRequest("Empty message.");
  if (!b.report || typeof b.report !== "object") throw new BadRequest("No report provided.");

  // history holds the turns before this message; the new message is not in it.
  const history = (Array.isArray(b.history) ? b.history : [])
    .filter(m => m && (m.role === "user" || m.role === "coach"))
    .slice(-2 * chatQuestions)
    .map(m => ({ role: m.role, content: str(m.content, 2000) }));

  const asked = history.filter(m => m.role === "user").length;
  if (asked >= chatQuestions) throw new BadRequest(`Chat limit reached (${chatQuestions} questions).`);

  return { report: b.report, history, message };
}

module.exports = { analysisSession, chatRequest, BadRequest };
