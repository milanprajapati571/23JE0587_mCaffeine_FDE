import { getSupabaseAdmin } from "@/lib/supabase";
import { validatePurchaseOrder } from "@/lib/validation";
import { parseCurrencyToPaise, parsePositiveQuantity, paiseToRupees } from "@/lib/money";
import { parseDateToISO } from "@/lib/date";
import type {
  ActionHistoryRecord,
  LineItemInput,
  LineItemRecord,
  PurchaseOrderRecord,
  ValidationSummary,
} from "@/types/po";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export function isUniqueViolation(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return (
    error.code === "23505" ||
    Boolean(error.message && /duplicate key value violates unique constraint/i.test(error.message))
  );
}

export interface HydratedPO {
  po: PurchaseOrderRecord;
  line_items: LineItemRecord[];
  action_history: ActionHistoryRecord[];
  validation: ValidationSummary;
}

interface RawUserRef {
  username: string;
  full_name: string;
}

export async function fetchPOWithDetails(poId: string): Promise<HydratedPO | null> {
  if (!isValidUuid(poId)) return null;

  const supabase = getSupabaseAdmin();

  const { data: poRow, error: poErr } = await supabase
    .from("purchase_orders")
    .select(
      `
      *,
      creator:users!purchase_orders_created_by_fkey(username, full_name),
      decider:users!purchase_orders_decided_by_fkey(username, full_name)
    `
    )
    .eq("id", poId)
    .maybeSingle();

  if (poErr || !poRow) {
    return null;
  }

  const [{ data: items }, { data: history }] = await Promise.all([
    supabase
      .from("po_line_items")
      .select("*")
      .eq("po_id", poId)
      .order("line_order", { ascending: true }),
    supabase
      .from("po_action_history")
      .select("*")
      .eq("po_id", poId)
      .order("created_at", { ascending: true }),
  ]);

  const creatorRef = poRow.creator as unknown as RawUserRef | null;
  const deciderRef = poRow.decider as unknown as RawUserRef | null;

  const po: PurchaseOrderRecord = {
    id: poRow.id,
    po_number: poRow.po_number,
    po_date: poRow.po_date,
    vendor_name: poRow.vendor_name,
    document_total_paise:
      poRow.document_total_paise !== null ? Number(poRow.document_total_paise) : null,
    calculated_total_paise: Number(poRow.calculated_total_paise ?? 0),
    status: poRow.status,
    extraction_method: poRow.extraction_method,
    extraction_notes: poRow.extraction_notes,
    pdf_storage_path: poRow.pdf_storage_path,
    pdf_original_filename: poRow.pdf_original_filename,
    created_by: poRow.created_by,
    creator_username: creatorRef?.username,
    creator_name: creatorRef?.full_name,
    decided_by: poRow.decided_by,
    decider_username: deciderRef?.username ?? null,
    decider_name: deciderRef?.full_name ?? null,
    decided_at: poRow.decided_at,
    rejection_reason: poRow.rejection_reason,
    created_at: poRow.created_at,
    updated_at: poRow.updated_at,
  };

  const lineItems: LineItemRecord[] = (items || []).map((row, idx) => ({
    id: row.id,
    po_id: row.po_id,
    line_order: Number(row.line_order ?? idx),
    sku: String(row.sku ?? ""),
    description: String(row.description ?? ""),
    quantity: Number(row.quantity ?? 0),
    unit_price_paise: Number(row.unit_price_paise ?? 0),
    line_total_paise: Number(row.line_total_paise ?? 0),
  }));

  const actionHistory: ActionHistoryRecord[] = (history || []).map((row) => ({
    id: row.id,
    po_id: row.po_id,
    action: row.action,
    actor_id: row.actor_id,
    actor_username: row.actor_username,
    actor_name: row.actor_name,
    remark: row.remark,
    created_at: row.created_at,
  }));

  const validation = validatePurchaseOrder({
    po_number: po.po_number,
    po_date: po.po_date,
    vendor_name: po.vendor_name,
    document_total_paise: po.document_total_paise,
    line_items: lineItems,
  });

  return {
    po,
    line_items: lineItems,
    action_history: actionHistory,
    validation,
  };
}

/**
 * Formats hydrated PO into clean API payload including rupee convenience values
 * alongside exact integer-paise storage fields.
 */
export function serializePOResponse(hydrated: HydratedPO) {
  return {
    po: {
      ...hydrated.po,
      document_total: paiseToRupees(hydrated.po.document_total_paise),
      calculated_total: paiseToRupees(hydrated.po.calculated_total_paise),
      totals_match: hydrated.validation.totals_match,
    },
    line_items: hydrated.line_items.map((item) => ({
      ...item,
      unit_price: paiseToRupees(item.unit_price_paise),
      line_total: paiseToRupees(item.line_total_paise),
    })),
    action_history: hydrated.action_history,
    validation: hydrated.validation,
  };
}

/**
 * Normalizes untrusted client JSON payload for PO creation / update.
 */
export function normalizePOFormPayload(body: {
  po_number?: string | null;
  po_date?: string | null;
  vendor_name?: string | null;
  document_total?: string | number | null;
  line_items?: LineItemInput[];
}) {
  const po_number = body.po_number?.trim() ? body.po_number.trim().toUpperCase() : null;
  const po_date = body.po_date?.trim() ? parseDateToISO(body.po_date) : null;
  const vendor_name = body.vendor_name?.trim() || null;
  const document_total_paise =
    body.document_total === "" || body.document_total === null || body.document_total === undefined
      ? null
      : parseCurrencyToPaise(body.document_total);

  const rawItems = Array.isArray(body.line_items) ? body.line_items : [];
  const line_items: LineItemRecord[] = rawItems.map((item, index) => {
    const qty = parsePositiveQuantity(item.quantity);
    const unitPaise = parseCurrencyToPaise(item.unit_price);
    const linePaise = parseCurrencyToPaise(item.line_total);
    return {
      line_order: index,
      sku: String(item.sku ?? "").trim(),
      description: String(item.description ?? "").trim(),
      quantity: qty ?? 0,
      unit_price_paise: unitPaise ?? 0,
      line_total_paise: linePaise ?? 0,
    };
  });

  const calculated_total_paise = line_items.reduce(
    (sum, item) => sum + Math.max(0, item.line_total_paise),
    0
  );

  return {
    po_number,
    po_date,
    po_date_raw: body.po_date ?? "",
    vendor_name,
    document_total_paise,
    calculated_total_paise,
    line_items,
  };
}
