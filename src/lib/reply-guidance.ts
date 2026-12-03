// Rules that keep replies fresh mid-conversation: no repeated greetings, no repeated openings.

export type HistoryTurn = { role: "user" | "assistant"; content: string };

const GREETING =
  /^\s*(?:سلام|درود|علیک|سلامتی)(?=[\s!،,.؟?…]|$)(?:[\s!،,.…]*(?:سلام|سلامتی|علیک|عزیزم|عزیز دلم|جانم|رفیق|قشنگم|خوشگلم)(?=[\s!،,.؟?…]|$))*[\s!،,.…]*/;

/** Drop a leading hello ("سلام سلامتی!") from a reply; keeps the text when the greeting is all there is. */
export function stripLeadingGreeting(text: string): string {
  const match = text.match(GREETING);
  if (!match) return text;
  const rest = text.slice(match[0].length);
  return rest.trim() ? rest : text;
}

/** The first two words of the companion's recent replies, so the next one starts differently. */
export function recentOpenings(history: HistoryTurn[], count = 5): string[] {
  const openings: string[] = [];
  for (let index = history.length - 1; index >= 0 && openings.length < count; index -= 1) {
    const turn = history[index]!;
    if (turn.role !== "assistant") continue;
    const words = turn.content.replace(/[!،,.؟?…]/g, " ").trim().split(/\s+/).slice(0, 2).join(" ");
    if (words && !openings.includes(words)) openings.push(words);
  }
  return openings;
}

/** Extra per-turn instructions built from the conversation so far. */
export function conversationGuidance(history: HistoryTurn[]): string {
  const parts = [
    "قبل از جواب، توی ذهنت (بدون نوشتن) فکر کن: کاربر دقیقاً چی گفت، پشت حرفش چه حسی هست، از قبل چی ازش می‌دونی و بهترین جواب یه دوست واقعی چیه. بعد یه جواب پخته، دقیق و مرتبط با همین حرف بده؛ نه سرسری، نه کلی، نه سرد.",
  ];
  if (history.length > 0) {
    parts.push(
      "این گفت‌وگو از قبل در جریان است: سلام، درود، علیک، «سلامتی» و احوال‌پرسی را تکرار نکن. اگر پرسید «چه خبر؟» یا «خوبی؟» مستقیم و خودمونی جواب بده (مثلاً از حال خودت یا ادامه‌ی همون موضوع)، نه با «سلام سلامتی».",
    );
    const openings = recentOpenings(history);
    if (openings.length > 0) {
      parts.push(
        `جواب‌های اخیرت با این‌ها شروع شده‌اند؛ این بار با هیچ‌کدامشان شروع نکن و ساختار جمله‌ات را هم عوض کن: ${openings.map((o) => `«${o}»`).join("، ")}`,
      );
    }
  }
  return parts.join("\n");
}
