import { createContext, useContext, useEffect, useState } from "react";
import { DEFAULT_FILLERS } from "./fillers";

const Ctx = createContext(null);
const PREFS_KEY = "pitchiq.prefs.v1";

function loadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
    return {
      language: typeof p.language === "string" ? p.language : navigator.language || "en-US",
      fillers: Array.isArray(p.fillers) && p.fillers.length ? p.fillers : DEFAULT_FILLERS,
      presenterName: typeof p.presenterName === "string" ? p.presenterName : "",
    };
  } catch {
    return { language: "en-US", fillers: DEFAULT_FILLERS, presenterName: "" };
  }
}

export function AppProvider({ children }) {
  const initial = loadPrefs();
  const [slides, setSlides] = useState([]);
  const [presenterName, setPresenterName] = useState(initial.presenterName);
  const [sessionSec, setSessionSec] = useState(600);
  const [language, setLanguage] = useState(initial.language);
  const [fillers, setFillers] = useState(initial.fillers);
  const [report, setReport] = useState(null);

  useEffect(() => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ language, fillers, presenterName }));
    } catch { /* storage disabled: preferences just won't persist */ }
  }, [language, fillers, presenterName]);

  return (
    <Ctx.Provider value={{
      slides, setSlides, presenterName, setPresenterName, sessionSec, setSessionSec,
      language, setLanguage, fillers, setFillers, report, setReport,
    }}>
      {children}
    </Ctx.Provider>
  );
}

export const useApp = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error("useApp outside AppProvider");
  return c;
};
