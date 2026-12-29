const fs = require("fs");
const path = require("path");

const envFile = path.join(__dirname, "..", ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const { loadConfig } = require("./config");
const { createApp } = require("./app");
const { createGeminiClient } = require("./services/gemini");
const log = require("./log");

let config;
try {
  config = loadConfig();
} catch (e) {
  log.error(e.message);
  process.exit(1);
}

const app = createApp(config, createGeminiClient(config.gemini));
const server = app.listen(config.port, () => {
  log.info(`PitchIQ backend on port ${config.port} (models: ${config.gemini.models.join(", ")})`);
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => server.close(() => process.exit(0)));
}
