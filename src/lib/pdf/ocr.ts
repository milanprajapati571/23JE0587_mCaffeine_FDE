import fs from "fs";
import os from "os";
import path from "path";
import { logger } from "@/lib/logger";

const MAX_OCR_PAGES = 5;
const RENDER_SCALE = 3.0;

interface TesseractWord {
  text?: string;
  bbox?: { x0: number; y0: number; x1: number; y1: number };
}

interface TesseractBlock {
  paragraphs?: Array<{
    lines?: Array<{
      words?: TesseractWord[];
    }>;
  }>;
}

/**
 * Reconstructs visual horizontal lines from Tesseract word bounding boxes so
 * multi-column boxed headers (e.g., SUPPLIER | DELIVER TO) and table rows retain
 * explicit column gaps ("    ").
 */
function reconstructRowsFromBlocks(blocks: TesseractBlock[] | null | undefined): string {
  if (!blocks?.length) return "";

  const words: Array<{ text: string; x0: number; x1: number; y: number; h: number }> = [];
  for (const block of blocks) {
    for (const para of block.paragraphs || []) {
      for (const line of para.lines || []) {
        for (const word of line.words || []) {
          const text = (word.text || "").trim();
          if (!text || !word.bbox) continue;
          const { x0, y0, x1, y1 } = word.bbox;
          words.push({
            text,
            x0,
            x1,
            y: (y0 + y1) / 2,
            h: Math.max(8, y1 - y0),
          });
        }
      }
    }
  }

  if (words.length === 0) return "";

  words.sort((a, b) => a.y - b.y || a.x0 - b.x0);

  const rows: typeof words[] = [];
  for (const w of words) {
    const lastRow = rows[rows.length - 1];
    if (lastRow && Math.abs(lastRow[0].y - w.y) <= Math.max(10, lastRow[0].h * 0.6)) {
      lastRow.push(w);
    } else {
      rows.push([w]);
    }
  }

  return rows
    .map((row) => {
      row.sort((a, b) => a.x0 - b.x0);
      let line = row[0].text;
      for (let i = 1; i < row.length; i++) {
        const cur = row[i];
        const prev = row[i - 1];
        const gap = cur.x0 - prev.x1;
        const colThreshold = Math.max(25, prev.h * 1.2);
        line += (gap > colThreshold ? "    " : " ") + cur.text;
      }
      return line.trim();
    })
    .filter(Boolean)
    .join("\n");
}

/**
 * Local in-process OCR using MuPDF (WASM PDF-to-image renderer) + Tesseract.js
 * (WASM OCR engine) with zero external API calls.
 */
async function runLocalOcr(pdfBuffer: Buffer, filename: string): Promise<string | null> {
  type MupdfDoc = {
    countPages: () => number;
    loadPage: (i: number) => unknown;
    destroy?: () => void;
  };
  type OcrWorker = {
    setParameters: (params: Record<string, string>) => Promise<unknown>;
    recognize: (
      img: Buffer,
      opts?: Record<string, unknown>,
      output?: Record<string, boolean>
    ) => Promise<{ data: { text?: string; blocks?: TesseractBlock[] | null } }>;
    terminate: () => Promise<unknown>;
  };

  let doc: MupdfDoc | null = null;
  let worker: OcrWorker | null = null;

  try {
    const mupdf = await import("mupdf");
    const { createWorker, PSM } = await import("tesseract.js");
    const candidateWorkerPath = path.join(
      process.cwd(),
      "node_modules",
      "tesseract.js",
      "src",
      "worker-script",
      "node",
      "index.js"
    );

    const openedDoc = mupdf.Document.openDocument(pdfBuffer, "application/pdf") as MupdfDoc;
    doc = openedDoc;
    const pageCount = Math.min(openedDoc.countPages(), MAX_OCR_PAGES);
    if (pageCount <= 0) return null;

    const workerOptions: { workerPath?: string; cachePath: string } = {
      cachePath: os.tmpdir(),
    };
    if (fs.existsSync(candidateWorkerPath)) {
      workerOptions.workerPath = candidateWorkerPath;
    }

    const activeWorker = (await createWorker(
      "eng",
      1,
      workerOptions
    )) as unknown as OcrWorker;
    worker = activeWorker;

    // PSM.SINGLE_COLUMN ("4") preserves all table columns/numbers inside boxed grid layouts
    await activeWorker.setParameters({
      tessedit_pageseg_mode: PSM?.SINGLE_COLUMN ?? "4",
    });

    const pageTexts: string[] = [];
    for (let i = 0; i < pageCount; i++) {
      const page = openedDoc.loadPage(i) as {
        toPixmap: (
          matrix: unknown,
          colorspace: unknown,
          alpha: boolean,
          annots: boolean
        ) => { asPNG: () => Uint8Array; destroy?: () => void };
        destroy?: () => void;
      };

      const pixmap = page.toPixmap(
        mupdf.Matrix.scale(RENDER_SCALE, RENDER_SCALE),
        mupdf.ColorSpace.DeviceGray,
        false,
        true
      );
      const pngBuffer = Buffer.from(pixmap.asPNG());
      pixmap.destroy?.();
      page.destroy?.();

      const { data } = await activeWorker.recognize(
        pngBuffer,
        {},
        { blocks: true, text: true }
      );
      const reconstructed = reconstructRowsFromBlocks(data.blocks);
      const pageText = (reconstructed || data.text || "").trim();
      if (pageText) {
        pageTexts.push(pageText);
      }
    }

    const combined = pageTexts.join("\n").trim();
    return combined || null;
  } catch (err) {
    logger.warn("Local OCR failed", {
      filename,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  } finally {
    try {
      await worker?.terminate();
    } catch {
      // Ignore cleanup error
    }
    try {
      doc?.destroy?.();
    } catch {
      // Ignore cleanup error
    }
  }
}

/**
 * Optional external OCR.space API fallback when OCR_SPACE_API_KEY is configured.
 */
async function runOcrSpaceApi(
  pdfBuffer: Buffer,
  filename: string
): Promise<string | null> {
  const apiKey = process.env.OCR_SPACE_API_KEY?.trim();
  if (!apiKey) {
    return null;
  }

  try {
    const formData = new FormData();
    const blob = new Blob([new Uint8Array(pdfBuffer)], { type: "application/pdf" });
    formData.append("file", blob, filename || "document.pdf");
    formData.append("language", "eng");
    formData.append("isTable", "true");
    formData.append("OCREngine", "2");

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    const response = await fetch("https://api.ocr.space/parse/image", {
      method: "POST",
      headers: { apikey: apiKey },
      body: formData,
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!response.ok) {
      logger.warn("OCR API returned non-200 response", { status: response.status });
      return null;
    }

    const payload = (await response.json()) as {
      IsErroredOnProcessing?: boolean;
      ParsedResults?: Array<{ ParsedText?: string }>;
    };

    if (payload.IsErroredOnProcessing || !payload.ParsedResults?.length) {
      return null;
    }

    const combined = payload.ParsedResults.map((r) => r.ParsedText || "")
      .join("\n")
      .trim();

    return combined || null;
  } catch (err) {
    logger.warn("OCR.space API fallback failed", {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/**
 * OCR fallback for scanned or garbled-text-layer PDFs (e.g. sample_4_garbled.pdf).
 * Runs local MuPDF + Tesseract OCR first so supplier documents stay private and
 * work without an API key, falling back to OCR.space if configured.
 */
export async function runOptionalOcr(
  pdfBuffer: Buffer,
  filename: string
): Promise<string | null> {
  const localText = await runLocalOcr(pdfBuffer, filename);
  if (localText) {
    return localText;
  }
  return runOcrSpaceApi(pdfBuffer, filename);
}
