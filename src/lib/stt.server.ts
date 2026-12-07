// Server-side speech-to-text for voice mode: the user's recorded audio becomes Persian text here,
// so voice never depends on the phone's own (Google) speech service.
// Order: Groq Whisper when GROQ_API_KEY or GROQ_APIKEY is set, then Lovable AI transcription.
import { GatewayError, PaymentRequiredError, transcribeAudio } from "@lovable.dev/ai-gateway";

import { cleanApiKey, resolveGroqKey } from "@/lib/ai-provider.server";
import { cleanTranscript } from "@/lib/stt-text";

/** `status` is what /api/stt returns; 503 means "no transcriber works right now" so the app may use the phone's recognizer. */
export class SttError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "SttError";
  }
}

const PROMPT = "گفت‌وگوی دوستانه و خودمونی به فارسی محاوره‌ای تهرانی.";

async function groqTranscribe(file: File, key: string): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  form.append("model", "whisper-large-v3-turbo");
  form.append("language", "fa");
  form.append("prompt", PROMPT);
  form.append("response_format", "json");
  const response = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
    body: form,
  });
  if (!response.ok) throw new Error(`Groq STT HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`);
  const data = (await response.json()) as { text?: string };
  return data.text ?? "";
}

async function lovableTranscribe(file: File): Promise<string> {
  const result = await transcribeAudio({ model: "openai/gpt-transcribe", file, language: "fa", prompt: PROMPT });
  return typeof result === "string" ? result : (result.text ?? "");
}

export async function transcribePersian(file: File, env: Record<string, string | undefined>): Promise<string> {
  const groqKey = resolveGroqKey(env);
  if (groqKey) {
    try {
      return cleanTranscript(await groqTranscribe(file, groqKey));
    } catch (error) {
      console.warn("Groq transcription failed, trying Lovable AI", error);
    }
  }
  if (!cleanApiKey(env["LOVABLE_API_KEY"])) throw new SttError("سرویس تبدیل صدا به متن تنظیم نشده.", 503);
  try {
    return cleanTranscript(await lovableTranscribe(file));
  } catch (error) {
    console.error("Transcription failed", error instanceof GatewayError ? error.toJSON() : error);
    if (error instanceof PaymentRequiredError) throw new SttError("اعتبار سرویس تبدیل صدا تمام شده.", 503);
    throw new SttError("تبدیل صدا به متن ممکن نشد؛ دوباره بگو.", 502);
  }
}
