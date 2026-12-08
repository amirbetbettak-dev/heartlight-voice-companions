import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@lovable.dev/ai-gateway", () => ({
  GatewayError: class extends Error {},
  PaymentRequiredError: class extends Error {},
  transcribeAudio: vi.fn(),
}));

import { transcribeAudio } from "@lovable.dev/ai-gateway";
import { PERSIAN_STT_PROMPT, STT_PROMPT_MAX_CHARS, transcribePersian } from "./stt.server";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Groq transcription secret aliases", () => {
  it.each(["GROQ_API_KEY", "GROQ_APIKEY"])(
    "uses %s for Persian Whisper before the gateway",
    async (name) => {
      const request = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        expect(init?.headers).toEqual({ Authorization: "Bearer gsk_0123456789abcdef0123456789" });
        expect(init?.body).toBeInstanceOf(FormData);
        if (!(init?.body instanceof FormData)) throw new Error("Missing audio form");
        expect(init.body.get("model")).toBe("whisper-large-v3-turbo");
        expect(init.body.get("language")).toBe("fa");
        expect(init.body.get("temperature")).toBe("0");
        expect(init.body.get("prompt")).toBe(PERSIAN_STT_PROMPT);
        expect(PERSIAN_STT_PROMPT).toContain("دمت گرم");
        expect(PERSIAN_STT_PROMPT).toContain("اعصابم خورده");
        expect(PERSIAN_STT_PROMPT).toContain("بدون ترجمه");
        return Response.json({ text: "امروز خیلی خوشحالم" });
      });
      vi.stubGlobal("fetch", request);
      const file = new File(["audio"], "voice.webm", { type: "audio/webm" });
      expect(
        await transcribePersian(file, {
          [name]: "gsk_0123456789abcdef0123456789",
          LOVABLE_API_KEY: "test",
        }),
      ).toBe("امروز خیلی خوشحالم");
      expect(request).toHaveBeenCalledWith(
        "https://api.groq.com/openai/v1/audio/transcriptions",
        expect.any(Object),
      );
      expect(transcribeAudio).not.toHaveBeenCalled();
    },
  );

  it("uses the alternate alias when the standard name is blank", async () => {
    const request = vi.fn(async () => Response.json({ text: "حالم خوبه" }));
    vi.stubGlobal("fetch", request);
    expect(
      await transcribePersian(new File(["audio"], "voice.webm"), {
        GROQ_API_KEY: "  ",
        GROQ_APIKEY: "gsk_0123456789abcdef0123456789",
      }),
    ).toBe("حالم خوبه");
    expect(request).toHaveBeenCalledOnce();
  });
});

describe("Groq transcription resilience", () => {
  const key = { GROQ_API_KEY: "gsk_0123456789abcdef0123456789" };
  const audio = () => new File(["audio"], "voice.webm", { type: "audio/webm" });
  const form = (init?: RequestInit) => {
    if (!(init?.body instanceof FormData)) throw new Error("Missing audio form");
    return init.body;
  };

  it("keeps the Persian hint within Groq's 896-character prompt limit", () => {
    expect(STT_PROMPT_MAX_CHARS).toBe(896);
    expect([...PERSIAN_STT_PROMPT].length).toBeLessThanOrEqual(STT_PROMPT_MAX_CHARS);
  });

  it("retries without the hint when Groq rejects the request", async () => {
    const request = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      form(init).has("prompt")
        ? Response.json({ error: { code: "invalid_prompt" } }, { status: 400 })
        : Response.json({ text: "سلام داداش" }),
    );
    vi.stubGlobal("fetch", request);
    expect(await transcribePersian(audio(), key)).toBe("سلام داداش");
    expect(request).toHaveBeenCalledTimes(2);
    expect(transcribeAudio).not.toHaveBeenCalled();
  });

  it("uses the second Whisper model when the first is rate-limited", async () => {
    const request = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      form(init).get("model") === "whisper-large-v3-turbo"
        ? Response.json({ error: { message: "rate limit" } }, { status: 429 })
        : Response.json({ text: "خسته‌م" }),
    );
    vi.stubGlobal("fetch", request);
    expect(await transcribePersian(audio(), key)).toBe("خسته‌م");
    expect(form(request.mock.calls[1]?.[1]).get("model")).toBe("whisper-large-v3");
  });
});
