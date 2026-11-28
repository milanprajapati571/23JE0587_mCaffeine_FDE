/**
 * Date parsing & formatting utilities.
 * Storage format: ISO YYYY-MM-DD.
 * Display format: DD-MM-YYYY.
 * Assumes day-month-year for ambiguous numeric dates per PEP Brands India convention.
 */

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1990 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

function toISO(year: number, month: number, day: number): string | null {
  if (!isValidCalendarDate(year, month, day)) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Parses:
 *  - ISO: "2026-11-15"
 *  - DMY numeric: "15-11-2026", "15/11/2026", "20.11.2026"
 *  - DMY named month: "15 Nov 2026", "15-Nov-2026", "15 November 2026"
 * Returns ISO "YYYY-MM-DD" or null if invalid.
 */
export function parseDateToISO(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;

  // 1. ISO YYYY-MM-DD
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (isoMatch) {
    return toISO(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }

  // 2. DD-MM-YYYY | DD/MM/YYYY | DD.MM.YYYY
  const dmyMatch = /^(\d{1,2})[\-/.](\d{1,2})[\-/.](\d{4})$/.exec(s);
  if (dmyMatch) {
    return toISO(Number(dmyMatch[3]), Number(dmyMatch[2]), Number(dmyMatch[1]));
  }

  // 3. DD Mon YYYY | DD-Mon-YYYY | DD Month YYYY
  const namedMatch = /^(\d{1,2})[\s\-/.]+([A-Za-z]+)[\s\-/.,]+(\d{4})$/.exec(s);
  if (namedMatch) {
    const monthNum = MONTHS[namedMatch[2].toLowerCase()];
    if (!monthNum) return null;
    return toISO(Number(namedMatch[3]), monthNum, Number(namedMatch[1]));
  }

  return null;
}

/**
 * Formats ISO "YYYY-MM-DD" as "DD-MM-YYYY" for display.
 */
export function formatISOToDisplay(iso: string | null | undefined): string {
  if (!iso) return "—";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!match) return iso;
  return `${match[3]}-${match[2]}-${match[1]}`;
}

/**
 * Formats ISO timestamp for audit logs in IST (Asia/Kolkata).
 */
export function formatTimestampIST(isoTimestamp: string): string {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
      timeZone: "Asia/Kolkata",
    }).format(new Date(isoTimestamp));
  } catch {
    return isoTimestamp;
  }
}
