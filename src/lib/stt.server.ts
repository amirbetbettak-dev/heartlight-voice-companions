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

/** Whisper hears the wording, not a translation or a polished essay: keep the speaker's Tehrani voice verbatim. */
/**
 * Whisper hears the wording, not a translation or a polished essay: keep the speaker's Tehrani voice verbatim.
 * Groq rejects prompts longer than 896 characters (HTTP 400), so this stays well under that.
 */
export const PERSIAN_STT_PROMPT =
  "گفت‌وگوی خودمونی تهرانی؛ همون حرف‌ها رو با املای فارسی بنویس، بدون ترجمه یا ادبی‌کردن. " +
  "چطوری، چی شده، چه خبرا، می‌خوام، نمی‌دونم، نمی‌شه، بذار، بگو ببینم، یه‌کم، برات، باهات، " +
  "دمت گرم، داداش، رفیق، عزیزم، قربونت برم، نه بابا، ای بابا، ایول، خیالت راحت، حله، ولش کن، " +
  "حالم گرفته‌ست، دلم گرفته، اعصابم خورده، کلافه‌م، خسته‌م، حوصله‌م سر رفته، سرم شلوغه.";

/** Groq's documented limit for the Whisper `prompt` field. */
export const STT_PROMPT_MAX_CHARS = 896;

/** Each Whisper model has its own rate limit on Groq, so the second one still works when the first is busy. */
export const GROQ_STT_MODELS = ["whisper-large-v3-turbo", "whisper-large-v3"];

export function transcriptionForm(file: File, model = "whisper-large-v3-turbo", withPrompt = true): FormData {
  const form = new FormData();
  form.append("file", file);
  form.append("model", model);
  form.append("language", "fa");
  if (withPrompt) form.append("prompt", PERSIAN_STT_PROMPT);
  // Deterministic decoding reduces creative substitutions of unfamiliar colloquial words.
  form.append("temperature", "0");
  form.append("response_format", "json");
  return form;
}

class GroqSttHttpError extends Error {
  constructor(
    readonly status: number,
    body: string,
  ) {
    super(`Groq STT HTTP ${status}: ${body.slice(0, 200)}`);
  }
}

async function groqRequest(file: File, key: string, model: string, withPrompt: boolean): Promise<string> {
  const response = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
    body: transcriptionForm(file, model, withPrompt),
  });
  if (!response.ok) throw new GroqSttHttpError(response.status, await response.text());
  const data = (await response.json()) as { text?: string };
  return data.text ?? "";
}

/** Try each Groq Whisper model; a rejected request (400) is retried once without the prompt. */
async function groqTranscribe(file: File, key: string): Promise<string> {
  let lastError: unknown;
  for (const model of GROQ_STT_MODELS) {
    try {
      return await groqRequest(file, key, model, true);
    } catch (error) {
      lastError = error;
      if (error instanceof GroqSttHttpError && error.status === 400) {
        try {
          return await groqRequest(file, key, model, false);
        } catch (retryError) {
          lastError = retryError;
        }
      }
      if (error instanceof GroqSttHttpError && (error.status === 401 || error.status === 403)) break;
      console.warn("Groq transcription model failed", model, error);
    }
  }
  throw lastError;
}

async function lovableTranscribe(file: File): Promise<string> {
  const result = await transcribeAudio({
    model: "openai/gpt-transcribe",
    file,
    language: "fa",
    prompt: PERSIAN_STT_PROMPT,
  });
  return typeof result === "string" ? result : (result.text ?? "");
}

export async function transcribePersian(
  file: File,
  env: Record<string, string | undefined>,
): Promise<string> {
  const groqKey = resolveGroqKey(env);
  if (groqKey) {
    try {
      return cleanTranscript(await groqTranscribe(file, groqKey));
    } catch (error) {
      console.warn("Groq transcription failed, trying Lovable AI", error);
    }
  }
  if (!cleanApiKey(env["LOVABLE_API_KEY"]))
    throw new SttError("سرویس تبدیل صدا به متن تنظیم نشده.", 503);
  try {
    return cleanTranscript(await lovableTranscribe(file));
  } catch (error) {
    console.error("Transcription failed", error instanceof GatewayError ? error.toJSON() : error);
    if (error instanceof PaymentRequiredError)
      throw new SttError("اعتبار سرویس تبدیل صدا تمام شده.", 503);
    throw new SttError("تبدیل صدا به متن ممکن نشد؛ دوباره بگو.", 502);
  }
}
