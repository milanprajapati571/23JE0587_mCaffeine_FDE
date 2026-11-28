import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { canViewPO } from "@/lib/rbac";
import { createSignedPdfUrl } from "@/lib/supabase";
import { fetchPOWithDetails, isValidUuid } from "@/lib/po-service";
import { createRequestId, logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

/**
 * GET /api/pos/[id]/pdf
 * Enforces identical view permissions as GET /api/pos/[id], then generates a
 * short-lived signed URL (120 seconds) for the private Supabase Storage bucket.
 */
export async function GET(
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
    const hydrated = await fetchPOWithDetails(id);
    if (!hydrated) {
      return NextResponse.json({ error: "Purchase order not found." }, { status: 404 });
    }

    const authz = canViewPO(user, hydrated.po);
    if (!authz.allowed) {
      return NextResponse.json({ error: authz.reason }, { status: authz.statusCode });
    }

    if (!hydrated.po.pdf_storage_path) {
      return NextResponse.json(
        { error: "No PDF document is attached to this purchase order." },
        { status: 404 }
      );
    }

    const signedUrl = await createSignedPdfUrl(hydrated.po.pdf_storage_path, 120);
    const { searchParams } = new URL(request.url);
    if (searchParams.get("redirect") === "1") {
      return NextResponse.redirect(signedUrl, 302);
    }

    return NextResponse.json(
      {
        url: signedUrl,
        filename: hydrated.po.pdf_original_filename || "purchase_order.pdf",
        expires_in_seconds: 120,
      },
      { status: 200 }
    );
  } catch (err) {
    logger.error("Failed to generate signed PDF link", err, {
      requestId,
      route: "GET /api/pos/[id]/pdf",
      userId: user.id,
      poId: id,
    });
    return NextResponse.json(
      { error: "Unable to open the attached PDF right now." },
      { status: 500 }
    );
  }
}
