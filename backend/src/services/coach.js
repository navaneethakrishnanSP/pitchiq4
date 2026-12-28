// Prompt building and report normalisation. Pure functions, so they are unit-testable
// without calling the model.
const { parseModelJSON } = require("./gemini");

const RATINGS = {
  pace: ["Too Fast", "Good", "Too Slow"],
  clarity: ["Poor", "Average", "Good", "Excellent"],
  engagement: ["Low", "Medium", "High"],
  slide: ["Weak", "Average", "Good", "Excellent"],
};

function fmt(sec) {
  const s = Math.abs(Math.round(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function clip(text, max) {
  const s = String(text ?? "");
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

function buildAnalysisPrompt(session) {
  const { presenterName, language, sessionDurationSec, totalElapsed, totalWords,
    fillerCounts, slides, slideDurations, suggestedPerSlide, finalTranscripts } = session;

  const totalFillers = Object.values(fillerCounts).reduce((a, b) => a + b, 0);
  const fillerLines = Object.entries(fillerCounts)
    .filter(([, v]) => v > 0)
    .map(([k, v]) => `  "${k}": ${v}`)
    .join("\n") || "  none detected";
  const wpm = totalElapsed > 0 ? Math.round((totalWords / totalElapsed) * 60) : 0;

  const slideDetail = slides.map((s, i) => [
    `SLIDE ${i + 1}: "${clip(s.title, 200)}"`,
    `Slide text: ${clip(s.raw, 1500) || "(no text)"}`,
    s.notes ? `Speaker notes (what they planned to say): ${clip(s.notes, 1500)}` : null,
    `Time spent: ${fmt(slideDurations[i])} | Suggested: ${fmt(suggestedPerSlide)}`,
    `Transcript: ${clip(finalTranscripts[i], 4000) || "(no speech recorded)"}`,
  ].filter(Boolean).join("\n")).join("\n---\n");

  return `You are an expert presentation coach. Give honest, specific, actionable feedback grounded in the data below.
Write all feedback text in the presenter's language (${language}).

SESSION
Presenter: ${clip(presenterName, 80)}
Target time: ${fmt(sessionDurationSec)} | Actual time: ${fmt(totalElapsed)}
Words spoken: ${totalWords} (${wpm} words per minute)
Filler words (total ${totalFillers}):
${fillerLines}

SLIDES
${slideDetail}

Return a single JSON object with exactly these keys:
{
  "overallScore": integer 0-100,
  "overallFeedback": "3-4 sentence honest assessment",
  "paceRating": one of ${JSON.stringify(RATINGS.pace)},
  "clarityRating": one of ${JSON.stringify(RATINGS.clarity)},
  "engagementRating": one of ${JSON.stringify(RATINGS.engagement)},
  "strengths": [3 strings],
  "improvements": [3 strings],
  "fillerWordAdvice": "string",
  "topTip": "the single most impactful tip",
  "slideAnalysis": [one object per slide, in order: {
    "slideNum": integer, "title": string, "rating": one of ${JSON.stringify(RATINGS.slide)}, "score": integer 0-100,
    "timeSpentSec": number, "suggestedSec": number, "timeAssessment": string,
    "howTheyPresented": "2-3 sentences", "howItShouldBe": "2-3 sentences",
    "fillerNote": string, "improvement": string }]
}`;
}

function pick(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback;
}

function score(value) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0;
}

function strings(value, n) {
  return (Array.isArray(value) ? value : []).map(String).filter(Boolean).slice(0, n);
}

// The model is asked for a fixed shape, but nothing guarantees it. Coerce every field so
// the frontend never renders undefined or crashes on a missing array.
function normaliseReport(raw, session) {
  const r = raw && typeof raw === "object" ? raw : {};
  const bySlide = Array.isArray(r.slideAnalysis) ? r.slideAnalysis : [];

  return {
    overallScore: score(r.overallScore),
    overallFeedback: String(r.overallFeedback || ""),
    paceRating: pick(r.paceRating, RATINGS.pace, "Good"),
    clarityRating: pick(r.clarityRating, RATINGS.clarity, "Average"),
    engagementRating: pick(r.engagementRating, RATINGS.engagement, "Medium"),
    strengths: strings(r.strengths, 5),
    improvements: strings(r.improvements, 5),
    fillerWordAdvice: String(r.fillerWordAdvice || ""),
    topTip: String(r.topTip || ""),
    slideAnalysis: session.slides.map((s, i) => {
      const a = bySlide[i] && typeof bySlide[i] === "object" ? bySlide[i] : {};
      return {
        slideNum: i + 1,
        title: String(a.title || s.title || `Slide ${i + 1}`),
        rating: pick(a.rating, RATINGS.slide, "Average"),
        score: score(a.score),
        timeSpentSec: Math.round(session.slideDurations[i] || 0),
        suggestedSec: Math.round(session.suggestedPerSlide),
        timeAssessment: String(a.timeAssessment || ""),
        howTheyPresented: String(a.howTheyPresented || ""),
        howItShouldBe: String(a.howItShouldBe || ""),
        fillerNote: String(a.fillerNote || ""),
        improvement: String(a.improvement || ""),
      };
    }),
  };
}

function buildChatPrompt(report, history, message) {
  const reportStr = clip(JSON.stringify(report), 6000);
  const historyStr = history
    .map(m => `${m.role === "user" ? "User" : "Coach"}: ${clip(m.content, 2000)}`)
    .join("\n");

  return `You are a warm, expert presentation coach. The user just finished a rehearsal and received this report (JSON):
${reportStr}

CONVERSATION SO FAR:
${historyStr || "(none)"}

User: ${clip(message, 2000)}

Answer as their coach: specific, honest, and referencing their actual data. Reply in the user's language.
Keep it to 3-5 sentences unless they ask for more.`;
}

async function analyse(gemini, session) {
  const raw = await gemini.generate(buildAnalysisPrompt(session), { json: true, maxTokens: 32768 });
  return normaliseReport(parseModelJSON(raw), session);
}

async function chat(gemini, report, history, message) {
  return gemini.generate(buildChatPrompt(report, history, message), { maxTokens: 8192 } /* includes the model's thinking */);
}

module.exports = { analyse, chat, buildAnalysisPrompt, buildChatPrompt, normaliseReport, fmt, RATINGS };
