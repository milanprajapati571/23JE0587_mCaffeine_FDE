import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { assessTextReadability } from "@/lib/pdf/readability";
import { parsePOText } from "@/lib/pdf/parser";
import { extractPOFromPdf } from "@/lib/pdf/extractor";
import { validatePurchaseOrder } from "@/lib/validation";

const SAMPLE_1_TEXT = `
PEP BRANDS PVT. LTD.
4th Floor, Andheri East, Mumbai 400069  |  GSTIN 27AAKCP1234F1Z5
PURCHASE ORDER
PO Number : PO-2026-001    PO Date : 15-11-2026
Vendor    : ABC Industries    Delivery : Bhiwandi Warehouse
Plot 14, Industrial Area,    Payment  : 45 days
Bhosari, Pune 411026
SKU    Description    Qty    Unit Price    Amount
MC-001    Body Wash 200ml    500    ₹120.00    ₹60,000.00
MC-014    Coffee Face Scrub 100g    300    ₹95.00    ₹28,500.00
HY-203    Sunscreen SPF50 50ml    200    ₹180.00    ₹36,000.00
MC-027    Coffee Body Scrub with Arabica Extract    150    ₹210.00    ₹31,500.00
and Walnut Shell 250g
HY-118    Vitamin C Face Serum 30ml    400    ₹245.50    ₹98,200.00
PO TOTAL :    ₹2,54,200.00
Terms: Prices are inclusive of freight. Quote PO number on all invoices.
`;

const SAMPLE_2_MISMATCH_TEXT = `
PEP BRANDS PVT. LTD.
PURCHASE ORDER
P.O. # : PO-2026-003    PO Date : 20.11.2026
Vendor : XYZ Cosmetics LLP    Delivery : Bhiwandi Warehouse
SKU    Description    Qty    Unit Price    Amount
MC-001    Body Wash 200ml    500    INR 120.00    INR 60,000.00
MC-014    Coffee Face Scrub 100g    300    INR 95.00    INR 28,500.00
HY-203    Sunscreen SPF50 50ml    200    INR 180.00    INR 36,000.00
PO TOTAL :    INR 1,42,500.00
`;

const SAMPLE_3_RESENT_TEXT = `
PEP BRANDS PVT. LTD.
PURCHASE ORDER
PO Number : PO-2026-001    PO Date : 15 Nov 2026
Vendor : ABC Industries    Delivery : Bhiwandi Warehouse
SKU    Description    Qty    Unit Price    Amount
MC-001    Body Wash 200ml    500    ₹120.00    ₹60,000.00
MC-014    Coffee Face Scrub 100g    300    ₹95.00    ₹28,500.00
HY-203    Sunscreen SPF50 50ml    200    ₹180.00    ₹36,000.00
MC-027    Coffee Body Scrub with Arabica Extract    150    ₹210.00    ₹31,500.00
and Walnut Shell 250g
HY-118    Vitamin C Face Serum 30ml    400    ₹245.50    ₹98,200.00
PO TOTAL :    ₹2,54,200.00
SIGNED COPY
`;

// Exact garbled text layer from sample_4_garbled.pdf (384 chars of noise)
const SAMPLE_4_GARBLED_TEXT = `×¸÷ ¿«°×¦¶ U«¿¦®¸÷¿°§¯ ×C±¿§¨°¤¤¦ ¶÷¯°·¨¨¸ «¬¬Y¶
·A÷¤¶T¨© ¯±¶§® ´¸÷ ÷¶©®®«×¶T¦¦ ¯¶»«C »§¬§ ¸¦´©©K¿©¤´
¦§°§×¦X© ±»NA÷ ¶¤§¨ N¶W¸×¿§®
D»¤ ©¬±¸ ®¯·¬ M±©¦ ¯¨¯N¿±¸¦¦¯° ÷©¬ ¯©¨× ´V»¤×«
´¿«®¶¸ ¤÷¿±¬¨¶J±¤§ ±¯¤§ ¦±©¿Q ¸P§¸° ×¿× ¶T©Q»
×¤¤¦¶÷ §§O¶»±»¨ ¤E¤©°´»÷¿¬· ·«× ¿×© ´K¬¬EE
¯··©¤÷ ´¿±¬»¦ ¿P« «°D© O¨¸´ ´¦«´ ¶T¿±Z
¶¬±¯¨« ¶±´««±¨´T¯ V¬÷§» ¨÷¨¯ ¿¬¤¯ ±¿¿¨ §¦««×
¦»¿°° ¯°°®«
¶±¦±®»®¨XE H¨·¬´¨©¸÷`;

// Template B OCR output corresponding to sample_4_garbled.pdf
const SAMPLE_4_OCR_TEXT = `
PEP BRANDS
Procurement Department
PURCHASE ORDER
Purchase Order No.
PO-2026-005
Order Date
22/11/2026
SUPPLIER
Green Leaf Naturals
14 Industrial Estate, Phase II
Sr.    Item Code    Item Description    Qty    Rate (Rs.)    Amount (Rs.)
1    HY-305    Niacinamide Face Toner 150ml    600    88.00    52,800.00
2    HY-311    Ceramide Moisturiser 50g    450    132.00    59,400.00
3    MC-042    Coffee Lip Balm 4.5g    1,200    28.50    34,200.00
4    HY-320    Hyaluronic Sheet Mask 25ml    1,000    45.00    45,000.00
Grand Total    Rs. 1,91,400.00
`;

describe("Readability classifier", () => {
  it("accepts clean digital PO text", () => {
    const res = assessTextReadability(SAMPLE_1_TEXT);
    expect(res.readable).toBe(true);
    expect(res.reason).toBe("ok");
  });

  it("rejects empty scanned PDFs as no_text_layer", () => {
    const res = assessTextReadability("   ");
    expect(res.readable).toBe(false);
    expect(res.reason).toBe("no_text_layer");
  });

  it("rejects sample_4_garbled.pdf despite having 384 characters", () => {
    const res = assessTextReadability(SAMPLE_4_GARBLED_TEXT);
    expect(res.readable).toBe(false);
    expect(res.reason).toBe("garbled_text_layer");
    expect(res.metrics.poKeywordHits).toBe(0);
  });
});

describe("PO Text Parser across all 4 sample layouts", () => {
  it("extracts sample_1_digital.pdf including wrapped description on MC-027", () => {
    const parsed = parsePOText(SAMPLE_1_TEXT);
    expect(parsed.po_number).toBe("PO-2026-001");
    expect(parsed.po_date).toBe("2026-11-15");
    expect(parsed.vendor_name).toBe("ABC Industries");
    expect(parsed.document_total_paise).toBe(25420000);
    expect(parsed.calculated_total_paise).toBe(25420000);
    expect(parsed.line_items).toHaveLength(5);
    expect(parsed.line_items[3].sku).toBe("MC-027");
    expect(parsed.line_items[3].description).toBe(
      "Coffee Body Scrub with Arabica Extract and Walnut Shell 250g"
    );
    expect(parsed.line_items[4].unit_price_paise).toBe(24550);

    const validation = validatePurchaseOrder(parsed);
    expect(validation.valid).toBe(true);
    expect(validation.totals_match).toBe(true);
  });

  it("extracts sample_2_mismatch.pdf (P.O. #, dot date, INR) and catches ₹18,000 mismatch", () => {
    const parsed = parsePOText(SAMPLE_2_MISMATCH_TEXT);
    expect(parsed.po_number).toBe("PO-2026-003");
    expect(parsed.po_date).toBe("2026-11-20");
    expect(parsed.vendor_name).toBe("XYZ Cosmetics LLP");
    expect(parsed.document_total_paise).toBe(14250000);
    expect(parsed.calculated_total_paise).toBe(12450000);
    expect(parsed.line_items).toHaveLength(3);

    const validation = validatePurchaseOrder(parsed);
    expect(validation.valid).toBe(false);
    expect(validation.totals_match).toBe(false);
    expect(validation.issues.some((i) => i.code === "PO_TOTAL_MISMATCH")).toBe(true);
  });

  it("extracts sample_3_resent.pdf with named month date (15 Nov 2026)", () => {
    const parsed = parsePOText(SAMPLE_3_RESENT_TEXT);
    expect(parsed.po_number).toBe("PO-2026-001");
    expect(parsed.po_date).toBe("2026-11-15");
    expect(parsed.line_items).toHaveLength(5);
  });

  it("parses Template B (sample_4_garbled.pdf OCR output) with Sr. column and Grand Total", () => {
    const parsed = parsePOText(SAMPLE_4_OCR_TEXT);
    expect(parsed.po_number).toBe("PO-2026-005");
    expect(parsed.po_date).toBe("2026-11-22");
    expect(parsed.vendor_name).toBe("Green Leaf Naturals");
    expect(parsed.document_total_paise).toBe(19140000);
    expect(parsed.calculated_total_paise).toBe(19140000);
    expect(parsed.line_items).toHaveLength(4);
    expect(parsed.line_items[2].sku).toBe("MC-042");
    expect(parsed.line_items[2].quantity).toBe(1200);

    const validation = validatePurchaseOrder(parsed);
    expect(validation.valid).toBe(true);
    expect(validation.totals_match).toBe(true);
  });
});

describe("End-to-end extraction on actual sample PDFs", () => {
  const sampleDir = path.resolve(__dirname, "../sample-pdfs");

  it("extracts sample_1_digital.pdf with text_layer and all 5 line items", async () => {
    const buf = fs.readFileSync(path.join(sampleDir, "sample_1_digital.pdf"));
    const res = await extractPOFromPdf(buf, "sample_1_digital.pdf");
    expect(res.extraction_method).toBe("text_layer");
    expect(res.readable).toBe(true);
    expect(res.parsed.po_number).toBe("PO-2026-001");
    expect(res.parsed.po_date).toBe("2026-11-15");
    expect(res.parsed.vendor_name).toBe("ABC Industries");
    expect(res.parsed.document_total_paise).toBe(25420000);
    expect(res.parsed.calculated_total_paise).toBe(25420000);
    expect(res.parsed.line_items).toHaveLength(5);
    expect(res.parsed.line_items[3].description).toBe(
      "Coffee Body Scrub with Arabica Extract and Walnut Shell 250g"
    );
    expect(validatePurchaseOrder(res.parsed).valid).toBe(true);
  });

  it("extracts sample_2_mismatch.pdf and flags ₹18,000 PO total mismatch", async () => {
    const buf = fs.readFileSync(path.join(sampleDir, "sample_2_mismatch.pdf"));
    const res = await extractPOFromPdf(buf, "sample_2_mismatch.pdf");
    expect(res.extraction_method).toBe("text_layer");
    expect(res.readable).toBe(true);
    expect(res.parsed.po_number).toBe("PO-2026-003");
    expect(res.parsed.po_date).toBe("2026-11-20");
    expect(res.parsed.vendor_name).toBe("XYZ Cosmetics LLP");
    expect(res.parsed.document_total_paise).toBe(14250000);
    expect(res.parsed.calculated_total_paise).toBe(12450000);
    expect(res.parsed.line_items).toHaveLength(3);
    const val = validatePurchaseOrder(res.parsed);
    expect(val.valid).toBe(false);
    expect(val.totals_match).toBe(false);
    expect(val.issues.some((i) => i.code === "PO_TOTAL_MISMATCH")).toBe(true);
  });

  it("extracts sample_3_resent.pdf with same PO-2026-001 for duplicate detection", async () => {
    const buf = fs.readFileSync(path.join(sampleDir, "sample_3_resent.pdf"));
    const res = await extractPOFromPdf(buf, "sample_3_resent.pdf");
    expect(res.extraction_method).toBe("text_layer");
    expect(res.readable).toBe(true);
    expect(res.parsed.po_number).toBe("PO-2026-001");
    expect(res.parsed.po_date).toBe("2026-11-15");
    expect(res.parsed.line_items).toHaveLength(5);
  });

  it("extracts sample_4_garbled.pdf via local OCR across boxed Template B layout", async () => {
    const buf = fs.readFileSync(path.join(sampleDir, "sample_4_garbled.pdf"));
    const res = await extractPOFromPdf(buf, "sample_4_garbled.pdf");
    expect(res.readability.readable).toBe(true);
    expect(res.extraction_method).toBe("ocr");
    expect(res.parsed.po_number).toBe("PO-2026-005");
    expect(res.parsed.po_date).toBe("2026-11-22");
    expect(res.parsed.vendor_name).toBe("Green Leaf Naturals");
    expect(res.parsed.document_total_paise).toBe(19140000);
    expect(res.parsed.calculated_total_paise).toBe(19140000);
    expect(res.parsed.line_items).toHaveLength(4);
    expect(res.parsed.line_items[0].sku).toBe("HY-305");
    expect(res.parsed.line_items[0].quantity).toBe(600);
    expect(res.parsed.line_items[1].sku).toBe("HY-311");
    expect(res.parsed.line_items[1].quantity).toBe(450);
    expect(res.parsed.line_items[2].sku).toBe("MC-042");
    expect(res.parsed.line_items[2].quantity).toBe(1200);
    expect(res.parsed.line_items[3].sku).toBe("HY-320");
    expect(res.parsed.line_items[3].quantity).toBe(1000);
    expect(validatePurchaseOrder(res.parsed).valid).toBe(true);
  }, 30000);
});
