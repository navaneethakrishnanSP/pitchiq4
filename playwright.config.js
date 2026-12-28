const { defineConfig } = require("@playwright/test");

const MOCK_PORT = 4801;
const APP_PORT = 4802;

module.exports = defineConfig({
  testDir: "e2e",
  timeout: 45_000,
  retries: 0,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${APP_PORT}`, trace: "retain-on-failure" },
  webServer: [
    { command: "node e2e/mock-gemini.js", port: MOCK_PORT, env: { PORT: String(MOCK_PORT) } },
    {
      command: "node backend/src/index.js",
      port: APP_PORT,
      env: {
        PORT: String(APP_PORT),
        GEMINI_API_KEY: "e2e-key",
        GEMINI_BASE_URL: `http://127.0.0.1:${MOCK_PORT}/v1beta`,
        STATIC_DIR: "frontend/dist",
        CHAT_MAX_QUESTIONS: "2",
        LOG_LEVEL: "warn",
      },
    },
  ],
});
