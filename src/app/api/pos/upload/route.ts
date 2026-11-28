import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { hasRole } from "@/lib/rbac";
import {
  deletePdfFromStorage,
  getSupabaseAdmin,
  uploadPdfToStorage,
} from "@/lib/supabase";
import { extractPOFromPdf } from "@/lib/pdf/extractor";
import {
  fetchPOWithDetails,
  isUniqueViolation,
  serializePOResponse,
} from "@/lib/po-service";
import { createRequestId, logger } from "@/lib/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_PDF_BYTES = 5 * 1024 * 1024; // 5 MB limit per assignment specification

/**
 * POST /api/pos/upload
 * Accepts a PDF (<= 5 MB), extracts digital text (or flags unreadable/garbled scans
 * without populating garbage), uploads the original PDF to private Supabase Storage,
 * and saves a DRAFT PO into PostgreSQL.
 *
 * Duplicate PO numbers are stopped by the database's UNIQUE constraint and return
 * HTTP 409 without revealing who owns the existing PO or its contents.
 */
export async function POST(request: NextRequest) {
  const requestId = createRequestId();
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  if (!hasRole(user, "CREATOR")) {
    return NextResponse.json(
      { error: "Only Creators can upload Purchase Order PDFs." },
      { status: 403 }
    );
  }

  let uploadedStoragePath: string | null = null;

  try {
    const formData = await request.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "Please choose a PDF file to upload." },
        { status: 400 }
      );
    }

    if (file.size === 0) {
      return NextResponse.json(
        { error: "The uploaded file is empty." },
        { status: 400 }
      );
    }

    if (file.size > MAX_PDF_BYTES) {
      return NextResponse.json(
        { error: "PDF exceeds the maximum allowed size of 5 MB." },
        { status: 413 }
      );
    }

    const filename = file.name || "purchase_order.pdf";
    const isPdfName = filename.toLowerCase().endsWith(".pdf");
    const isPdfMime = file.type === "application/pdf" || file.type === "";

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // Verify PDF magic header (%PDF-) to block renamed non-PDF uploads
    const magic = buffer.subarray(0, 5).toString("ascii");
    if ((!isPdfName && !isPdfMime) || magic !== "%PDF-") {
      return NextResponse.json(
        { error: "Invalid file format. Please upload a valid PDF document." },
        { status: 400 }
      );
    }

    // Step 1: Extract & classify PDF text layer (and optional OCR if configured)
    const extraction = await extractPOFromPdf(buffer, filename);

    // Step 2: Persist original PDF to private Supabase Storage bucket
    uploadedStoragePath = await uploadPdfToStorage(user.id, filename, buffer);

    // Step 3: Insert DRAFT PO into PostgreSQL (DB UNIQUE constraint guards duplicates)
    const supabase = getSupabaseAdmin();
    const { parsed } = extraction;

    const { data: inserted, error: insertErr } = await supabase
      .from("purchase_orders")
      .insert({
        po_number: parsed.po_number,
        po_date: parsed.po_date,
        vendor_name: parsed.vendor_name,
        document_total_paise: parsed.document_total_paise,
        calculated_total_paise: parsed.calculated_total_paise,
        status: "DRAFT",
        extraction_method: extraction.extraction_method,
        extraction_notes: extraction.notes,
        pdf_storage_path: uploadedStoragePath,
        pdf_original_filename: filename,
        created_by: user.id,
      })
      .select("id")
      .single();

    if (insertErr || !inserted) {
      // Clean up orphaned file from Storage if DB insert failed
      await deletePdfFromStorage(uploadedStoragePath);
      uploadedStoragePath = null;

      if (isUniqueViolation(insertErr)) {
        logger.warn("Duplicate PO PDF upload rejected by database constraint", {
          requestId,
          route: "POST /api/pos/upload",
          userId: user.id,
          poNumber: parsed.po_number,
        });
        return NextResponse.json(
          {
            error: `Duplicate PO blocked: PO number ${parsed.po_number} already exists in the system.`,
            code: "DUPLICATE_PO",
            po_number: parsed.po_number,
          },
          { status: 409 }
        );
      }

      logger.error("Failed to insert uploaded PO into database", insertErr, {
        requestId,
        route: "POST /api/pos/upload",
        userId: user.id,
      });
      return NextResponse.json(
        { error: "Unable to save the uploaded Purchase Order. Please try again." },
        { status: 500 }
      );
    }

    // Step 4: Insert extracted line items (Level 2)
    if (parsed.line_items.length > 0) {
      const { error: lineErr } = await supabase.from("po_line_items").insert(
        parsed.line_items.map((item, idx) => ({
          po_id: inserted.id,
          line_order: idx,
          sku: item.sku,
          description: item.description,
          quantity: item.quantity,
          unit_price_paise: item.unit_price_paise,
          line_total_paise: item.line_total_paise,
        }))
      );

      if (lineErr) {
        logger.error("Failed to save extracted line items", lineErr, {
          requestId,
          poId: inserted.id,
        });
      }
    }

    const hydrated = await fetchPOWithDetails(inserted.id);
    if (!hydrated) {
      return NextResponse.json(
        { error: "PO saved, but could not load review details." },
        { status: 500 }
      );
    }

    logger.info("PO PDF uploaded and parsed", {
      requestId,
      route: "POST /api/pos/upload",
      userId: user.id,
      poId: inserted.id,
      poNumber: parsed.po_number,
      extractionMethod: extraction.extraction_method,
      lineItemCount: parsed.line_items.length,
      validationIssues: hydrated.validation.issues.length,
    });

    return NextResponse.json(
      {
        ...serializePOResponse(hydrated),
        extraction: {
          method: extraction.extraction_method,
          readable: extraction.readable,
          notes: extraction.notes,
          readability: extraction.readability,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    await deletePdfFromStorage(uploadedStoragePath);
    logger.error("Unhandled error during PDF upload", err, {
      requestId,
      route: "POST /api/pos/upload",
      userId: user.id,
    });
    return NextResponse.json(
      { error: "Could not process the uploaded PDF. Please try again." },
      { status: 500 }
    );
  }
}
