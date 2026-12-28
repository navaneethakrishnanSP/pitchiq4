// Wrapper around the Web Speech API that keeps listening through the browser's periodic
// auto-stops, and really stops when asked (the old code restarted itself after stop()).

export const LANGUAGES = [
  ["en-US", "English (US)"], ["en-GB", "English (UK)"], ["en-AU", "English (Australia)"],
  ["en-IN", "English (India)"], ["es-ES", "Español"], ["fr-FR", "Français"], ["de-DE", "Deutsch"],
  ["it-IT", "Italiano"], ["pt-BR", "Português (Brasil)"], ["nl-NL", "Nederlands"],
  ["hi-IN", "हिन्दी"], ["ta-IN", "தமிழ்"], ["ja-JP", "日本語"], ["ko-KR", "한국어"], ["zh-CN", "中文 (简体)"],
];

export function speechSupported(win = globalThis) {
  return Boolean(win.SpeechRecognition || win.webkitSpeechRecognition);
}

export function createRecognizer({ lang, onFinal, onInterim, onActive, onFatal }, win = globalThis) {
  const SR = win.SpeechRecognition || win.webkitSpeechRecognition;
  if (!SR) return null;

  let wanted = false;
  let rec = null;

  function spawn() {
    rec = new SR();
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;

    rec.onstart = () => onActive?.(true);
    rec.onresult = e => {
      let fin = "", interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) fin += `${t} `;
        else interim += t;
      }
      onInterim?.(interim);
      if (fin.trim()) onFinal?.(fin.trim());
    };
    rec.onerror = e => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed" || e.error === "language-not-supported") {
        wanted = false;
        onActive?.(false);
        onFatal?.(e.error);
      }
    };
    rec.onend = () => {
      onActive?.(false);
      if (wanted) {
        try { rec.start(); } catch { spawn(); rec.start(); }
      }
    };
  }

  return {
    start() {
      if (wanted) return;
      wanted = true;
      spawn();
      rec.start();
    },
    stop() {
      wanted = false;
      onInterim?.("");
      try { rec?.stop(); } catch { /* already stopped */ }
    },
  };
}
