import { describe, expect, it } from "vitest";

import { cleanTranscript } from "./stt-text";

describe("Persian transcript cleanup", () => {
  it("normalizes Arabic keyboard variants without changing colloquial wording", () => {
    expect(cleanTranscript("  چطوري   رفيق؟  مي‌خوام برم خونه  ")).toBe(
      "چطوری رفیق؟ می‌خوام برم خونه",
    );
  });

  it("drops known noise/silence hallucinations", () => {
    expect(cleanTranscript("زیرنویس تهیه‌شده توسط تیم ترجمه")).toBe("");
    expect(cleanTranscript("…")).toBe("");
  });
});
