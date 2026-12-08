// Chooses which AI services answer text chat and maintain memory, in fallback order.
// Custom keys (OpenRouter, Groq, Gemini, OpenAI) set as secrets come before Lovable AI,
// so the app keeps working without Lovable AI credits. Live voice calls always use Lovable AI.
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";

export const GATEWAY_URL = "https://ai.gateway.lovable.dev/v1";
export const CHAT_MODEL = "openai/gpt-6-astra";

export type ProviderKind = "lovable" | "openrouter" | "groq" | "gemini" | "openai";

export type ChatProviderConfig = {
  kind: ProviderKind;
  baseURL: string;
  key: string;
  model: string;
  /** OpenRouter only: models tried in order inside one request when the first is busy (max 3). */
  fallbackModels?: string[];
};

type Env = Record<string, string | undefined>;

const GROQ_ENV_KEYS = ["GROQ_API_KEY", "GROQ_APIKEY"];

/**
 * Groq's free tier allows only 8,000 tokens per minute per model, so a busy main model falls
 * through to these, each with its own separate per-minute budget.
 */
export const GROQ_BACKUP_MODELS = ["qwen/qwen3.8-27b", "openai/gpt-oss-20b"];

const CUSTOM_PROVIDERS: Array<{
  kind: Exclude<ProviderKind, "lovable">;
  envKeys: string[];
  baseURL: string;
  model: string;
}> = [
  { kind: "groq", envKeys: GROQ_ENV_KEYS, baseURL: "https://api.groq.com/openai/v1", model: "openai/gpt-oss-120b" },
  {
    kind: "openrouter",
    envKeys: ["OPENROUTER_API_KEY", "OPENROUTER_", "OPENROUTER_KEY", "OPENROUTER"],
    baseURL: "https://openrouter.ai/api/v1",
    model: "google/gemma-4-31b-it:free",
  },
  {
    kind: "gemini",
    envKeys: ["GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY"],
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.5-flash",
  },
  { kind: "openai", envKeys: ["OPENAI_API_KEY"], baseURL: "https://api.openai.com/v1", model: "gpt-5-mini" },
];

/** Raised when no usable AI key exists; `message` is shown to the user as-is. */
export class AiConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiConfigError";
  }
}

const KNOWN_KEY_PATTERN = /(?:sk-or-v1-|sk-or-|gsk_|sk-proj-|sk-)[A-Za-z0-9_-]{16,}/;

/**
 * Pull the usable key out of a saved secret. Pasted secrets sometimes carry extra words, quotes or
 * line breaks around the key; HTTP headers only accept plain ASCII, so anything else breaks every request.
 */
export function cleanApiKey(raw: string | undefined): string | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  const known = value.match(KNOWN_KEY_PATTERN);
  if (known) return known[0];
  if (/^[\x21-\x7e]+$/.test(value)) return value;
  const token = value.match(/[\x21-\x7e]{16,}/);
  return token ? token[0].replace(/^["'`]+|["'`]+$/g, "") : undefined;
}

/** Pick the AI service from environment secrets. First usable custom key wins; otherwise Lovable AI. */
export function resolveChatProvider(env: Env): ChatProviderConfig {
  const provider = resolveProviderChain(env)[0];
  if (!provider) throw new AiConfigError("کلید هوش مصنوعی پیدا نشد.");
  return provider;
}

/** Share Groq secret aliases and key cleaning between chat and transcription. */
export function resolveGroqKey(env: Env): string | undefined {
  return firstKey(env, GROQ_ENV_KEYS).key;
}

function firstKey(env: Env, names: string[]): { key?: string; unusable: boolean } {
  let unusable = false;
  for (const name of names) {
    if (!env[name]?.trim()) continue;
    const key = cleanApiKey(env[name]);
    if (key) return { key, unusable };
    unusable = true;
  }
  return { unusable };
}

/**
 * The ordered list of AI engines for text chat: Groq first when configured, then the main free
 * OpenRouter model and its Persian-capable backups, then Gemini and OpenAI when configured, and
 * Lovable AI last. /api/chat moves to the next engine when one is silent or fails.
 */
export function resolveProviderChain(env: Env): ChatProviderConfig[] {
  const modelOverride = env["AI_MODEL"]?.trim();
  const chain: ChatProviderConfig[] = [];
  let unusableKey = false;
  for (const provider of CUSTOM_PROVIDERS) {
    const found = firstKey(env, provider.envKeys);
    unusableKey ||= found.unusable;
    if (!found.key) continue;
    const base = { kind: provider.kind, baseURL: provider.baseURL, key: found.key };
    if (provider.kind === "openrouter") {
      const primary = (chain.length === 0 && modelOverride) || provider.model;
      chain.push({ ...base, model: primary, fallbackModels: openRouterModels(primary, OPENROUTER_FALLBACK_MODELS) });
      for (const backup of OPENROUTER_BACKUP_ENGINES) {
        if (backup[0] === primary) continue;
        const backupModel = backup[0];
        if (!backupModel) continue;
        chain.push({ ...base, model: backupModel, fallbackModels: openRouterModels(backupModel, backup.slice(1)) });
      }
    } else {
      const primary = (chain.length === 0 && modelOverride) || provider.model;
      chain.push({ ...base, model: primary });
      if (provider.kind === "groq") {
        for (const backup of GROQ_BACKUP_MODELS) if (backup !== primary) chain.push({ ...base, model: backup });
      }
    }
  }
  const lovableKey = cleanApiKey(env["LOVABLE_API_KEY"]);
  if (lovableKey) chain.push({ kind: "lovable", baseURL: GATEWAY_URL, key: lovableKey, model: CHAT_MODEL });
  if (chain.length === 0) {
    throw new AiConfigError(
      unusableKey
        ? "کلید هوش مصنوعی ذخیره‌شده قابل استفاده نیست. لطفاً کلید را دوباره و بدون متن اضافه ثبت کنید."
        : "کلید هوش مصنوعی پیدا نشد. لطفاً کلید OpenRouter را در تنظیمات ثبت کنید.",
    );
  }
  return chain;
}

function openRouterModels(primary: string, others: string[]) {
  return [...new Set([primary, ...others])].slice(0, 3);
}

/** Turn any AI failure into a short Persian message the user can act on. */
export function describeAiError(error: unknown, kind?: ProviderKind): string {
  if (error instanceof AiConfigError) return error.message;
  const err = error as { name?: string; message?: string; statusCode?: number; responseBody?: string; cause?: unknown };
  const name = err?.name ?? "";
  const message = err?.message ?? "";
  const service =
    kind === "openrouter"
      ? "OpenRouter"
      : kind === "groq"
        ? "Groq"
        : kind === "gemini"
          ? "Gemini"
          : kind === "openai"
            ? "OpenAI"
            : "هوش مصنوعی";
  if (/timeout/i.test(name) || /timed? ?out/i.test(message)) {
    return "پاسخ خیلی طول کشید و متوقف شد. دوباره امتحان کنید.";
  }
  if (/ByteString/i.test(message)) return "کلید هوش مصنوعی نامعتبر است. لطفاً کلید را دوباره ثبت کنید.";
  const status = err?.statusCode;
  if (status === 401 || status === 403) return `کلید ${service} نامعتبر است یا دسترسی ندارد.`;
  if (status === 402) {
    return kind && kind !== "lovable"
      ? `موجودی حساب ${service} کافی نیست.`
      : "اعتبار هوش مصنوعی Lovable تمام شده است. یک کلید اختصاصی ثبت کنید یا اعتبار را شارژ کنید.";
  }
  if (status === 429) return `${service} الان شلوغ است؛ چند لحظه بعد دوباره امتحان کنید.`;
  if (status === 404 || status === 400) {
    return `${service} این مدل را نپذیرفت. مدل انتخابی (AI_MODEL) را بررسی کنید.`;
  }
  if (typeof status === "number" && status >= 500) return `سرویس ${service} موقتاً در دسترس نیست. کمی بعد امتحان کنید.`;
  // Retry wrappers hide the real failure (status code) in `lastError`.
  const last = (error as { lastError?: unknown })?.lastError;
  if (last && last !== error) return describeAiError(last, kind);
  if (err?.cause && err.cause !== error) return describeAiError(err.cause, kind);
  return "پاسخ کامل نشد. دوباره امتحان کنید.";
}

/**
 * Free OpenRouter models with natural Persian, tried in order when the chosen model is busy or
 * rate-limited. The random `openrouter/free` router is avoided: some of its picks write broken Persian.
 * OpenRouter accepts at most 3 models per request.
 */
export const OPENROUTER_FALLBACK_MODELS = ["google/gemma-4-26b-a4b-it:free", "particle-ai/particle-1:free"];

/** Extra OpenRouter engines tried after the main one; the first id is the engine's model, the rest its in-request fallbacks. */
export const OPENROUTER_BACKUP_ENGINES: string[][] = [
  ["particle-ai/particle-1:free", "baidu/ernie-5.5-flash-preview:free", "google/gemma-4-26b-a4b-it:free"],
];

/**
 * Add OpenRouter's `models` fallback list to each request, so a rate-limited free model
 * (a common 429 on shared free pools) falls through to another free model instead of failing.
 */
export function withOpenRouterFallback(
  baseFetch: typeof fetch = fetch,
  fallbacks: string[] = OPENROUTER_FALLBACK_MODELS,
): typeof fetch {
  return (input, init) => {
    if (typeof init?.body === "string") {
      try {
        const body = JSON.parse(init.body) as { model?: string; models?: string[] };
        if (body.model && !body.models) {
          body.models = [...new Set([body.model, ...fallbacks])].slice(0, 3);
          init = { ...init, body: JSON.stringify(body) };
        }
      } catch {
        // Not JSON: send unchanged.
      }
    }
    return baseFetch(input, init);
  };
}

export const lovableReasoningOptions = {
  openai: {
    store: false,
    forceReasoning: true,
    reasoningEffort: "low",
    reasoningSummary: "auto",
    include: ["reasoning.encrypted_content"],
  },
} as const;

/** Build the language model (and provider options) for the chosen AI service. */
export function chatModel(config: ChatProviderConfig, fetchImpl?: typeof fetch) {
  if (config.kind === "lovable") {
    const provider = createOpenAI({
      baseURL: config.baseURL,
      apiKey: config.key,
      headers: { "Lovable-API-Key": config.key, "X-Lovable-AIG-SDK": "vercel-ai-sdk" },
      ...(fetchImpl ? { fetch: fetchImpl } : {}),
    });
    return {
      model: provider.responses(config.model) as LanguageModel,
      providerOptions: lovableReasoningOptions,
    };
  }
  const provider = createOpenAI({
    baseURL: config.baseURL,
    apiKey: config.key,
    headers:
      config.kind === "openrouter"
        ? { "HTTP-Referer": "https://heartlight-voice-companions.lovable.app", "X-Title": "Hamdam" }
        : {},
    ...(config.kind === "openrouter" ? { fetch: withOpenRouterFallback(fetch, config.fallbackModels ?? OPENROUTER_FALLBACK_MODELS) } : {}),
  });
  // gpt-oss on Groq thinks first; keep that short so the reply starts quickly.
  const providerOptions =
    config.kind === "groq" && config.model.startsWith("openai/gpt-oss") ? { openai: { reasoningEffort: "low" } } : {};
  return { model: provider.chat(config.model) as LanguageModel, providerOptions };
}
