// Extracts slide text and speaker notes from a .pptx in the order the deck is presented.
// .pptx is a zip of XML parts; we read only the parts we need, with regexes, because
// the structure we rely on (a:p / a:t runs, sldIdLst, relationships) is stable across
// PowerPoint, Keynote and Google Slides exports.
const JSZip = require("jszip");

class DeckError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
    this.expose = true;
  }
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
    if (e[0] === "#") {
      const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

// One string per paragraph; runs inside a paragraph are joined without separators
// because PowerPoint splits words across runs when formatting changes mid-word.
function paragraphs(xml) {
  const cleaned = xml.replace(/<a:fld\b[\s\S]*?<\/a:fld>/g, "");
  return [...cleaned.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)]
    .map(p => [...p[1].matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g)].map(t => decode(t[1])).join(""))
    .map(t => t.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function titleOf(xml) {
  for (const sp of xml.matchAll(/<p:sp\b[\s\S]*?<\/p:sp>/g)) {
    if (/<p:ph\b[^>]*type="(?:title|ctrTitle)"/.test(sp[0])) {
      const t = paragraphs(sp[0]).join(" ");
      if (t) return t;
    }
  }
  return null;
}

function relationships(xml) {
  const rels = {};
  for (const m of xml.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = /\bId="([^"]+)"/.exec(m[1])?.[1];
    const target = /\bTarget="([^"]+)"/.exec(m[1])?.[1];
    const type = /\bType="([^"]+)"/.exec(m[1])?.[1] || "";
    if (id && target) rels[id] = { target, type };
  }
  return rels;
}

function resolve(base, target) {
  if (target.startsWith("/")) return target.slice(1);
  const parts = base.split("/").slice(0, -1);
  for (const seg of target.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}

async function read(zip, path) {
  const f = zip.file(path);
  return f ? f.async("string") : null;
}

// Slide part paths in presentation order. Falls back to numeric file order when the
// presentation part is missing (some third-party exporters omit it).
async function slideOrder(zip) {
  const pres = await read(zip, "ppt/presentation.xml");
  const presRels = await read(zip, "ppt/_rels/presentation.xml.rels");
  if (pres && presRels) {
    const rels = relationships(presRels);
    const ordered = [...pres.matchAll(/<p:sldId\b[^>]*\br:id="([^"]+)"/g)]
      .map(m => rels[m[1]])
      .filter(r => r && /\/slide$/.test(r.type))
      .map(r => resolve("ppt/presentation.xml", r.target));
    if (ordered.length) return ordered;
  }
  const num = p => Number(/slide(\d+)\.xml$/.exec(p)[1]);
  return Object.keys(zip.files).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => num(a) - num(b));
}

async function notesFor(zip, slidePath) {
  const relsPath = slidePath.replace(/slides\/(slide\d+\.xml)$/, "slides/_rels/$1.rels");
  const relsXml = await read(zip, relsPath);
  if (!relsXml) return "";
  const notesRel = Object.values(relationships(relsXml)).find(r => /\/notesSlide$/.test(r.type));
  if (!notesRel) return "";
  const xml = await read(zip, resolve(slidePath, notesRel.target));
  if (!xml) return "";
  // Only the body placeholder holds the notes; the others are the slide image and number.
  const body = [...xml.matchAll(/<p:sp\b[\s\S]*?<\/p:sp>/g)]
    .filter(sp => /<p:ph\b[^>]*type="body"/.test(sp[0]))
    .flatMap(sp => paragraphs(sp[0]));
  return body.join(" ");
}

async function parsePPTX(buffer, { maxSlides = 150 } = {}) {
  let zip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new DeckError("This file is not a valid .pptx. Old .ppt files must be re-saved as .pptx first.");
  }

  const order = await slideOrder(zip);
  const slides = [];
  for (const path of order) {
    const xml = await read(zip, path);
    if (!xml || /<p:sld\b[^>]*\bshow="(?:0|false)"/.test(xml)) continue; // hidden slides are not presented
    const texts = paragraphs(xml);
    const title = titleOf(xml) || texts[0] || `Slide ${slides.length + 1}`;
    slides.push({
      index: slides.length + 1,
      title,
      body: texts.filter(t => t !== title).join(" • "),
      raw: texts.join(" "),
      notes: await notesFor(zip, path),
    });
  }

  if (!slides.length) throw new DeckError("No visible slides found in this .pptx.");
  if (slides.length > maxSlides) throw new DeckError(`This deck has ${slides.length} slides; the limit is ${maxSlides}.`);
  return slides;
}

module.exports = { parsePPTX, DeckError, paragraphs };
