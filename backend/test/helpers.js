// Builds minimal but structurally real .pptx buffers, so parser tests need no binary fixtures.
const JSZip = require("jszip");

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const para = runs => `<a:p>${[].concat(runs).map(r => `<a:r><a:t>${esc(r)}</a:t></a:r>`).join("")}</a:p>`;
const shape = (phType, paras) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="1" name="s"/><p:cNvSpPr/><p:nvPr>${phType ? `<p:ph type="${phType}"/>` : ""}</p:nvPr></p:nvSpPr><p:txBody>${paras.map(para).join("")}</p:txBody></p:sp>`;

// slides: [{ file: "slide3.xml", title, body: [..], notes, hidden }], order = array order
async function makeDeck(slides, { withPresentation = true } = {}) {
  const zip = new JSZip();
  const presRels = [];
  const ids = [];
  slides.forEach((s, i) => {
    const file = s.file || `slide${i + 1}.xml`;
    const n = /slide(\d+)/.exec(file)[1];
    const title = s.title === undefined ? [] : [shape("title", [s.title])];
    const body = s.body ? [shape(null, s.body)] : [];
    zip.file(`ppt/slides/${file}`,
      `<?xml version="1.0"?><p:sld ${NS}${s.hidden ? ' show="0"' : ""}><p:cSld><p:spTree>${title.join("")}${body.join("")}</p:spTree></p:cSld></p:sld>`);
    if (s.notes) {
      zip.file(`ppt/slides/_rels/${file}.rels`,
        `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId2" Type="${REL}/notesSlide" Target="../notesSlides/notesSlide${n}.xml"/></Relationships>`);
      zip.file(`ppt/notesSlides/notesSlide${n}.xml`,
        `<?xml version="1.0"?><p:notes ${NS}><p:cSld><p:spTree>${shape("sldImg", [])}${shape("body", [s.notes])}<p:sp><p:nvSpPr><p:cNvPr id="4" name="n"/><p:cNvSpPr/><p:nvPr><p:ph type="sldNum"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:fld id="x" type="slidenum"><a:t>${n}</a:t></a:fld></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`);
    }
    presRels.push(`<Relationship Id="rId${i + 10}" Type="${REL}/slide" Target="slides/${file}"/>`);
    ids.push(`<p:sldId id="${256 + i}" r:id="rId${i + 10}"/>`);
  });
  if (withPresentation) {
    zip.file("ppt/presentation.xml", `<?xml version="1.0"?><p:presentation ${NS}><p:sldIdLst>${ids.join("")}</p:sldIdLst></p:presentation>`);
    zip.file("ppt/_rels/presentation.xml.rels",
      `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presRels.join("")}</Relationships>`);
  }
  return zip.generateAsync({ type: "nodebuffer" });
}

function fakeGemini(reply) {
  const calls = [];
  return {
    model: "fake-model",
    calls,
    async generate(prompt, opts) {
      calls.push({ prompt, opts });
      if (reply instanceof Error) throw reply;
      return typeof reply === "function" ? reply(prompt, opts) : reply;
    },
  };
}

module.exports = { makeDeck, fakeGemini };
