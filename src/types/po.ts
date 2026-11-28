export type UserRole = "CREATOR" | "APPROVER";

export type POStatus = "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED";

export type ExtractionMethod = "text_layer" | "ocr" | "manual";

export type ActionType = "SUBMITTED" | "RESUBMITTED" | "APPROVED" | "REJECTED";

export interface SessionUser {
  id: string;
  username: string;
  email: string;
  full_name: string;
  roles: UserRole[];
}

export interface LineItemRecord {
  id?: string;
  po_id?: string;
  line_order: number;
  sku: string;
  description: string;
  quantity: number;
  unit_price_paise: number;
  line_total_paise: number;
}

export interface LineItemInput {
  sku: string;
  description: string;
  quantity: string | number;
  unit_price: string | number;
  line_total: string | number;
}

export interface ActionHistoryRecord {
  id: string;
  po_id: string;
  action: ActionType;
  actor_id: string;
  actor_username: string;
  actor_name: string;
  remark: string | null;
  created_at: string;
}

export interface PurchaseOrderRecord {
  id: string;
  po_number: string | null;
  po_date: string | null; // ISO YYYY-MM-DD
  vendor_name: string | null;
  document_total_paise: number | null;
  calculated_total_paise: number;
  status: POStatus;
  extraction_method: ExtractionMethod;
  extraction_notes: string | null;
  pdf_storage_path: string | null;
  pdf_original_filename: string | null;
  created_by: string;
  creator_username?: string;
  creator_name?: string;
  decided_by: string | null;
  decider_username?: string | null;
  decider_name?: string | null;
  decided_at: string | null;
  rejection_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface FieldValidationIssue {
  field: string;
  code:
    | "REQUIRED"
    | "INVALID_DATE"
    | "INVALID_NUMBER"
    | "LINE_MATH_MISMATCH"
    | "PO_TOTAL_MISMATCH"
    | "DUPLICATE_PO";
  message: string;
}

export interface ValidationSummary {
  valid: boolean;
  calculated_total_paise: number;
  document_total_paise: number | null;
  totals_match: boolean | null; // null when no line items exist
  line_items_checked: boolean;
  warnings: string[];
  issues: FieldValidationIssue[];
}

export interface ReadabilityResult {
  readable: boolean;
  reason: "ok" | "no_text_layer" | "garbled_text_layer";
  metrics: {
    charCount: number;
    cleanRatio: number;
    alphaNumRatio: number;
    symbolNoiseRatio: number;
    poKeywordHits: number;
  };
}

export interface ParsedPOData {
  po_number: string | null;
  po_date: string | null; // ISO YYYY-MM-DD
  vendor_name: string | null;
  document_total_paise: number | null;
  calculated_total_paise: number;
  line_items: LineItemRecord[];
}

export interface ExtractionResult {
  extraction_method: ExtractionMethod;
  readable: boolean;
  notes: string | null;
  readability: ReadabilityResult;
  parsed: ParsedPOData;
}
