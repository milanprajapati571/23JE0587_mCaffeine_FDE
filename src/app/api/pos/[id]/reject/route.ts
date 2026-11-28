import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { canDecidePO } from "@/lib/rbac";
import { getSupabaseAdmin } from "@/lib/supabase";
import {
  fetchPOWithDetails,
  isValidUuid,
  serializePOResponse,
} from "@/lib/po-service";
import { createRequestId, logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

/**
 * POST /api/pos/[id]/reject
 * Server-enforced Rules 1, 2, 3, 5, and 6:
 * - Unauthenticated -> 401
 * - Non-Approver -> 403
 * - Self-rejection -> 403
 * - Missing/blank reason -> 400
 * - Not SUBMITTED -> 409
 */
export async function POST(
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
    let reason = "";
    try {
      const body = (await request.json()) as { reason?: string };
      reason = typeof body?.reason === "string" ? body.reason.trim() : "";
    } catch {
      reason = "";
    }

    const existing = await fetchPOWithDetails(id);
    if (!existing) {
      return NextResponse.json({ error: "Purchase order not found." }, { status: 404 });
    }

    const authz = canDecidePO(user, existing.po);
    if (!authz.allowed) {
      logger.warn("Reject attempt blocked by RBAC", {
        requestId,
        route: "POST /api/pos/[id]/reject",
        userId: user.id,
        poId: id,
        statusCode: authz.statusCode,
      });
      return NextResponse.json({ error: authz.reason }, { status: authz.statusCode });
    }

    if (!reason) {
      return NextResponse.json(
        { error: "A rejection reason is required." },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();
    const { data: rpcRows, error: rpcErr } = await supabase.rpc("decide_po_atomic", {
      p_po_id: id,
      p_decision: "REJECTED",
      p_actor_id: user.id,
      p_actor_username: user.username,
      p_actor_name: user.full_name,
      p_reason: reason,
    });

    if (rpcErr) {
      logger.error("Atomic reject RPC failed", rpcErr, {
        requestId,
        route: "POST /api/pos/[id]/reject",
        userId: user.id,
        poId: id,
      });
      return NextResponse.json(
        { error: "Unable to reject purchase order. Please try again." },
        { status: 500 }
      );
    }

    const outcome = Array.isArray(rpcRows) ? rpcRows[0]?.outcome : rpcRows?.outcome;
    if (outcome === "REASON_REQUIRED") {
      return NextResponse.json(
        { error: "A rejection reason is required." },
        { status: 400 }
      );
    }
    if (outcome === "SELF_DECISION_FORBIDDEN") {
      return NextResponse.json(
        { error: "You cannot reject a Purchase Order that you created." },
        { status: 403 }
      );
    }
    if (outcome === "INVALID_STATUS") {
      return NextResponse.json(
        { error: "Only SUBMITTED POs can be rejected." },
        { status: 409 }
      );
    }
    if (outcome !== "OK") {
      return NextResponse.json({ error: "Purchase order not found." }, { status: 404 });
    }

    const updated = await fetchPOWithDetails(id);
    logger.info("PO rejected", {
      requestId,
      route: "POST /api/pos/[id]/reject",
      userId: user.id,
      poId: id,
    });

    return NextResponse.json(
      updated ? serializePOResponse(updated) : { ok: true },
      { status: 200 }
    );
  } catch (err) {
    logger.error("Unhandled reject error", err, {
      requestId,
      route: "POST /api/pos/[id]/reject",
      userId: user.id,
      poId: id,
    });
    return NextResponse.json(
      { error: "Unable to reject purchase order." },
      { status: 500 }
    );
  }
}
