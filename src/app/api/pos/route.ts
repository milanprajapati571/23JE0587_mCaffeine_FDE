import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { hasRole } from "@/lib/rbac";
import { getSupabaseAdmin } from "@/lib/supabase";
import {
  fetchPOWithDetails,
  isUniqueViolation,
  normalizePOFormPayload,
  serializePOResponse,
} from "@/lib/po-service";
import { paiseToRupees } from "@/lib/money";
import { createRequestId, logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

/**
 * GET /api/pos
 * Server-enforced visibility:
 * - Pure CREATOR: returns ONLY POs where created_by = current user.
 * - APPROVER (or CREATOR + APPROVER): returns all SUBMITTED/APPROVED/REJECTED POs
 *   plus their own DRAFT POs (never another creator's DRAFT).
 */
export async function GET(request: NextRequest) {
  const requestId = createRequestId();
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  try {
    const supabase = getSupabaseAdmin();
    const { searchParams } = new URL(request.url);
    const scope = searchParams.get("scope") || "all";
    const statusFilter = searchParams.get("status");

    const isApprover = hasRole(user, "APPROVER");

    let query = supabase
      .from("purchase_orders")
      .select(
        `
        *,
        creator:users!purchase_orders_created_by_fkey(username, full_name),
        decider:users!purchase_orders_decided_by_fkey(username, full_name)
      `
      )
      .order("created_at", { ascending: false });

    if (!isApprover || scope === "mine") {
      query = query.eq("created_by", user.id);
    } else if (scope === "queue") {
      // Pending approval queue for Approvers: all SUBMITTED POs
      query = query.eq("status", "SUBMITTED");
    } else {
      // Approver full view: all non-DRAFT POs + own DRAFT POs
      query = query.or(`created_by.eq.${user.id},status.neq.DRAFT`);
    }

    if (
      statusFilter &&
      ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED"].includes(statusFilter)
    ) {
      query = query.eq("status", statusFilter);
    }

    const { data, error } = await query;
    if (error) {
      logger.error("Failed to list purchase orders", error, {
        requestId,
        route: "GET /api/pos",
        userId: user.id,
      });
      return NextResponse.json(
        { error: "Unable to load purchase orders." },
        { status: 500 }
      );
    }

    const pos = (data || []).map((row) => {
      const creatorRef = row.creator as unknown as {
        username: string;
        full_name: string;
      } | null;
      const deciderRef = row.decider as unknown as {
        username: string;
        full_name: string;
      } | null;

      return {
        id: row.id,
        po_number: row.po_number,
        po_date: row.po_date,
        vendor_name: row.vendor_name,
        document_total_paise:
          row.document_total_paise !== null ? Number(row.document_total_paise) : null,
        document_total: paiseToRupees(
          row.document_total_paise !== null ? Number(row.document_total_paise) : null
        ),
        calculated_total_paise: Number(row.calculated_total_paise ?? 0),
        calculated_total: paiseToRupees(Number(row.calculated_total_paise ?? 0)),
        status: row.status,
        extraction_method: row.extraction_method,
        pdf_original_filename: row.pdf_original_filename,
        has_pdf: Boolean(row.pdf_storage_path),
        created_by: row.created_by,
        creator_username: creatorRef?.username ?? "",
        creator_name: creatorRef?.full_name ?? "",
        decided_by: row.decided_by,
        decider_username: deciderRef?.username ?? null,
        decider_name: deciderRef?.full_name ?? null,
        decided_at: row.decided_at,
        rejection_reason: row.rejection_reason,
        created_at: row.created_at,
        updated_at: row.updated_at,
      };
    });

    return NextResponse.json({ pos }, { status: 200 });
  } catch (err) {
    logger.error("Unhandled error listing POs", err, {
      requestId,
      route: "GET /api/pos",
      userId: user.id,
    });
    return NextResponse.json(
      { error: "Unable to load purchase orders." },
      { status: 500 }
    );
  }
}

/**
 * POST /api/pos
 * Creates a manual DRAFT PO. Requires CREATOR role.
 * Duplicate PO numbers are rejected by the PostgreSQL UNIQUE constraint (409).
 */
export async function POST(request: NextRequest) {
  const requestId = createRequestId();
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  if (!hasRole(user, "CREATOR")) {
    return NextResponse.json(
      { error: "Only users with the Creator role can create purchase orders." },
      { status: 403 }
    );
  }

  try {
    const body = await request.json();
    const normalized = normalizePOFormPayload(body);

    const supabase = getSupabaseAdmin();
    const { data: inserted, error: insertErr } = await supabase
      .from("purchase_orders")
      .insert({
        po_number: normalized.po_number,
        po_date: normalized.po_date,
        vendor_name: normalized.vendor_name,
        document_total_paise: normalized.document_total_paise,
        calculated_total_paise: normalized.calculated_total_paise,
        status: "DRAFT",
        extraction_method: "manual",
        created_by: user.id,
      })
      .select("id")
      .single();

    if (insertErr || !inserted) {
      if (isUniqueViolation(insertErr)) {
        logger.warn("Duplicate PO creation blocked", {
          requestId,
          route: "POST /api/pos",
          userId: user.id,
          poNumber: normalized.po_number,
        });
        return NextResponse.json(
          {
            error: `PO number ${normalized.po_number} already exists in the system.`,
            code: "DUPLICATE_PO",
          },
          { status: 409 }
        );
      }
      logger.error("Failed to create manual PO", insertErr, {
        requestId,
        route: "POST /api/pos",
        userId: user.id,
      });
      return NextResponse.json(
        { error: "Could not create purchase order." },
        { status: 500 }
      );
    }

    if (normalized.line_items.length > 0) {
      const { error: itemsErr } = await supabase.from("po_line_items").insert(
        normalized.line_items.map((item, idx) => ({
          po_id: inserted.id,
          line_order: idx,
          sku: item.sku,
          description: item.description,
          quantity: item.quantity,
          unit_price_paise: item.unit_price_paise,
          line_total_paise: item.line_total_paise,
        }))
      );
      if (itemsErr) {
        logger.error("Failed to insert PO line items", itemsErr, {
          requestId,
          poId: inserted.id,
        });
      }
    }

    const hydrated = await fetchPOWithDetails(inserted.id);
    if (!hydrated) {
      return NextResponse.json(
        { error: "PO created, but could not reload details." },
        { status: 500 }
      );
    }

    logger.info("Manual DRAFT PO created", {
      requestId,
      route: "POST /api/pos",
      userId: user.id,
      poId: inserted.id,
      poNumber: normalized.po_number,
    });

    return NextResponse.json(serializePOResponse(hydrated), { status: 201 });
  } catch (err) {
    logger.error("Unhandled error creating PO", err, {
      requestId,
      route: "POST /api/pos",
      userId: user.id,
    });
    return NextResponse.json(
      { error: "Could not create purchase order." },
      { status: 500 }
    );
  }
}
