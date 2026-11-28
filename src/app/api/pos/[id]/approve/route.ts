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
 * POST /api/pos/[id]/approve
 * Server-enforced Rules 1, 2, 3, and 5:
 * - Unauthenticated -> 401
 * - Non-Approver -> 403
 * - Self-approval (even for lead1 with Creator+Approver) -> 403
 * - Not SUBMITTED / second approve -> 409 (atomic conditional update in Postgres)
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
    let remark: string | null = null;
    try {
      const body = (await request.json()) as { remark?: string };
      if (body?.remark?.trim()) remark = body.remark.trim();
    } catch {
      // Optional remark
    }

    const existing = await fetchPOWithDetails(id);
    if (!existing) {
      return NextResponse.json({ error: "Purchase order not found." }, { status: 404 });
    }

    const authz = canDecidePO(user, existing.po);
    if (!authz.allowed) {
      logger.warn("Approve attempt blocked by RBAC", {
        requestId,
        route: "POST /api/pos/[id]/approve",
        userId: user.id,
        poId: id,
        statusCode: authz.statusCode,
        reason: authz.reason,
      });
      return NextResponse.json({ error: authz.reason }, { status: authz.statusCode });
    }

    const supabase = getSupabaseAdmin();
    const { data: rpcRows, error: rpcErr } = await supabase.rpc("decide_po_atomic", {
      p_po_id: id,
      p_decision: "APPROVED",
      p_actor_id: user.id,
      p_actor_username: user.username,
      p_actor_name: user.full_name,
      p_reason: remark,
    });

    if (rpcErr) {
      logger.error("Atomic approve RPC failed", rpcErr, {
        requestId,
        route: "POST /api/pos/[id]/approve",
        userId: user.id,
        poId: id,
      });
      return NextResponse.json(
        { error: "Unable to approve purchase order. Please try again." },
        { status: 500 }
      );
    }

    const outcome = Array.isArray(rpcRows) ? rpcRows[0]?.outcome : rpcRows?.outcome;
    if (outcome === "SELF_DECISION_FORBIDDEN") {
      return NextResponse.json(
        { error: "You cannot approve a Purchase Order that you created." },
        { status: 403 }
      );
    }
    if (outcome === "INVALID_STATUS") {
      return NextResponse.json(
        { error: "This PO has already been decided or is not in SUBMITTED status." },
        { status: 409 }
      );
    }
    if (outcome !== "OK") {
      return NextResponse.json({ error: "Purchase order not found." }, { status: 404 });
    }

    const updated = await fetchPOWithDetails(id);
    logger.info("PO approved", {
      requestId,
      route: "POST /api/pos/[id]/approve",
      userId: user.id,
      poId: id,
    });

    return NextResponse.json(
      updated ? serializePOResponse(updated) : { ok: true },
      { status: 200 }
    );
  } catch (err) {
    logger.error("Unhandled approve error", err, {
      requestId,
      route: "POST /api/pos/[id]/approve",
      userId: user.id,
      poId: id,
    });
    return NextResponse.json(
      { error: "Unable to approve purchase order." },
      { status: 500 }
    );
  }
}
