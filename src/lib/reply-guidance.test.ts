import { describe, expect, it } from "vitest";
import { recentOpenings, stripLeadingGreeting } from "./reply-guidance";

describe("conversation continuity", () => {
  it("removes repeated greetings but keeps the actual answer", () => {
    expect(stripLeadingGreeting("سلام سلامتی! امروز چی شد؟")).toBe("امروز چی شد؟");
    expect(stripLeadingGreeting("سلامتی مادرت چطوره؟")).toBe("مادرت چطوره؟");
    expect(stripLeadingGreeting("سلام")).toBe("سلام");
  });
  it("tracks unique recent assistant openings, never user openings", () => {
    expect(recentOpenings([
      { role: "assistant", content: "راستش ببین، کنارتم" },
      { role: "user", content: "حرف خودم" },
      { role: "assistant", content: "راستش ببین، می‌فهمم" },
      { role: "assistant", content: "خب رفیق! بگو" },
    ])).toEqual(["خب رفیق", "راستش ببین"]);
  });
});