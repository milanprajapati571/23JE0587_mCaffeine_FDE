import type { ReadabilityResult } from "@/types/po";

const PO_KEYWORDS = [
  "purchase",
  "order",
  "vendor",
  "supplier",
  "total",
  "amount",
  "qty",
  "quantity",
  "price",
  "rate",
  "sku",
  "description",
  "date",
  "item",
  "inr",
  "gstin",
  "delivery",
];

/**
 * Determines whether extracted PDF text is usable digital text vs. a scanned
 * image PDF (empty text layer) or a corrupted/garbled font-encoding text layer
 * (such as sample_4_garbled.pdf).
 *
 * Uses four independent signals rather than text length alone:
 *  1. Non-whitespace character count (>= 40)
 *  2. Clean printable character ratio (standard ASCII + ₹ symbol >= 0.85)
 *  3. Alphanumeric character ratio (>= 0.45) and Latin-1 symbol noise (<= 0.10)
 *  4. Presence of recognizable PO vocabulary (>= 2 keyword hits)
 */
export function assessTextReadability(rawText: string): ReadabilityResult {
  const normalized = (rawText || "").replace(/\0/g, "").trim();
  const nonWsChars = normalized.replace(/\s+/g, "");
  const charCount = nonWsChars.length;

  if (charCount < 40) {
    return {
      readable: false,
      reason: "no_text_layer",
      metrics: {
        charCount,
        cleanRatio: 0,
        alphaNumRatio: 0,
        symbolNoiseRatio: 0,
        poKeywordHits: 0,
      },
    };
  }

  let cleanCount = 0;
  let alphaNumCount = 0;
  let symbolNoiseCount = 0;

  for (const ch of nonWsChars) {
    const code = ch.charCodeAt(0);
    const isAsciiAlphaNum =
      (code >= 48 && code <= 57) || // 0-9
      (code >= 65 && code <= 90) || // A-Z
      (code >= 97 && code <= 122);  // a-z
    const isCleanPunct =
      code === 0x20b9 || // ₹ Indian Rupee sign
      (code >= 33 && code <= 126) || // Printable ASCII
      code === 0x2013 || // en-dash
      code === 0x2014 || // em-dash
      code === 0x2018 ||
      code === 0x2019 ||
      code === 0x201c ||
      code === 0x201d;

    // Extended Latin-1 punctuation/diacritics & replacement characters typical of broken CMap tables
    const isNoise =
      (code >= 0x00a1 && code <= 0x00bf) ||
      code === 0x00d7 || // ×
      code === 0x00f7 || // ÷
      code === 0xfffd || // replacement char
      code < 32;

    if (isAsciiAlphaNum) alphaNumCount++;
    if (isCleanPunct) cleanCount++;
    if (isNoise) symbolNoiseCount++;
  }

  const cleanRatio = Number((cleanCount / charCount).toFixed(3));
  const alphaNumRatio = Number((alphaNumCount / charCount).toFixed(3));
  const symbolNoiseRatio = Number((symbolNoiseCount / charCount).toFixed(3));

  const lower = normalized.toLowerCase();
  let poKeywordHits = 0;
  for (const kw of PO_KEYWORDS) {
    if (new RegExp(`\\b${kw}\\b`, "i").test(lower)) {
      poKeywordHits++;
    }
  }

  const readable =
    cleanRatio >= 0.85 &&
    alphaNumRatio >= 0.45 &&
    symbolNoiseRatio <= 0.1 &&
    poKeywordHits >= 2;

  return {
    readable,
    reason: readable ? "ok" : "garbled_text_layer",
    metrics: {
      charCount,
      cleanRatio,
      alphaNumRatio,
      symbolNoiseRatio,
      poKeywordHits,
    },
  };
}
