import { calculateLineTotalPaise } from "@/lib/money";
import { parseDateToISO } from "@/lib/date";
import type { FieldValidationIssue, LineItemRecord, ValidationSummary } from "@/types/po";

export const MATH_TOLERANCE_PAISE = 100; // ₹1.00 tolerance per assignment specification

export interface POValidationInput {
  po_number: string | null | undefined;
  po_date: string | null | undefined;
  vendor_name: string | null | undefined;
  document_total_paise: number | null | undefined;
  line_items: Array<{
    sku: string;
    description: string;
    quantity: number;
    unit_price_paise: number;
    line_total_paise: number;
  }>;
}

/**
 * Server-side PO validation rules (Section 5 of assignment brief):
 * 1. Required fields: PO number, PO date, vendor name, and document total are present.
 * 2. Valid numbers: quantity and unit price are positive; document total is positive.
 * 3. Line maths: quantity * unit_price = line_total, within ₹1 (100 paise).
 * 4. PO maths: sum of line_totals = document_total, within ₹1 (100 paise).
 *    If a PO has no line items, emits explicit "Line items not checked" warning
 *    instead of passing totals_match silently.
 * (Rule 5, uniqueness, is additionally enforced by the PostgreSQL UNIQUE constraint.)
 */
export function validatePurchaseOrder(input: POValidationInput): ValidationSummary {
  const issues: FieldValidationIssue[] = [];
  const warnings: string[] = [];

  // 1. Required Header Fields
  const poNumber = input.po_number?.trim() ?? "";
  if (!poNumber) {
    issues.push({
      field: "po_number",
      code: "REQUIRED",
      message: "PO number is required.",
    });
  }

  const parsedDate = parseDateToISO(input.po_date ?? "");
  if (!input.po_date?.trim()) {
    issues.push({
      field: "po_date",
      code: "REQUIRED",
      message: "PO date is required.",
    });
  } else if (!parsedDate) {
    issues.push({
      field: "po_date",
      code: "INVALID_DATE",
      message: "PO date must be a valid date (DD-MM-YYYY or YYYY-MM-DD).",
    });
  }

  const vendorName = input.vendor_name?.trim() ?? "";
  if (!vendorName) {
    issues.push({
      field: "vendor_name",
      code: "REQUIRED",
      message: "Vendor name is required.",
    });
  }

  const docTotalPaise =
    typeof input.document_total_paise === "number" && Number.isFinite(input.document_total_paise)
      ? Math.round(input.document_total_paise)
      : null;

  if (docTotalPaise === null) {
    issues.push({
      field: "document_total",
      code: "REQUIRED",
      message: "PO total is required.",
    });
  } else if (docTotalPaise <= 0) {
    issues.push({
      field: "document_total",
      code: "INVALID_NUMBER",
      message: "PO total must be greater than zero.",
    });
  }

  // 2 & 3. Line Item Validations
  let calculatedTotalPaise = 0;

  input.line_items.forEach((item, index) => {
    const qtyValid = Number.isFinite(item.quantity) && item.quantity > 0;
    const priceValid =
      Number.isFinite(item.unit_price_paise) && item.unit_price_paise > 0;
    const lineTotalValid =
      Number.isFinite(item.line_total_paise) && item.line_total_paise > 0;

    if (!qtyValid) {
      issues.push({
        field: `line_items.${index}.quantity`,
        code: "INVALID_NUMBER",
        message: `Row ${index + 1}: Quantity must be greater than zero.`,
      });
    }

    if (!priceValid) {
      issues.push({
        field: `line_items.${index}.unit_price`,
        code: "INVALID_NUMBER",
        message: `Row ${index + 1}: Unit price must be greater than zero.`,
      });
    }

    if (!lineTotalValid) {
      issues.push({
        field: `line_items.${index}.line_total`,
        code: "INVALID_NUMBER",
        message: `Row ${index + 1}: Line total must be greater than zero.`,
      });
    }

    if (lineTotalValid) {
      calculatedTotalPaise += Math.round(item.line_total_paise);
    }

    if (qtyValid && priceValid && lineTotalValid) {
      const expectedLinePaise = calculateLineTotalPaise(
        item.quantity,
        item.unit_price_paise
      );
      const diff = Math.abs(expectedLinePaise - Math.round(item.line_total_paise));
      if (diff > MATH_TOLERANCE_PAISE) {
        issues.push({
          field: `line_items.${index}.line_total`,
          code: "LINE_MATH_MISMATCH",
          message: `Row ${index + 1}: Qty × Unit Price (₹${(expectedLinePaise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}) does not match Line Total (₹${(item.line_total_paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}).`,
        });
      }
    }
  });

  // 4. PO Total Maths Check
  const lineItemsChecked = input.line_items.length > 0;
  let totalsMatch: boolean | null = null;

  if (!lineItemsChecked) {
    warnings.push("Line items not checked");
  } else if (docTotalPaise !== null && docTotalPaise > 0) {
    const diff = Math.abs(calculatedTotalPaise - docTotalPaise);
    totalsMatch = diff <= MATH_TOLERANCE_PAISE;
    if (!totalsMatch) {
      issues.push({
        field: "document_total",
        code: "PO_TOTAL_MISMATCH",
        message: `PO total mismatch: line items sum to ₹${(calculatedTotalPaise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}, but PO total is ₹${(docTotalPaise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })} (difference of ₹${(diff / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}).`,
      });
    }
  }

  return {
    valid: issues.length === 0,
    calculated_total_paise: calculatedTotalPaise,
    document_total_paise: docTotalPaise,
    totals_match: totalsMatch,
    line_items_checked: lineItemsChecked,
    warnings,
    issues,
  };
}

export function sumLineItemsPaise(items: Pick<LineItemRecord, "line_total_paise">[]): number {
  return items.reduce((acc, item) => acc + Math.round(item.line_total_paise || 0), 0);
}
