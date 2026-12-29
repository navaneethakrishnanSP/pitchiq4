// Minimal levelled logger. LOG_LEVEL=silent in tests, info by default.
const LEVELS = { error: 0, warn: 1, info: 2 };
const threshold = () => (process.env.LOG_LEVEL === "silent" ? -1 : LEVELS[process.env.LOG_LEVEL] ?? LEVELS.info);

function write(level, msg) {
  if (LEVELS[level] > threshold()) return;
  const line = `${new Date().toISOString()} ${level.toUpperCase()} ${msg}\n`;
  (level === "info" ? process.stdout : process.stderr).write(line);
}

module.exports = {
  info: m => write("info", m),
  warn: m => write("warn", m),
  error: m => write("error", m),
};
