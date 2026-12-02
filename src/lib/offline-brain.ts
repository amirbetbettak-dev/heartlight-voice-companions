import type { PersonaId } from "@/lib/personas";

const VOCAB_KEY = "hamdam_user_vocab_v1";
const CACHE_KEY = "hamdam_offline_cache_v1";

type CachedEntry = { q: string; a: string; personaId: PersonaId; at: number };

const SLANG_POOL = [
  "مشتی", "داداش", "رفیق", "عشقی", "خفن", "باحال", "بامرام", "حاجی",
  "دمت گرم", "چاکرم", "مخلصم", "قربونت", "فدات", "عزیزم", "جونم",
  "ایول", "باریکلا", "خوشگل", "جیگر", "سلطان", "ستون", "عالیه", "توپ",
];

function normalize(text: string) {
  return text
    .replace(/[\u064b-\u065f\u0670]/g, "")
    .replace(/[ي]/g, "ی")
    .replace(/[ك]/g, "ک")
    .replace(/\u200c/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)]!;
}

/** Instant verbal bridge spoken right after the user finishes talking while the server thinks. */
export function pickVerbalBridge(personaId: PersonaId, userText: string): string {
  const n = normalize(userText);
  const sad = /(غمگین|ناراحت|دلم گرفته|خسته|تنها|گریه|دعوا|اعصاب)/.test(n);
  if (sad) {
    const byPersona: Record<PersonaId, string[]> = {
      nazanin: ["ای جان…", "آخی، می‌فهمم…", "بگو عزیزم…"],
      taraneh: ["ای وای، بیا ببینم…", "آره واقعاً…", "خب بگو…"],
      arash: ["آره واقعاً، می‌فهمم…", "خب ببین رفیق…", "ای بابا…"],
      kian: ["ببین، گوشم باهاته…", "آره حق داری…", "خب بگو ببینم…"],
    };
    return pick(byPersona[personaId]);
  }
  const byPersona: Record<PersonaId, string[]> = {
    nazanin: ["ای جان…", "خب ببین…", "آره واقعاً…", "بذار بگم…"],
    taraneh: ["اوه، باحاله…", "خب ببین…", "وای، بذار بگم…", "آره دقیقاً…"],
    arash: ["دمت گرم، ببین…", "خب ببین…", "آره واقعاً…", "بذار بگم رفیق…"],
    kian: ["خب ببین…", "جالبه، بذار بگم…", "آره دقیقاً…", "ببین…"],
  };
  return pick(byPersona[personaId]);
}

/** Learn distinctive colloquial words the user uses and store them locally. */
export function learnUserVocab(text: string): string[] {
  if (typeof window === "undefined") return [];
  const n = normalize(text);
  const current = getUserVocab();
  let changed = false;
  for (const word of SLANG_POOL) {
    if (n.includes(normalize(word)) && !current.includes(word)) {
      current.unshift(word);
      changed = true;
    }
  }
  const trimmed = current.slice(0, 12);
  if (changed) {
    try {
      localStorage.setItem(VOCAB_KEY, JSON.stringify(trimmed));
    } catch {
      // Storage full or blocked.
    }
  }
  return trimmed;
}

export function getUserVocab(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(VOCAB_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string").slice(0, 12) : [];
  } catch {
    return [];
  }
}

/** Sync a fresh Q&A pair from the online brain into the local offline cache. */
export function syncOfflineMemory(personaId: PersonaId, userText: string, assistantText: string) {
  if (typeof window === "undefined") return;
  const q = normalize(userText);
  const a = assistantText.trim();
  if (q.length < 3 || a.length < 4) return;
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    const list: CachedEntry[] = raw ? (JSON.parse(raw) as CachedEntry[]) : [];
    const filtered = list.filter((item) => !(item.personaId === personaId && item.q === q));
    filtered.unshift({ q, a, personaId, at: Date.now() });
    localStorage.setItem(CACHE_KEY, JSON.stringify(filtered.slice(0, 60)));
  } catch {
    // Ignore storage errors.
  }
}

function lookupCachedReply(personaId: PersonaId, norm: string): string | null {
  if (typeof window === "undefined" || norm.length < 3) return null;
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const list = JSON.parse(raw) as CachedEntry[];
    const exact = list.find((item) => item.personaId === personaId && item.q === norm);
    if (exact) return exact.a;
  } catch {
    // Ignore.
  }
  return null;
}

function persianTime(): string {
  const now = new Date();
  const h = now.getHours();
  const m = now.getMinutes().toString().padStart(2, "0");
  return `الان ساعت ${h}:${m} هستش.`;
}

function persianDate(): string {
  try {
    const fmt = new Intl.DateTimeFormat("fa-IR", { weekday: "long", day: "numeric", month: "long" });
    return `امروز ${fmt.format(new Date())} هست.`;
  } catch {
    return "الان تاریخ دقیق رو دم دست ندارم، ولی در خدمتم!";
  }
}

const KNOWLEDGE_ENTRIES: ReadonlyArray<{ pattern: RegExp; answer: () => string }> = [
  { pattern: /^(سلام|درود|های|علیک|سلام علیکم|صبح بخیر|عصر بخیر|شب بخیر)(\s+\S+)?$/, answer: () => pick(["سلام عزیز! چطوری؟ چه خبرا؟", "سلام! خیلی خوش اومدی، حالت چطوره؟", "سلام رفیق! امروز در چه حالی؟"]) },
  { pattern: /^(چطوری|حالت چطوره|خوبی|چه خبر|چه خبرا|اوضاع چطوره)$/, answer: () => pick(["من که توپم! تو چطوری؟ امروزت چطور گذشت؟", "عالی‌ام، دمت گرم که پرسیدی! خودت در چه حالی؟", "سرحالم و آماده‌ی حرف زدن با تو! چه خبرا؟"]) },
  { pattern: /(ساعت چنده|الان چه ساعتیه|ساعت چند شده)/, answer: persianTime },
  { pattern: /(امروز چندمه|تاریخ امروز|امروز چه روزیه)/, answer: persianDate },
  { pattern: /(پایتخت ایران|پایتخت کشور ایران)/, answer: () => "پایتخت ایران تهرانه دیگه!" },
  { pattern: /(اسمت چیه|تو کی هستی|معرفی کن)/, answer: () => "من همدم توام؛ هر وقت دلت خواست حرف بزنی، درد و دل کنی یا شوخی کنیم، همین‌جام." },
  { pattern: /^(مرسی|ممنون|ممنونم|دمت گرم|تشکر|فدات|قربونت)$/, answer: () => pick(["قربونت برم، کاری نکردم که!", "فدات بشم، همیشه هستم کنارت.", "عشقی، هر وقت خواستی بگو!"]) },
  { pattern: /^(خداحافظ|بای|فعلا|شب بخیر)$/, answer: () => pick(["فعلاً خداحافظ، مراقب خودت باش!", "شب و روزت پر از آرامش، هر وقت دلت تنگ شد بیا پیشم."]) },
];

/**
 * Fast offline brain (<50ms): answers greetings, time/date, compact Persian knowledge,
 * and previously synced replies without waiting for the internet.
 */
export function matchOfflineInstant(personaId: PersonaId, userText: string): string | null {
  const n = normalize(userText);
  if (!n) return null;
  for (const entry of KNOWLEDGE_ENTRIES) {
    if (entry.pattern.test(n)) {
      const vocab = getUserVocab();
      const base = entry.answer();
      if (vocab.length > 0 && Math.random() < 0.35) {
        return `${base} راستی ${vocab[0]}، بگو چه خبره؟`;
      }
      return base;
    }
  }
  return lookupCachedReply(personaId, n);
}

/**
 * Offline parachute: when the server is slow or unreachable, seamlessly complete the
 * conversation in warm Tehrani tone with zero error shown to the user.
 */
export function offlineParachuteReply(personaId: PersonaId, userText: string): string {
  const instant = matchOfflineInstant(personaId, userText);
  if (instant) return instant;
  const vocab = getUserVocab();
  const tag = vocab[0] ? ` ${vocab[0]}` : "";
  const n = normalize(userText);
  if (/(غمگین|ناراحت|دلم گرفته|خسته|تنها|دعوا|اعصاب|استرس)/.test(n)) {
    return `می‌فهمم چی می‌گی${tag}، واقعاً حق داری این حس رو داشته باشی. نفس عمیق بکش، من اینجام و گوش می‌دم؛ بیشتر برام تعریف کن چی شد؟`;
  }
  if (/[؟?]$/.test(userText.trim())) {
    return `سؤال خیلی خوبی پرسیدی${tag}! بذار یه کم بیشتر درباره‌ش بگو تا دقیق‌تر با هم بازش کنیم.`;
  }
  const byPersona: Record<PersonaId, string[]> = {
    nazanin: [`آره واقعاً${tag}، خیلی حس خوبی دادی با این حرفت. ادامه‌ش رو بگو برام!`],
    taraneh: [`اوه چه باحال${tag}! بگو ببینم بعدش چی شد؟`],
    arash: [`دمت گرم${tag}، حرفات همیشه شنیدنیه. بیشتر بگو ببینم اوضاع از چه قراره؟`],
    kian: [`جالبه${tag}، کاملاً حواسم بهته. بگو بقیش چطور پیش رفت؟`],
  };
  return pick(byPersona[personaId]);
}