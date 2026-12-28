// Builds the Express app. Kept separate from index.js so tests can create an app with a
// fake Gemini client and no listening port.
const path = require("path");
const fs = require("fs");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const multer = require("multer");
const { rateLimit } = require("express-rate-limit");

const { parsePPTX } = require("./services/pptxParser");
const coach = require("./services/coach");
const { analysisSession, chatRequest } = require("./validate");
const log = require("./log");

function limiter(windowMs, max, message) {
  return rateLimit({
    windowMs, max, standardHeaders: "draft-7", legacyHeaders: false,
    message: { error: message },
  });
}

function corsOptions(allowedOrigins) {
  // Same-origin requests carry no Origin header (or our own), so they always pass.
  // Cross-origin browsers are allowed only when listed in ALLOWED_ORIGINS.
  return {
    origin(origin, cb) {
      cb(null, !origin || allowedOrigins.includes("*") || allowedOrigins.includes(origin));
    },
    methods: ["GET", "POST"],
    allowedHeaders: ["Content-Type"],
  };
}

function apiRouter(config, gemini) {
  const { limits } = config;
  const router = express.Router();

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: limits.uploadMb * 1024 * 1024, files: 1 },
  });

  router.get("/config", (_req, res) => {
    res.json({ chatQuestions: limits.chatQuestions, maxSlides: limits.maxSlides, uploadMb: limits.uploadMb, model: gemini.model });
  });

  router.post("/upload", upload.single("file"), async (req, res) => {
    if (!req.file) return res.status(400).json({ error: "No file uploaded." });
    if (!/\.pptx$/i.test(req.file.originalname)) {
      return res.status(400).json({ error: "Only .pptx files are supported. Re-save .ppt or Keynote decks as .pptx." });
    }
    const slides = await parsePPTX(req.file.buffer, { maxSlides: limits.maxSlides });
    log.info(`upload: ${slides.length} slides, ${req.file.size} bytes`);
    res.json({ success: true, filename: req.file.originalname, slideCount: slides.length, slides });
  });

  router.post("/analyse", limiter(3600_000, limits.analysesPerHour, `Analysis limit reached (${limits.analysesPerHour}/hour). Try again later.`),
    async (req, res) => {
      const session = analysisSession(req.body, limits);
      const report = await coach.analyse(gemini, session);
      log.info(`analyse: ${session.slides.length} slides, score ${report.overallScore}`);
      res.json({ success: true, report });
    });

  router.post("/chat", limiter(3600_000, limits.chatsPerHour, "Chat limit reached. Try again later."),
    async (req, res) => {
      const { report, history, message } = chatRequest(req.body, limits);
      const reply = await coach.chat(gemini, report, history, message);
      res.json({ success: true, reply });
    });

  router.use((_req, res) => res.status(404).json({ error: "Not found" }));
  return router;
}

function serveFrontend(app, staticDir) {
  const dir = path.resolve(staticDir);
  const index = path.join(dir, "index.html");
  if (!fs.existsSync(index)) {
    log.warn(`STATIC_DIR set but ${index} not found; frontend will not be served`);
    return;
  }
  app.use(express.static(dir, { index: false, maxAge: "1h" }));
  app.get(/^\/(?!api\/|health$).*/, (_req, res) => res.sendFile(index));
}

function createApp(config, gemini) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        "default-src": ["'self'"],
        "style-src": ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        "font-src": ["'self'", "https://fonts.gstatic.com", "data:"],
        "img-src": ["'self'", "data:", "blob:"],
        "media-src": ["'self'", "blob:", "mediastream:"],
      },
    },
  }));
  app.use(cors(corsOptions(config.allowedOrigins)));
  app.use(limiter(15 * 60_000, config.limits.requestsPer15m, "Too many requests. Slow down."));
  app.use(express.json({ limit: "2mb" }));

  app.get("/health", (_req, res) => res.json({ status: "ok", model: gemini.model, ts: new Date().toISOString() }));
  app.use("/api", apiRouter(config, gemini));
  if (config.staticDir) serveFrontend(app, config.staticDir);
  app.use((_req, res) => res.status(404).json({ error: "Not found" }));

  app.use((err, _req, res, _next) => {
    if (err instanceof multer.MulterError) {
      const msg = err.code === "LIMIT_FILE_SIZE" ? `File too large (limit ${config.limits.uploadMb} MB).` : err.message;
      return res.status(400).json({ error: msg });
    }
    if (err.type === "entity.too.large") return res.status(413).json({ error: "Request too large." });
    if (err.type === "entity.parse.failed") return res.status(400).json({ error: "Malformed JSON body." });
    const status = err.status || 500;
    if (status >= 500) log.error(err.stack || err.message);
    res.status(status).json({ error: err.expose || status < 500 ? err.message : "Internal server error" });
  });

  return app;
}

module.exports = { createApp };
