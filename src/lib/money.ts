/**
 * Exact monetary helpers using integer paise (1 INR = 100 paise).
 * Never uses floating-point values for storage or totals.
 */

const CURRENCY_PREFIX_RE = /^(?:₹|rs\.?|inr|rupees?)\s*/i;
const VALID_NUMBER_RE = /^\d+(?:\.\d{1,2})?$/;

/**
 * Parses currency strings such as:
 *   "₹1,24,500.00", "Rs. 124500", "INR 1,24,500", "124,500", 124500, "245.50"
 * into integer paise (e.g. 12450000).
 * Returns null if blank, negative, NaN, or malformed.
 */
export function parseCurrencyToPaise(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;

  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0) return null;
    // Convert via fixed 2 decimal string to avoid binary float artifacts like 19.99 * 100 = 1998.9999...
    const fixed = raw.toFixed(2);
    const [whole, frac = "00"] = fixed.split(".");
    return Number(whole) * 100 + Number(frac);
  }

  let cleaned = raw.trim();
  if (!cleaned) return null;

  // Strip currency prefixes and trailing "/-"
  cleaned = cleaned.replace(CURRENCY_PREFIX_RE, "");
  cleaned = cleaned.replace(/\/-$/, "").trim();

  // Reject explicit negatives or currency words left over
  if (cleaned.startsWith("-")) return null;

  // Remove Indian or Western grouping commas and internal spaces
  const noCommas = cleaned.replace(/,/g, "").replace(/\s+/g, "");
  if (!VALID_NUMBER_RE.test(noCommas)) return null;

  const [wholePart, decimalPart = ""] = noCommas.split(".");
  const paddedDecimal = (decimalPart + "00").slice(0, 2);
  const paise = Number(wholePart) * 100 + Number(paddedDecimal);

  if (!Number.isSafeInteger(paise) || paise < 0) return null;
  return paise;
}

/**
 * Parses quantity strings like "500", "1,200", "12.5" into a finite number.
 * Returns null if invalid or <= 0.
 */
export function parsePositiveQuantity(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;

  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    return Number(raw.toFixed(3));
  }

  const cleaned = raw.trim().replace(/,/g, "");
  if (!cleaned || !/^\d+(?:\.\d{1,3})?$/.test(cleaned)) return null;

  const value = Number(cleaned);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Number(value.toFixed(3));
}

/**
 * Computes expected line total in integer paise: round(quantity * unit_price_paise).
 */
export function calculateLineTotalPaise(quantity: number, unitPricePaise: number): number {
  return Math.round(quantity * unitPricePaise);
}

/**
 * Converts integer paise to exact rupee decimal string without commas (for form inputs), e.g., "124500.00".
 */
export function paiseToInputString(paise: number | null | undefined): string {
  if (paise === null || paise === undefined || !Number.isFinite(paise)) return "";
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(Math.round(paise));
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  return `${sign}${whole}.${frac}`;
}

/**
 * Converts integer paise to a numeric rupee value rounded to 2 decimals for JSON output.
 */
export function paiseToRupees(paise: number | null | undefined): number | null {
  if (paise === null || paise === undefined || !Number.isFinite(paise)) return null;
  return Number((paise / 100).toFixed(2));
}

/**
 * Formats integer paise in Indian currency notation: e.g., 25420000 -> "₹2,54,200.00".
 */
export function formatPaiseToINR(paise: number | null | undefined): string {
  if (paise === null || paise === undefined || !Number.isFinite(paise)) return "—";
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(Math.round(paise));
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  const formattedWhole = whole.toLocaleString("en-IN");
  return `${sign}₹${formattedWhole}.${frac}`;
}
