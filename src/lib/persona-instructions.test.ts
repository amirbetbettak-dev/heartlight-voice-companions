import { describe, expect, it } from "vitest";

import { textInstructions } from "./companion.server";
import { getPersona } from "./personas";

describe("persona speaking identity", () => {
  it.each([
    ["nazanin", "صمیمی، شوخ، پرانرژی، دلسوز و زنده"],
    ["taraneh", "آرامش‌بخش، عمیق، متفکر و سنگین‌رنگین"],
    ["arash", "رفیق بامرام، شوخ‌طبع، کاریزماتیک و امروزی"],
    ["kian", "محکم، منطقی، تکیه‌گاه، بااعتمادبه‌نفس و هوشمند"],
  ] as const)("keeps %s's requested identity in both text and voice", (id, identity) => {
    const instructions = textInstructions(getPersona(id), "", "voice");
    expect(instructions).toContain(identity);
    expect(instructions).toContain("تکرار سلام و احوال‌پرسی ممنوع");
    expect(instructions).toContain("هویت کلامی");
    expect(instructions).toContain("لحن بقیهٔ شخصیت‌ها را تقلید نکن");
  });
});
