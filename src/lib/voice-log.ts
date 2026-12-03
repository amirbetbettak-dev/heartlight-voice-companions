// A small in-memory diary of voice-mode steps (microphone, recognition, sending, reply, playback),
// shown in the troubleshooting panel and copyable as text.
import { useSyncExternalStore } from "react";

export type VoiceLogEntry = { at: number; event: string; detail?: string };

const MAX_ENTRIES = 250;
let entries: VoiceLogEntry[] = [];
const listeners = new Set<() => void>();

export function voiceLog(event: string, detail?: string) {
  const entry: VoiceLogEntry = detail ? { at: Date.now(), event, detail: detail.slice(0, 300) } : { at: Date.now(), event };
  entries = [...entries.slice(-(MAX_ENTRIES - 1)), entry];
  for (const listener of listeners) listener();
}

export function clearVoiceLog() {
  entries = [];
  for (const listener of listeners) listener();
}

export function getVoiceLog() {
  return entries;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const EMPTY: VoiceLogEntry[] = [];
export function useVoiceLog() {
  return useSyncExternalStore(subscribe, getVoiceLog, () => EMPTY);
}

function clock(at: number) {
  const d = new Date(at);
  const pad = (n: number, size = 2) => String(n).padStart(size, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

export function formatVoiceLog(list: VoiceLogEntry[] = entries) {
  const device = typeof navigator !== "undefined" ? navigator.userAgent : "";
  return [`Hamdam voice log — ${new Date().toISOString()}`, device, ...list.map((e) => `${clock(e.at)}  ${e.event}${e.detail ? ` — ${e.detail}` : ""}`)].join("\n");
}
