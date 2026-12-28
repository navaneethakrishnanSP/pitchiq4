// Filler-word counting and highlighting. Pure functions: no React, no DOM.

// Defaults are words that are almost always filler. Ambiguous ones ("like", "so", "right",
// "just") are left out because they inflate counts; users can add them in settings.
export const DEFAULT_FILLERS = [
  "um", "uh", "er", "erm", "ah", "hmm",
  "you know", "i mean", "basically", "literally", "actually",
  "kind of", "sort of", "you see",
];

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function escapeHTML(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export function parseFillerList(text) {
  const seen = new Set();
  return String(text ?? "")
    .split(/[,\n]/)
    .map(s => s.trim().toLowerCase().replace(/\s+/g, " "))
    .filter(s => s && s.length <= 40 && !seen.has(s) && seen.add(s))
    .slice(0, 50);
}

// Unicode-aware word boundaries, so non-English fillers ("este", "ähm", "euh") work too.
function fillerRegex(fillers, flags) {
  const alts = [...fillers]
    .sort((a, b) => b.length - a.length)
    .map(f => escapeRe(f).replace(/ /g, "\\s+"));
  if (!alts.length) return null;
  return new RegExp(`(?<![\\p{L}\\p{N}'])(${alts.join("|")})(?![\\p{L}\\p{N}'])`, flags);
}

export function countFillers(text, fillers) {
  const counts = Object.fromEntries(fillers.map(f => [f, 0]));
  const re = fillerRegex(fillers, "giu");
  if (!re) return counts;
  for (const m of String(text ?? "").matchAll(re)) {
    const key = m[1].toLowerCase().replace(/\s+/g, " ");
    if (key in counts) counts[key] += 1;
  }
  return counts;
}

export function addCounts(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = (out[k] || 0) + v;
  return out;
}

// Returns safe HTML: the text is escaped first, then fillers are wrapped in <mark>.
export function highlightHTML(text, fillers) {
  const safe = escapeHTML(text);
  const re = fillerRegex(fillers.map(escapeHTML), "giu");
  return re ? safe.replace(re, '<mark class="fmark">$1</mark>') : safe;
}

export function countWords(text) {
  return String(text ?? "").trim().split(/\s+/).filter(Boolean).length;
}
