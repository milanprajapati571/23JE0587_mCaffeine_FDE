import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { canDeletePO, canEditPO, canViewPO } from "@/lib/rbac";
import { deletePdfFromStorage, getSupabaseAdmin } from "@/lib/supabase";
import {
  fetchPOWithDetails,
  isUniqueViolation,
  isValidUuid,
  normalizePOFormPayload,
  serializePOResponse,
} from "@/lib/po-service";
import { createRequestId, logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const requestId = createRequestId();
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return NextResponse.json({ error: "Purchase order not found." }, { status: 404 });
  }

  try {
    const hydrated = await fetchPOWithDetails(id);
    if (!hydrated) {
      return NextResponse.json({ error: "Purchase order not found." }, { status: 404 });
    }

    const authz = canViewPO(user, hydrated.po);
    if (!authz.allowed) {
      logger.warn("Unauthorized PO view blocked", {
        requestId,
        route: "GET /api/pos/[id]",
        userId: user.id,
        poId: id,
        statusCode: authz.statusCode,
      });
      return NextResponse.json({ error: authz.reason }, { status: authz.statusCode });
    }

    return NextResponse.json(serializePOResponse(hydrated), { status: 200 });
  } catch (err) {
    logger.error("Failed to fetch PO detail", err, {
      requestId,
      route: "GET /api/pos/[id]",
      userId: user.id,
      poId: id,
    });
    return NextResponse.json(
      { error: "Unable to load purchase order details." },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const requestId = createRequestId();
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return NextResponse.json({ error: "Purchase order not found." }, { status: 404 });
  }

  try {
    const existing = await fetchPOWithDetails(id);
    if (!existing) {
      return NextResponse.json({ error: "Purchase order not found." }, { status: 404 });
    }

    const authz = canEditPO(user, existing.po);
    if (!authz.allowed) {
      logger.warn("Unauthorized PO edit blocked", {
        requestId,
        route: "PATCH /api/pos/[id]",
        userId: user.id,
        poId: id,
        statusCode: authz.statusCode,
      });
      return NextResponse.json({ error: authz.reason }, { status: authz.statusCode });
    }

    const body = await request.json();
    const normalized = normalizePOFormPayload(body);

    const supabase = getSupabaseAdmin();

    // Update header with status guard so concurrent transitions cannot overwrite a locked PO
    const { data: updatedRow, error: updateErr } = await supabase
      .from("purchase_orders")
      .update({
        po_number: normalized.po_number,
        po_date: normalized.po_date,
        vendor_name: normalized.vendor_name,
        document_total_paise: normalized.document_total_paise,
        calculated_total_paise: normalized.calculated_total_paise,
      })
      .eq("id", id)
      .eq("created_by", user.id)
      .in("status", ["DRAFT", "REJECTED"])
      .select("id")
      .maybeSingle();

    if (updateErr) {
      if (isUniqueViolation(updateErr)) {
        logger.warn("Duplicate PO number on update rejected by database constraint", {
          requestId,
          route: "PATCH /api/pos/[id]",
          userId: user.id,
          poId: id,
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

      logger.error("Failed to update PO header", updateErr, {
        requestId,
        route: "PATCH /api/pos/[id]",
        userId: user.id,
        poId: id,
      });
      return NextResponse.json(
        { error: "Unable to save changes to purchase order." },
        { status: 500 }
      );
    }

    if (!updatedRow) {
      return NextResponse.json(
        { error: "PO is locked and can no longer be edited." },
        { status: 409 }
      );
    }

    // Replace line items cleanly
    await supabase.from("po_line_items").delete().eq("po_id", id);
    if (normalized.line_items.length > 0) {
      const { error: lineErr } = await supabase.from("po_line_items").insert(
        normalized.line_items.map((item, idx) => ({
          po_id: id,
          line_order: idx,
          sku: item.sku,
          description: item.description,
          quantity: item.quantity,
          unit_price_paise: item.unit_price_paise,
          line_total_paise: item.line_total_paise,
        }))
      );
      if (lineErr) {
        logger.error("Failed to replace PO line items", lineErr, {
          requestId,
          poId: id,
        });
        return NextResponse.json(
          { error: "Header saved, but line items could not be updated." },
          { status: 500 }
        );
      }
    }

    const refreshed = await fetchPOWithDetails(id);
    if (!refreshed) {
      return NextResponse.json({ error: "Purchase order not found." }, { status: 404 });
    }

    logger.info("PO updated", {
      requestId,
      route: "PATCH /api/pos/[id]",
      userId: user.id,
      poId: id,
    });

    return NextResponse.json(serializePOResponse(refreshed), { status: 200 });
  } catch (err) {
    logger.error("Unhandled error updating PO", err, {
      requestId,
      route: "PATCH /api/pos/[id]",
      userId: user.id,
      poId: id,
    });
    return NextResponse.json(
      { error: "Unable to save changes to purchase order." },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/pos/[id]
 * Deletes an unsubmitted DRAFT PO owned by the current Creator and removes its
 * stored PDF from Supabase Storage. SUBMITTED, APPROVED, and REJECTED POs
 * cannot be deleted.
 */
export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const requestId = createRequestId();
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return NextResponse.json({ error: "Purchase order not found." }, { status: 404 });
  }

  try {
    const existing = await fetchPOWithDetails(id);
    if (!existing) {
      return NextResponse.json({ error: "Purchase order not found." }, { status: 404 });
    }

    const authz = canDeletePO(user, existing.po);
    if (!authz.allowed) {
      logger.warn("Unauthorized PO draft delete blocked", {
        requestId,
        route: "DELETE /api/pos/[id]",
        userId: user.id,
        poId: id,
        statusCode: authz.statusCode,
      });
      return NextResponse.json({ error: authz.reason }, { status: authz.statusCode });
    }

    const supabase = getSupabaseAdmin();
    const { data: deletedRow, error: deleteErr } = await supabase
      .from("purchase_orders")
      .delete()
      .eq("id", id)
      .eq("created_by", user.id)
      .eq("status", "DRAFT")
      .select("id")
      .maybeSingle();

    if (deleteErr) {
      logger.error("Failed to delete draft PO", deleteErr, {
        requestId,
        route: "DELETE /api/pos/[id]",
        userId: user.id,
        poId: id,
      });
      return NextResponse.json(
        { error: "Unable to delete draft purchase order." },
        { status: 500 }
      );
    }

    if (!deletedRow) {
      return NextResponse.json(
        { error: "Only unsubmitted DRAFT POs can be deleted." },
        { status: 409 }
      );
    }

    await deletePdfFromStorage(existing.po.pdf_storage_path);

    logger.info("Draft PO deleted", {
      requestId,
      route: "DELETE /api/pos/[id]",
      userId: user.id,
      poId: id,
      poNumber: existing.po.po_number,
    });

    return NextResponse.json({ ok: true, deleted_id: id }, { status: 200 });
  } catch (err) {
    logger.error("Unhandled error deleting draft PO", err, {
      requestId,
      route: "DELETE /api/pos/[id]",
      userId: user.id,
      poId: id,
    });
    return NextResponse.json(
      { error: "Unable to delete draft purchase order." },
      { status: 500 }
    );
  }
}
