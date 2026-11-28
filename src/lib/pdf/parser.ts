import { parseDateToISO } from "@/lib/date";
import { parseCurrencyToPaise, parsePositiveQuantity } from "@/lib/money";
import type { LineItemRecord, ParsedPOData } from "@/types/po";

const AMOUNT_TOKEN_SRC = String.raw`(?:(?:₹|Rs\.?|INR)\s*)?\d[\d,]*(?:\.\d{1,2})?`;
const STRICT_MONEY_SRC = String.raw`(?:(?:₹|Rs\.?|INR)\s*)?\d[\d,]*\.\d{2}`;

function cleanLines(text: string): string[] {
  return text
    .replace(/\r/g, "")
    .replace(/\u00a0/g, " ")
    .split("\n")
    .map((line) => line.replace(/\t+/g, "  ").trim())
    .filter((line) => line.length > 0);
}

/**
 * Extracts PO Number from labels like:
 *  - "PO Number : PO-2026-001"
 *  - "P.O. # : PO-2026-003"
 *  - "Order No. : PO-2026-005"
 *  - "Purchase Order No.\nPO-2026-005" (boxed Template B layout)
 */
function extractPONumber(lines: string[], fullText: string): string | null {
  const inlinePatterns = [
    /(?:purchase\s+order\s+no\.?|p\.?\s*o\.?\s*(?:number|no\.?|#)|order\s+no\.?)\s*[:\-]?\s*([A-Z0-9][A-Z0-9\-/]{2,30})/i,
  ];

  for (const line of lines) {
    for (const pattern of inlinePatterns) {
      const m = pattern.exec(line);
      if (m && m[1]) {
        const candidate = m[1].trim();
        // Avoid matching the next column label (e.g. "PO" or "DATE")
        if (/\d/.test(candidate)) {
          return candidate.toUpperCase();
        }
      }
    }
  }

  // Boxed layout: label on one line (alone or alongside another header), value on the next line
  for (let i = 0; i < lines.length - 1; i++) {
    if (
      /(?:purchase\s+order\s+no\.?|p\.?\s*o\.?\s*(?:number|no\.?|#)|order\s+no\.?)\s*:?$/i.test(
        lines[i]
      ) ||
      /^(?:purchase\s+order\s+no\.?|p\.?\s*o\.?\s*(?:number|no\.?|#)|order\s+no\.?)\b/i.test(
        lines[i]
      )
    ) {
      const next = lines[i + 1].trim().split(/\s{2,}|\s*\|\s*/)[0].trim();
      if (/^[A-Z0-9][A-Z0-9\-/]{2,30}$/i.test(next) && /\d/.test(next)) {
        return next.toUpperCase();
      }
    }
  }

  // Fallback pattern search for standard PO-YYYY-NNN style codes
  const fallback = /\b(PO[-\/]\d{4}[-\/]\d{2,6})\b/i.exec(fullText);
  return fallback ? fallback[1].toUpperCase() : null;
}

/**
 * Extracts PO Date from labels like:
 *  - "PO Date : 15-11-2026"
 *  - "PO Date : 20.11.2026"
 *  - "PO Date : 15 Nov 2026"
 *  - "Order Date\n22/11/2026"
 */
function extractPODate(lines: string[]): string | null {
  const dateToken = String.raw`(\d{1,2}[\-\/.]\d{1,2}[\-\/.]\d{4}|\d{4}-\d{2}-\d{2}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})`;
  const labelRe = new RegExp(
    String.raw`(?:p\.?\s*o\.?\s*date|order\s+date|date)\s*[:\-]?\s*` + dateToken,
    "i"
  );

  for (const line of lines) {
    const m = labelRe.exec(line);
    if (m && m[1]) {
      const iso = parseDateToISO(m[1]);
      if (iso) return iso;
    }
  }

  // Boxed layout: label on one line (alone or in multi-column header), date on next line
  for (let i = 0; i < lines.length - 1; i++) {
    if (/\b(?:p\.?\s*o\.?\s*date|order\s+date)\b/i.test(lines[i])) {
      const nextMatch = new RegExp(dateToken).exec(lines[i + 1]);
      if (nextMatch && nextMatch[1]) {
        const iso = parseDateToISO(nextMatch[1]);
        if (iso) return iso;
      }
    }
  }

  return null;
}

/**
 * Extracts Vendor / Supplier Name from:
 *  - "Vendor : ABC Industries    Delivery : Bhiwandi Warehouse"
 *  - "SUPPLIER\nGreen Leaf Naturals"
 */
function extractVendorName(lines: string[]): string | null {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Inline "Vendor : ABC Industries   Delivery : ..."
    const inline = /^(?:vendor|supplier)(?:\s+name)?\s*[:\-]\s*(.+)$/i.exec(line);
    if (inline && inline[1]) {
      // Cut off right-hand side column if Delivery/Payment/PO Date sits on same visual line
      const cleaned = inline[1]
        .split(/\s{2,}(?:delivery|payment|p\.?o\.?\s*date|order\s+date|currency|deliver\s+to)\b/i)[0]
        .split(/\s{4,}/)[0]
        .trim();
      if (cleaned.length >= 2) return cleaned;
    }

    // Boxed header "SUPPLIER" or "VENDOR" on its own line or alongside "DELIVER TO" (Template B)
    if (
      (/^(?:supplier|vendor)(?:\s+details)?\s*:?$/i.test(line) ||
        /^(?:supplier|vendor)(?:\s+details)?(?:\s{2,}|\s*\|\s*)(?:deliver|delivery|ship|order|gstin)/i.test(
          line
        )) &&
      i + 1 < lines.length
    ) {
      const nextLine = lines[i + 1].split(/\s{3,}|\s*\|\s*/)[0].trim();
      if (
        nextLine.length >= 2 &&
        !/^(?:deliver\s+to|delivery|gstin|payment|order\s+date)/i.test(nextLine)
      ) {
        return nextLine;
      }
    }
  }

  return null;
}

/**
 * Extracts Footer PO Total / Grand Total in integer paise.
 */
function extractDocumentTotalPaise(lines: string[]): number | null {
  const inlineTotalRe = new RegExp(
    String.raw`(?:po\s+total|grand\s+total|total\s+amount|net\s+total)(?:\s*[:\-|]\s*|\s+)(` +
      AMOUNT_TOKEN_SRC +
      String.raw`)`,
    "i"
  );

  // Search bottom-up so we hit the footer total first
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    const m = inlineTotalRe.exec(line);
    if (m && m[1]) {
      const paise = parseCurrencyToPaise(m[1]);
      if (paise !== null && paise > 0) return paise;
    }

    // Label on one line, amount on the next line (vertical PDF text stream)
    if (/^(?:po\s+total|grand\s+total|total\s+amount)\s*:?$/i.test(line) && i + 1 < lines.length) {
      const paise = parseCurrencyToPaise(lines[i + 1]);
      if (paise !== null && paise > 0) return paise;
    }
  }

  return null;
}

function isTableStopLine(line: string): boolean {
  return /^(?:po\s+total|grand\s+total|sub\s*total|total\s+amount|amount\s+in\s+words|terms\s*:|notes\s*:|authorised\s+signatory|for\s+pep\s+brands|signed\s+copy)|\b(?:po\s+total|grand\s+total)\b/i.test(
    line
  );
}

function isHeaderNoiseLine(line: string): boolean {
  return /^(?:sku|item\s+code|sr\.?|description|item\s+description|qty|quantity|unit\s+price|rate(?:\s*\([^)]*\))?|amount(?:\s*\([^)]*\))?)\b/i.test(
    line
  );
}

/**
 * Parses visual-row table lines where SKU, Description, Qty, Unit Price, Amount
 * appear on the same horizontal line (supporting optional leading Sr. number
 * and wrapped continuation lines below the row).
 */
function parseHorizontalRows(tableLines: string[]): LineItemRecord[] {
  const items: LineItemRecord[] = [];

  // Matches: [optional Sr.]  SKU  Description  Qty  UnitPrice  LineTotal
  // Supports both spaces and pipe-delimited OCR output, with or without decimal paise.
  const strictRowRe = new RegExp(
    String.raw`^(?:(\d{1,3})\s*[|\s]\s*)?([A-Z]{1,6}[-_][A-Z0-9]{2,12})\s*[|\s]\s*(.+?)\s*[|\s]\s*(\d[\d,]*(?:\.\d{1,3})?)\s*[|\s]\s*(` +
      STRICT_MONEY_SRC +
      String.raw`)\s*[|\s]\s*(` +
      STRICT_MONEY_SRC +
      String.raw`)$`,
    "i"
  );

  const flexRowRe = new RegExp(
    String.raw`^(?:(\d{1,3})(?:\s{2,}|\s*\|\s*))?([A-Z]{1,6}[-_][A-Z0-9]{2,12})(?:\s{2,}|\s*\|\s*|\s+)(.+?)(?:\s{2,}|\s*\|\s*)(\d[\d,]*(?:\.\d{1,3})?)(?:\s{2,}|\s*\|\s*)(` +
      AMOUNT_TOKEN_SRC +
      String.raw`)(?:\s{2,}|\s*\|\s*)(` +
      AMOUNT_TOKEN_SRC +
      String.raw`)$`,
    "i"
  );

  for (const rawLine of tableLines) {
    if (isTableStopLine(rawLine)) break;
    if (isHeaderNoiseLine(rawLine)) continue;

    const match = strictRowRe.exec(rawLine) || flexRowRe.exec(rawLine);
    if (match) {
      const sku = match[2].trim().toUpperCase();
      const description = match[3].replace(/\|/g, " ").replace(/\s+/g, " ").trim();
      const quantity = parsePositiveQuantity(match[4]);
      const unitPricePaise = parseCurrencyToPaise(match[5]);
      const lineTotalPaise = parseCurrencyToPaise(match[6]);

      if (quantity !== null && unitPricePaise !== null && lineTotalPaise !== null) {
        items.push({
          line_order: items.length,
          sku,
          description,
          quantity,
          unit_price_paise: unitPricePaise,
          line_total_paise: lineTotalPaise,
        });
        continue;
      }
    }

    // Handle wrapped description continuation line (e.g., "and Walnut Shell 250g" under MC-027)
    if (
      items.length > 0 &&
      !isHeaderNoiseLine(rawLine) &&
      !/^[\d,.\s₹\-_=|]+$/.test(rawLine) &&
      !/^(?:rs\.?|inr)\s*[\d,.]+$/i.test(rawLine) &&
      !/^[A-Z]{1,6}[-_][A-Z0-9]{2,12}\b/i.test(rawLine) &&
      rawLine.length <= 120
    ) {
      const prev = items[items.length - 1];
      prev.description = `${prev.description} ${rawLine.replace(/\s+/g, " ").trim()}`.trim();
    }
  }

  return items;
}

/**
 * Fallback parser for vertical cell-per-line PDF text streams where each column
 * cell is emitted on its own newline (e.g., standard pypdf output):
 *   MC-027
 *   Coffee Body Scrub with Arabica Extract
 *   150
 *   ₹210.00
 *   ₹31,500.00
 *   and Walnut Shell 250g
 */
function parseVerticalRows(tableLines: string[]): LineItemRecord[] {
  const items: LineItemRecord[] = [];
  const skuOnlyRe = /^[A-Z]{1,6}[-_][A-Z0-9]{2,12}$/i;
  const qtyOnlyRe = /^\d[\d,]*(?:\.\d{1,3})?$/;
  const moneyOnlyRe = new RegExp(`^${STRICT_MONEY_SRC}$`, "i");

  let i = 0;
  while (i < tableLines.length) {
    const line = tableLines[i];
    if (isTableStopLine(line)) break;

    if (skuOnlyRe.test(line)) {
      const sku = line.toUpperCase();
      const descParts: string[] = [];
      let qty: number | null = null;
      let unitPrice: number | null = null;
      let lineTotal: number | null = null;

      let j = i + 1;
      while (j < tableLines.length && !isTableStopLine(tableLines[j]) && !skuOnlyRe.test(tableLines[j])) {
        const cur = tableLines[j];
        // Skip optional leading serial number of next row (e.g. "2" right before next SKU)
        if (
          qty !== null &&
          unitPrice !== null &&
          lineTotal !== null &&
          /^\d{1,3}$/.test(cur) &&
          j + 1 < tableLines.length &&
          skuOnlyRe.test(tableLines[j + 1])
        ) {
          break;
        }

        if (qty === null && qtyOnlyRe.test(cur)) {
          qty = parsePositiveQuantity(cur);
        } else if (qty !== null && unitPrice === null && moneyOnlyRe.test(cur)) {
          unitPrice = parseCurrencyToPaise(cur);
        } else if (unitPrice !== null && lineTotal === null && moneyOnlyRe.test(cur)) {
          lineTotal = parseCurrencyToPaise(cur);
        } else if (!isHeaderNoiseLine(cur)) {
          // Captures both pre-qty description lines and trailing wrapped description lines
          descParts.push(cur);
        }
        j++;
      }

      if (qty !== null && unitPrice !== null && lineTotal !== null) {
        items.push({
          line_order: items.length,
          sku,
          description: descParts.join(" ").replace(/\s+/g, " ").trim(),
          quantity: qty,
          unit_price_paise: unitPrice,
          line_total_paise: lineTotal,
        });
      }
      i = j;
      continue;
    }

    i++;
  }

  return items;
}

function extractLineItems(lines: string[]): LineItemRecord[] {
  // Find table header start
  let startIdx = lines.findIndex(
    (l) =>
      (/(?:\bsku\b|\bitem\s+code\b|\bsr\.?\b)/i.test(l) &&
        /(?:\bqty\b|\bquantity\b|\bdescription\b|\bitem\s+description\b|\bamount\b|\brate\b)/i.test(
          l
        )) ||
      /^(?:sku|item\s+code)$/i.test(l)
  );

  if (startIdx === -1) {
    startIdx = 0;
  } else {
    startIdx += 1;
  }

  const tableSlice = lines.slice(startIdx);
  const horizontal = parseHorizontalRows(tableSlice);
  if (horizontal.length > 0) {
    return horizontal;
  }

  return parseVerticalRows(tableSlice);
}

/**
 * Parses clean extracted text (from digital PDF text layer OR OCR output) into
 * structured PO header, line items, and totals in integer paise.
 */
export function parsePOText(rawText: string): ParsedPOData {
  const lines = cleanLines(rawText);
  const po_number = extractPONumber(lines, rawText);
  const po_date = extractPODate(lines);
  const vendor_name = extractVendorName(lines);
  const line_items = extractLineItems(lines);
  const document_total_paise = extractDocumentTotalPaise(lines);
  const calculated_total_paise = line_items.reduce(
    (sum, item) => sum + item.line_total_paise,
    0
  );

  return {
    po_number,
    po_date,
    vendor_name,
    document_total_paise,
    calculated_total_paise,
    line_items,
  };
}
