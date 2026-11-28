declare module "pdf-parse/lib/pdf-parse.js" {
  export interface PdfTextItem {
    str: string;
    transform: number[];
    width?: number;
    height?: number;
  }

  export interface PdfPageData {
    getTextContent: (options?: {
      normalizeWhitespace?: boolean;
      disableCombineTextItems?: boolean;
    }) => Promise<{ items: PdfTextItem[] }>;
  }

  export interface PdfParseOptions {
    pagerender?: (pageData: PdfPageData) => Promise<string>;
    max?: number;
  }

  export interface PdfParseResult {
    numpages: number;
    numrender: number;
    info: Record<string, unknown>;
    metadata: unknown;
    text: string;
    version: string;
  }

  function pdfParse(
    dataBuffer: Buffer,
    options?: PdfParseOptions
  ): Promise<PdfParseResult>;

  export default pdfParse;
}
