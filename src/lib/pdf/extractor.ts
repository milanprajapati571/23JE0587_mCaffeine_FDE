import { createRequire } from "module";
import type { PdfPageData } from "pdf-parse/lib/pdf-parse.js";
import { assessTextReadability } from "@/lib/pdf/readability";
import { parsePOText } from "@/lib/pdf/parser";
import { runOptionalOcr } from "@/lib/pdf/ocr";
import { logger } from "@/lib/logger";
import type { ExtractionResult, ParsedPOData } from "@/types/po";

const EMPTY_PARSED: ParsedPOData = {
  po_number: null,
  po_date: null,
  vendor_name: null,
  document_total_paise: null,
  calculated_total_paise: 0,
  line_items: [],
};

/**
 * Custom PDF.js page renderer that reconstructs visual horizontal lines using
 * text item (x, y) coordinates so multi-column tables and headers remain aligned.
 */
async function renderPagePreservingRows(pageData: PdfPageData): Promise<string> {
  const textContent = await pageData.getTextContent({
    normalizeWhitespace: false,
    disableCombineTextItems: false,
  });

  type Positioned = { str: string; x: number; y: number; width: number };
  const positioned: Positioned[] = [];

  for (const item of textContent.items) {
    const str = (item.str || "").trim();
    if (!str) continue;
    const x = item.transform?.[4] ?? 0;
    const y = item.transform?.[5] ?? 0;
    const width = item.width ?? 0;
    positioned.push({ str, x, y, width });
  }

  // Sort top-to-bottom (descending Y in PDF coordinates), then left-to-right (ascending X)
  positioned.sort((a, b) => {
    if (Math.abs(b.y - a.y) > 3.5) return b.y - a.y;
    return a.x - b.x;
  });

  const rows: Positioned[][] = [];
  for (const item of positioned) {
    const lastRow = rows[rows.length - 1];
    if (lastRow && Math.abs(lastRow[0].y - item.y) <= 3.5) {
      lastRow.push(item);
    } else {
      rows.push([item]);
    }
  }

  return rows
    .map((row) => {
      row.sort((a, b) => a.x - b.x);
      let line = "";
      for (let i = 0; i < row.length; i++) {
        const cur = row[i];
        if (i === 0) {
          line = cur.str;
          continue;
        }
        const prev = row[i - 1];
        const gap = cur.x - (prev.x + prev.width);
        line += gap > 14 ? "    " + cur.str : " " + cur.str;
      }
      return line.trim();
    })
    .filter(Boolean)
    .join("\n");
}

async function extractRawTextFromPdf(pdfBuffer: Buffer): Promise<string> {
  const req = createRequire(import.meta.url);
  const pdfParse = req("pdf-parse/lib/pdf-parse.js") as (
    buf: Buffer,
    opts?: { pagerender?: (p: PdfPageData) => Promise<string> }
  ) => Promise<{ text: string }>;

  const result = await pdfParse(pdfBuffer, {
    pagerender: renderPagePreservingRows,
  });
  return result.text || "";
}

/**
 * Full PDF extraction pipeline:
 *  1. Extract text layer preserving visual table rows.
 *  2. Assess readability (catches empty scans AND garbled font-encoded text like sample_4_garbled.pdf).
 *  3. If readable -> parse with dual-template parser (`extraction_method: "text_layer"`).
 *  4. If unreadable -> optionally run OCR if OCR_SPACE_API_KEY is configured (`extraction_method: "ocr"`).
 *  5. Otherwise -> return empty manual draft (`extraction_method: "manual"`) with a clear user message
 *     so garbage is NEVER injected into the form.
 */
export async function extractPOFromPdf(
  pdfBuffer: Buffer,
  filename: string
): Promise<ExtractionResult> {
  let rawText = "";
  try {
    rawText = await extractRawTextFromPdf(pdfBuffer);
  } catch (err) {
    logger.warn("PDF text layer extraction failed; falling back to manual", {
      filename,
      error: err instanceof Error ? err.message : String(err),
    });
    return {
      extraction_method: "manual",
      readable: false,
      notes:
        "This PDF could not be read automatically. The original PDF has been stored—please enter the PO details manually.",
      readability: assessTextReadability(""),
      parsed: EMPTY_PARSED,
    };
  }

  const readability = assessTextReadability(rawText);

  if (readability.readable) {
    const parsed = parsePOText(rawText);
    return {
      extraction_method: "text_layer",
      readable: true,
      notes: null,
      readability,
      parsed,
    };
  }

  // Optional OCR path (only if OCR_SPACE_API_KEY is configured)
  const ocrText = await runOptionalOcr(pdfBuffer, filename);
  if (ocrText) {
    const ocrReadability = assessTextReadability(ocrText);
    if (ocrReadability.readable) {
      const parsed = parsePOText(ocrText);
      return {
        extraction_method: "ocr",
        readable: true,
        notes:
          "Original PDF text layer was unreadable; fields were extracted using OCR. Please verify all numbers carefully before submitting.",
        readability: ocrReadability,
        parsed,
      };
    }
  }

  const reasonText =
    readability.reason === "garbled_text_layer"
      ? "This PDF has a garbled or corrupted text layer and cannot be read automatically. The original PDF is safely attached—please enter the PO details manually."
      : "This PDF appears to be a scanned image with no selectable text layer and cannot be read automatically. The original PDF is safely attached—please enter the PO details manually.";

  return {
    extraction_method: "manual",
    readable: false,
    notes: reasonText,
    readability,
    parsed: EMPTY_PARSED,
  };
}
