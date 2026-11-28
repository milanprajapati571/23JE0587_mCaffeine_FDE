import { describe, expect, it } from "vitest";
import { validatePurchaseOrder } from "@/lib/validation";

describe("Server-side PO validation rules", () => {
  it("flags all missing required header fields", () => {
    const res = validatePurchaseOrder({
      po_number: "",
      po_date: "",
      vendor_name: "",
      document_total_paise: null,
      line_items: [],
    });
    expect(res.valid).toBe(false);
    const fields = res.issues.map((i) => i.field);
    expect(fields).toContain("po_number");
    expect(fields).toContain("po_date");
    expect(fields).toContain("vendor_name");
    expect(fields).toContain("document_total");
  });

  it("emits explicit 'Line items not checked' warning when PO has no line items", () => {
    const res = validatePurchaseOrder({
      po_number: "PO-2026-010",
      po_date: "2026-11-20",
      vendor_name: "Demo Vendor",
      document_total_paise: 500000,
      line_items: [],
    });
    expect(res.valid).toBe(true);
    expect(res.line_items_checked).toBe(false);
    expect(res.totals_match).toBeNull();
    expect(res.warnings).toContain("Line items not checked");
  });

  it("flags line item math mismatch exceeding ₹1 tolerance", () => {
    const res = validatePurchaseOrder({
      po_number: "PO-2026-011",
      po_date: "2026-11-20",
      vendor_name: "Demo Vendor",
      document_total_paise: 500000,
      line_items: [
        {
          sku: "MC-001",
          description: "Body Wash",
          quantity: 50,
          unit_price_paise: 12000, // expected 600000 (₹6,000)
          line_total_paise: 500000, // off by ₹1,000
        },
      ],
    });
    expect(res.valid).toBe(false);
    expect(res.issues.some((i) => i.code === "LINE_MATH_MISMATCH")).toBe(true);
  });

  it("allows rounding difference within ±₹1 (100 paise)", () => {
    const res = validatePurchaseOrder({
      po_number: "PO-2026-012",
      po_date: "2026-11-20",
      vendor_name: "Demo Vendor",
      document_total_paise: 600050, // ₹6,000.50 (within ₹1 of ₹6,000.00)
      line_items: [
        {
          sku: "MC-001",
          description: "Body Wash",
          quantity: 50,
          unit_price_paise: 12000,
          line_total_paise: 600000,
        },
      ],
    });
    expect(res.valid).toBe(true);
    expect(res.totals_match).toBe(true);
  });

  it("flags non-positive quantity or unit price", () => {
    const res = validatePurchaseOrder({
      po_number: "PO-2026-013",
      po_date: "2026-11-20",
      vendor_name: "Demo Vendor",
      document_total_paise: 10000,
      line_items: [
        {
          sku: "MC-001",
          description: "Bad Row",
          quantity: 0,
          unit_price_paise: -500,
          line_total_paise: 10000,
        },
      ],
    });
    expect(res.valid).toBe(false);
    expect(res.issues.some((i) => i.field === "line_items.0.quantity")).toBe(true);
    expect(res.issues.some((i) => i.field === "line_items.0.unit_price")).toBe(true);
  });
});
