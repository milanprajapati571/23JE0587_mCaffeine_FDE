import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { canSubmitPO } from "@/lib/rbac";
import { getSupabaseAdmin } from "@/lib/supabase";
import {
  fetchPOWithDetails,
  isValidUuid,
  serializePOResponse,
} from "@/lib/po-service";
import { createRequestId, logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

/**
 * POST /api/pos/[id]/submit
 * Re-runs ALL server-side validation checks regardless of what the browser sent.
 * Atomically transitions DRAFT or REJECTED -> SUBMITTED and writes append-only history.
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
      // Empty request body is valid
    }

    const hydrated = await fetchPOWithDetails(id);
    if (!hydrated) {
      return NextResponse.json({ error: "Purchase order not found." }, { status: 404 });
    }

    const authz = canSubmitPO(user, hydrated.po);
    if (!authz.allowed) {
      logger.warn("Unauthorized PO submit blocked", {
        requestId,
        route: "POST /api/pos/[id]/submit",
        userId: user.id,
        poId: id,
        statusCode: authz.statusCode,
      });
      return NextResponse.json({ error: authz.reason }, { status: authz.statusCode });
    }

    // Re-run all server-side validation checks before permitting submission
    if (!hydrated.validation.valid) {
      logger.warn("PO submit blocked due to validation issues", {
        requestId,
        route: "POST /api/pos/[id]/submit",
        userId: user.id,
        poId: id,
        issueCount: hydrated.validation.issues.length,
      });
      return NextResponse.json(
        {
          error: "Please fix the highlighted validation issues before submitting.",
          validation: hydrated.validation,
        },
        { status: 422 }
      );
    }

    const supabase = getSupabaseAdmin();
    const { data: rpcRows, error: rpcErr } = await supabase.rpc("submit_po_atomic", {
      p_po_id: id,
      p_actor_id: user.id,
      p_actor_username: user.username,
      p_actor_name: user.full_name,
      p_remark: remark,
    });

    if (rpcErr) {
      logger.error("Atomic submit RPC failed", rpcErr, {
        requestId,
        route: "POST /api/pos/[id]/submit",
        userId: user.id,
        poId: id,
      });
      return NextResponse.json(
        { error: "Unable to submit purchase order. Please try again." },
        { status: 500 }
      );
    }

    const outcome = Array.isArray(rpcRows) ? rpcRows[0]?.outcome : rpcRows?.outcome;
    if (outcome === "NOT_FOUND") {
      return NextResponse.json({ error: "Purchase order not found." }, { status: 404 });
    }
    if (outcome === "FORBIDDEN") {
      return NextResponse.json(
        { error: "Only the PO creator can submit this purchase order." },
        { status: 403 }
      );
    }
    if (outcome !== "OK") {
      return NextResponse.json(
        { error: "This PO can no longer be submitted in its current status." },
        { status: 409 }
      );
    }

    const updated = await fetchPOWithDetails(id);
    logger.info("PO submitted for approval", {
      requestId,
      route: "POST /api/pos/[id]/submit",
      userId: user.id,
      poId: id,
    });

    return NextResponse.json(
      updated ? serializePOResponse(updated) : { ok: true },
      { status: 200 }
    );
  } catch (err) {
    logger.error("Unhandled submit error", err, {
      requestId,
      route: "POST /api/pos/[id]/submit",
      userId: user.id,
      poId: id,
    });
    return NextResponse.json(
      { error: "Unable to submit purchase order." },
      { status: 500 }
    );
  }
}
