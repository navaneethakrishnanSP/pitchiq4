// Stand-in for the Gemini REST API. It fails every call between POST /__fail and POST /__recover.
const http = require("node:http");

let failing = false;
const requests = [];

const report = {
  overallScore: 78, overallFeedback: "Clear structure, rushed ending.", paceRating: "Good", clarityRating: "Good",
  engagementRating: "Medium", strengths: ["Structure", "Tone", "Examples"], improvements: ["Pace", "Close", "Eye contact"],
  fillerWordAdvice: "Pause instead of saying um.", topTip: "Slow down on the last slide.",
  slideAnalysis: [{ slideNum: 1, title: "x", rating: "Good", score: 80, howTheyPresented: "Said hello." }],
};

http.createServer((req, res) => {
  let body = "";
  req.on("data", c => (body += c));
  req.on("end", () => {
    const send = (status, obj) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
    if (req.url === "/__fail" || req.url === "/__recover") { failing = req.url === "/__fail"; return send(200, {}); }
    if (req.url === "/__requests") return send(200, requests);
    if (!/:generateContent$/.test(req.url)) return send(200, {});
    const parsed = JSON.parse(body);
    requests.push({ url: req.url, key: req.headers["x-goog-api-key"], prompt: parsed.contents[0].parts[0].text });
    if (failing) { return send(503, { error: { message: "overloaded" } }); }
    const isJson = parsed.generationConfig?.responseMimeType === "application/json";
    send(200, { candidates: [{ content: { parts: [{ text: isJson ? JSON.stringify(report) : "Coach says: practise the ending." }] } }] });
  });
}).listen(Number(process.env.PORT));
