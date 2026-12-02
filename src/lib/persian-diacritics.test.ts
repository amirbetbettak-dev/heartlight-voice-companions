import { describe, expect, it } from "vitest";

import { addColloquialDiacritics } from "@/lib/persian-diacritics";
import { matchOfflineInstant, offlineParachuteReply, pickVerbalBridge } from "@/lib/offline-brain";

describe("addColloquialDiacritics", () => {
  it("adds accurate Tehrani vowel marks to tricky colloquial words", () => {
    expect(addColloquialDiacritics("مشتی دمت گرم چطوری قربونت")).toBe("مَشتی دَمِت گرم چِطوری قُربونت");
  });

  it("preserves surrounding punctuation and spacing", () => {
    expect(addColloquialDiacritics("سلام رفیق! چطوری؟")).toBe("سلام رَفیق! چِطوری؟");
  });
});

describe("offline-brain", () => {
  it("answers greetings and basic facts instantly", () => {
    expect(matchOfflineInstant("nazanin", "سلام")).toBeTruthy();
    expect(matchOfflineInstant("arash", "پایتخت ایران کجاست؟")).toContain("تهران");
  });

  it("returns a persona verbal bridge and offline parachute reply", () => {
    expect(pickVerbalBridge("taraneh", "یه خبر خوب دارم").length).toBeGreaterThan(2);
    expect(offlineParachuteReply("kian", "امروز خیلی خسته شدم").length).toBeGreaterThan(10);
  });
});