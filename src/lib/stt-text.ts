// Client-safe helpers for speech-to-text results.

/** Phrases speech-to-text models invent on silence or noise (subtitle credits, "thanks for watching"). */
const HALLUCINATIONS = [
  /زیرنویس/,
  /amara/i,
  /subtitle/i,
  /تماشا\s*(کردید|کنید)/,
  /^\s*(\.|…|،)+\s*$/,
  /^\s*(music|موسیقی)\s*$/i,
];

/** Tidy a transcript; returns "" when it is empty or a known silence hallucination. */
export function cleanTranscript(raw: string | null | undefined): string {
  const text = (raw ?? "")
    // Whisper occasionally emits Arabic keyboard variants even for Persian; normalize without rewriting the words.
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[ـ‏‎]/g, "")
    .replace(/\s+([،.!؟?])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "";
  if (HALLUCINATIONS.some((pattern) => pattern.test(text))) return "";
  return text;
}

/** The recording format this device can produce, best first (Android/Chrome: webm, iPhone: mp4). */
export function pickRecordingMime(isSupported: (mime: string) => boolean): string {
  for (const mime of [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
    "audio/aac",
  ]) {
    if (isSupported(mime)) return mime;
  }
  return "";
}

/** File extension for an audio MIME type, so the transcriber recognises the format. */
export function audioExtension(mime: string): string {
  if (mime.includes("mp4") || mime.includes("aac") || mime.includes("m4a")) return "m4a";
  if (mime.includes("ogg")) return "ogg";
  if (mime.includes("wav")) return "wav";
  if (mime.includes("mpeg") || mime.includes("mp3")) return "mp3";
  return "webm";
}
