// Requests go to VITE_API_BASE when set (frontend and backend on different hosts),
// otherwise to the same origin (Docker image, dev proxy, or a hosting rewrite).
const BASE = (import.meta.env.VITE_API_BASE || "").replace(/\/+$/, "");

async function req(path, opts = {}) {
  let res;
  try {
    res = await fetch(BASE + path, opts);
  } catch {
    throw new Error("Cannot reach the PitchIQ server. Check that the backend is running.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `Server error (${res.status})`);
  if (!data) throw new Error("The server sent an unexpected response.");
  return data;
}

const json = body => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export function getServerConfig() {
  return req("/api/config");
}

export function uploadPPTX(file) {
  const fd = new FormData();
  fd.append("file", file);
  return req("/api/upload", { method: "POST", body: fd });
}

export async function analyseSession(payload) {
  return (await req("/api/analyse", json(payload))).report;
}

export async function sendChat(payload) {
  return (await req("/api/chat", json(payload))).reply;
}
