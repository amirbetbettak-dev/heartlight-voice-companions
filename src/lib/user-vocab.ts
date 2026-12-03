// Remembers the user's own slang on this device so replies can echo their way of talking.
const VOCAB_KEY = "hamdam_user_vocab_v1";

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

