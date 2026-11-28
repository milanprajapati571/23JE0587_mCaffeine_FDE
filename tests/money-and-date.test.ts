import { describe, expect, it } from "vitest";
import {
  calculateLineTotalPaise,
  formatPaiseToINR,
  parseCurrencyToPaise,
  parsePositiveQuantity,
} from "@/lib/money";
import { formatISOToDisplay, parseDateToISO } from "@/lib/date";

describe("Money parsing & integer paise math", () => {
  it("parses Indian Rupee formats to identical integer paise", () => {
    expect(parseCurrencyToPaise("₹1,24,500.00")).toBe(12450000);
    expect(parseCurrencyToPaise("Rs. 124500")).toBe(12450000);
    expect(parseCurrencyToPaise("INR 1,24,500")).toBe(12450000);
    expect(parseCurrencyToPaise("124,500")).toBe(12450000);
    expect(parseCurrencyToPaise(124500)).toBe(12450000);
    expect(parseCurrencyToPaise("₹245.50")).toBe(24550);
  });

  it("rejects negative or invalid monetary values", () => {
    expect(parseCurrencyToPaise("-100")).toBeNull();
    expect(parseCurrencyToPaise("abc")).toBeNull();
    expect(parseCurrencyToPaise("")).toBeNull();
  });

  it("parses positive quantities including comma-separated integers", () => {
    expect(parsePositiveQuantity("500")).toBe(500);
    expect(parsePositiveQuantity("1,200")).toBe(1200);
    expect(parsePositiveQuantity("0")).toBeNull();
    expect(parsePositiveQuantity("-10")).toBeNull();
  });

  it("avoids floating point errors during line multiplication", () => {
    // 400 * 245.50 = 98,200.00 -> 9820000 paise
    expect(calculateLineTotalPaise(400, 24550)).toBe(9820000);
    // 1200 * 28.50 = 34,200.00 -> 3420000 paise
    expect(calculateLineTotalPaise(1200, 2850)).toBe(3420000);
  });

  it("formats paise in Indian currency grouping", () => {
    expect(formatPaiseToINR(25420000)).toBe("₹2,54,200.00");
    expect(formatPaiseToINR(12450000)).toBe("₹1,24,500.00");
  });
});

describe("Date parsing (DMY assumption) & formatting", () => {
  it("parses all required PO date formats to ISO YYYY-MM-DD", () => {
    expect(parseDateToISO("15-11-2026")).toBe("2026-11-15");
    expect(parseDateToISO("15/11/2026")).toBe("2026-11-15");
    expect(parseDateToISO("20.11.2026")).toBe("2026-11-20");
    expect(parseDateToISO("15 Nov 2026")).toBe("2026-11-15");
    expect(parseDateToISO("22/11/2026")).toBe("2026-11-22");
    expect(parseDateToISO("2026-11-15")).toBe("2026-11-15");
  });

  it("rejects impossible calendar dates", () => {
    expect(parseDateToISO("31-02-2026")).toBeNull();
    expect(parseDateToISO("not a date")).toBeNull();
  });

  it("displays ISO dates as DD-MM-YYYY", () => {
    expect(formatISOToDisplay("2026-11-15")).toBe("15-11-2026");
  });
});
