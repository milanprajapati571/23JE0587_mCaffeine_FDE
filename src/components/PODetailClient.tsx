"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Calculator,
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  Loader2,
  Lock,
  Plus,
  Save,
  Send,
  ShieldAlert,
  ThumbsDown,
  ThumbsUp,
  Trash2,
} from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { ExtractionBadge, StatusBadge } from "@/components/StatusBadge";
import {
  calculateLineTotalPaise,
  formatPaiseToINR,
  paiseToInputString,
  parseCurrencyToPaise,
  parsePositiveQuantity,
} from "@/lib/money";
import { formatISOToDisplay, formatTimestampIST } from "@/lib/date";
import type {
  ActionHistoryRecord,
  FieldValidationIssue,
  PurchaseOrderRecord,
  SessionUser,
  ValidationSummary,
} from "@/types/po";

interface EditableLineItem {
  sku: string;
  description: string;
  quantity: string;
  unit_price: string;
  line_total: string;
}

interface PODetailPayload {
  po: PurchaseOrderRecord;
  line_items: Array<{
    sku: string;
    description: string;
    quantity: number;
    unit_price_paise: number;
    line_total_paise: number;
  }>;
  action_history: ActionHistoryRecord[];
  validation: ValidationSummary;
}

export function PODetailClient({
  user,
  poId,
}: {
  user: SessionUser;
  poId: string;
}) {
  const router = useRouter();
  const [data, setData] = useState<PODetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Editable form state
  const [poNumber, setPoNumber] = useState("");
  const [poDate, setPoDate] = useState("");
  const [vendorName, setVendorName] = useState("");
  const [documentTotal, setDocumentTotal] = useState("");
  const [lineItems, setLineItems] = useState<EditableLineItem[]>([]);

  // Action states
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [openingPdf, setOpeningPdf] = useState(false);
  const [approveNote, setApproveNote] = useState("");
  const [rejectReason, setRejectReason] = useState("");
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const hydrateForm = useCallback((payload: PODetailPayload) => {
    setData(payload);
    setPoNumber(payload.po.po_number || "");
    setPoDate(payload.po.po_date || "");
    setVendorName(payload.po.vendor_name || "");
    setDocumentTotal(paiseToInputString(payload.po.document_total_paise));
    setLineItems(
      payload.line_items.map((item) => ({
        sku: item.sku,
        description: item.description,
        quantity: String(item.quantity || ""),
        unit_price: paiseToInputString(item.unit_price_paise),
        line_total: paiseToInputString(item.line_total_paise),
      }))
    );
  }, []);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/pos/${poId}`, { cache: "no-store" });
      const payload = (await res.json()) as PODetailPayload & { error?: string };
      if (!res.ok) {
        setLoadError(payload.error || "Unable to load purchase order.");
        return;
      }
      hydrateForm(payload);
    } catch {
      setLoadError("Network error while loading purchase order.");
    } finally {
      setLoading(false);
    }
  }, [poId, hydrateForm]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50">
        <Navbar user={user} />
        <div className="mx-auto flex max-w-5xl items-center justify-center py-24 text-slate-500">
          <Loader2 className="mr-2 h-5 w-5 animate-spin" />
          Loading Purchase Order...
        </div>
      </div>
    );
  }

  if (loadError || !data) {
    return (
      <div className="min-h-screen bg-slate-50">
        <Navbar user={user} />
        <main className="mx-auto max-w-3xl px-4 py-12">
          <div className="rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm">
            <AlertCircle className="mx-auto h-10 w-10 text-rose-500" />
            <h1 className="mt-3 text-lg font-bold text-slate-900">
              {loadError || "Purchase order not found"}
            </h1>
            <Link
              href="/dashboard"
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Dashboard
            </Link>
          </div>
        </main>
      </div>
    );
  }

  const { po, validation, action_history } = data;
  const isOwner = po.created_by === user.id;
  const isApprover = user.roles.includes("APPROVER");
  const isCreator = user.roles.includes("CREATOR");
  const canEdit =
    isOwner && isCreator && (po.status === "DRAFT" || po.status === "REJECTED");
  const canDecide = isApprover && !isOwner && po.status === "SUBMITTED";
  const isSelfSubmitted = isApprover && isOwner && po.status === "SUBMITTED";

  // Helper to check if a specific field has a validation issue
  const fieldIssuesMap = new Map<string, FieldValidationIssue[]>();
  for (const issue of validation.issues) {
    const list = fieldIssuesMap.get(issue.field) || [];
    list.push(issue);
    fieldIssuesMap.set(issue.field, list);
  }

  const hasIssue = (field: string) => fieldIssuesMap.has(field);
  const getIssueMsg = (field: string) =>
    fieldIssuesMap
      .get(field)
      ?.map((i) => i.message)
      .join(" ");

  // Live preview of sum of line totals in integer paise
  const liveSumPaise = lineItems.reduce((acc, item) => {
    const p = parseCurrencyToPaise(item.line_total);
    return acc + (p ?? 0);
  }, 0);

  function updateLineItem(
    index: number,
    key: keyof EditableLineItem,
    value: string
  ) {
    setLineItems((prev) =>
      prev.map((row, idx) => (idx === index ? { ...row, [key]: value } : row))
    );
  }

  function recalculateRowTotal(index: number) {
    setLineItems((prev) =>
      prev.map((row, idx) => {
        if (idx !== index) return row;
        const qty = parsePositiveQuantity(row.quantity);
        const unitPaise = parseCurrencyToPaise(row.unit_price);
        if (qty !== null && unitPaise !== null) {
          const calc = calculateLineTotalPaise(qty, unitPaise);
          return { ...row, line_total: paiseToInputString(calc) };
        }
        return row;
      })
    );
  }

  function addLineItem() {
    setLineItems((prev) => [
      ...prev,
      { sku: "", description: "", quantity: "", unit_price: "", line_total: "" },
    ]);
  }

  function removeLineItem(index: number) {
    setLineItems((prev) => prev.filter((_, idx) => idx !== index));
  }

  async function saveDraft(): Promise<boolean> {
    setFeedback(null);
    setSaving(true);
    try {
      const res = await fetch(`/api/pos/${poId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          po_number: poNumber,
          po_date: poDate,
          vendor_name: vendorName,
          document_total: documentTotal,
          line_items: lineItems,
        }),
      });
      const payload = (await res.json()) as PODetailPayload & { error?: string };
      if (!res.ok) {
        setFeedback({
          type: "error",
          message: payload.error || "Could not save changes.",
        });
        return false;
      }
      hydrateForm(payload);
      setFeedback({ type: "success", message: "Draft saved and re-checked by server." });
      return true;
    } catch {
      setFeedback({ type: "error", message: "Network error while saving draft." });
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveAndSubmit() {
    setFeedback(null);
    setSubmitting(true);
    try {
      const saved = await saveDraft();
      if (!saved) return;

      const res = await fetch(`/api/pos/${poId}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const payload = (await res.json()) as PODetailPayload & {
        error?: string;
        validation?: ValidationSummary;
      };
      if (!res.ok) {
        if (payload.validation && data) {
          setData({ ...data, validation: payload.validation });
        }
        setFeedback({
          type: "error",
          message:
            payload.error ||
            "Submission blocked. Fix the highlighted fields and try again.",
        });
        return;
      }
      hydrateForm(payload);
      setFeedback({
        type: "success",
        message: "Purchase Order submitted for Finance approval.",
      });
    } catch {
      setFeedback({ type: "error", message: "Network error while submitting PO." });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleApprove() {
    setFeedback(null);
    setDeciding(true);
    try {
      const res = await fetch(`/api/pos/${poId}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ remark: approveNote }),
      });
      const payload = (await res.json()) as PODetailPayload & { error?: string };
      if (!res.ok) {
        setFeedback({
          type: "error",
          message: payload.error || "Could not approve PO.",
        });
        return;
      }
      hydrateForm(payload);
      setApproveNote("");
      setFeedback({ type: "success", message: "Purchase Order approved." });
    } catch {
      setFeedback({ type: "error", message: "Network error while approving PO." });
    } finally {
      setDeciding(false);
    }
  }

  async function handleReject() {
    if (!rejectReason.trim()) {
      setFeedback({
        type: "error",
        message: "Please enter a rejection reason before rejecting.",
      });
      return;
    }
    setFeedback(null);
    setDeciding(true);
    try {
      const res = await fetch(`/api/pos/${poId}/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: rejectReason }),
      });
      const payload = (await res.json()) as PODetailPayload & { error?: string };
      if (!res.ok) {
        setFeedback({
          type: "error",
          message: payload.error || "Could not reject PO.",
        });
        return;
      }
      hydrateForm(payload);
      setRejectReason("");
      setFeedback({
        type: "success",
        message: "Purchase Order rejected and returned to the creator.",
      });
    } catch {
      setFeedback({ type: "error", message: "Network error while rejecting PO." });
    } finally {
      setDeciding(false);
    }
  }

  async function handleOpenPdf() {
    setOpeningPdf(true);
    try {
      const res = await fetch(`/api/pos/${poId}/pdf`);
      const payload = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !payload.url) {
        setFeedback({
          type: "error",
          message: payload.error || "Could not open original PDF.",
        });
        return;
      }
      window.open(payload.url, "_blank", "noopener,noreferrer");
    } catch {
      setFeedback({ type: "error", message: "Network error opening PDF." });
    } finally {
      setOpeningPdf(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 pb-16">
      <Navbar user={user} />

      <main className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6">
        {/* Top Breadcrumb & Actions */}
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3">
            <Link
              href="/dashboard"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-bold text-slate-900">
                  {po.po_number || "Untitled Draft PO"}
                </h1>
                <StatusBadge status={po.status} />
                <ExtractionBadge method={po.extraction_method} />
              </div>
              <p className="text-xs text-slate-500">
                Created by {po.creator_name || po.creator_username} (@
                {po.creator_username}) ·{" "}
                {po.po_date ? `PO Date: ${formatISOToDisplay(po.po_date)}` : "Date not set"}
              </p>
            </div>
          </div>

          {po.pdf_storage_path && (
            <button
              type="button"
              onClick={handleOpenPdf}
              disabled={openingPdf}
              className="inline-flex items-center gap-1.5 self-start rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 shadow-sm hover:bg-slate-50 disabled:opacity-50 sm:self-auto"
            >
              {openingPdf ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ExternalLink className="h-3.5 w-3.5" />
              )}
              Open Original PDF
            </button>
          )}
        </div>

        {/* Feedback Alert */}
        {feedback && (
          <div
            className={`flex items-start gap-2.5 rounded-xl border p-3.5 text-sm ${
              feedback.type === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-rose-200 bg-rose-50 text-rose-900"
            }`}
          >
            {feedback.type === "success" ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
        )}

        {/* Unreadable / Garbled PDF Banner */}
        {po.extraction_notes && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
            <div>
              <div className="font-semibold">PDF Extraction Notice</div>
              <p className="mt-0.5 text-xs leading-relaxed">{po.extraction_notes}</p>
            </div>
          </div>
        )}

        {/* Rejection Reason Banner */}
        {po.status === "REJECTED" && po.rejection_reason && (
          <div className="flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-950">
            <ThumbsDown className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
            <div>
              <div className="font-semibold">
                Rejected by {po.decider_name || po.decider_username || "Finance"}
              </div>
              <p className="mt-0.5 text-sm">{po.rejection_reason}</p>
              {canEdit && (
                <p className="mt-1 text-xs text-rose-700">
                  Fix the details below and click &quot;Resubmit for Approval&quot; on this same PO.
                </p>
              )}
            </div>
          </div>
        )}

        {/* Locked Notice */}
        {(po.status === "SUBMITTED" || po.status === "APPROVED") && (
          <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-100/80 px-4 py-2.5 text-xs font-medium text-slate-700">
            <Lock className="h-3.5 w-3.5" />
            {po.status === "APPROVED"
              ? `This PO was approved by ${po.decider_name || po.decider_username || "Finance"} and is permanently locked.`
              : "This PO is awaiting Finance review and is locked from edits."}
          </div>
        )}

        {/* Self-Approval Guard Explanation for Dual-Role lead1 */}
        {isSelfSubmitted && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <span className="font-semibold">Self-approval disabled:</span> You
              created this Purchase Order, so server-side separation-of-duties rules
              prevent you from approving or rejecting it. Another Approver must
              decide it.
            </div>
          </div>
        )}

        {/* Validation Summary Panel */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold uppercase tracking-wide text-slate-700">
              Server Verification Checks
            </h2>
            {validation.valid ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Ready to submit
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700">
                <AlertCircle className="h-3.5 w-3.5" />
                {validation.issues.length}{" "}
                {validation.issues.length === 1 ? "issue" : "issues"} blocking submit
              </span>
            )}
          </div>

          {validation.warnings.length > 0 && (
            <div className="mt-3 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
              {validation.warnings.join(" · ")}
            </div>
          )}

          {validation.issues.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {validation.issues.map((issue, i) => (
                <li
                  key={`${issue.field}-${i}`}
                  className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs text-rose-900"
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                  <span>{issue.message}</span>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-4 grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 sm:grid-cols-3">
            <div className="rounded-lg bg-slate-50 px-3 py-2">
              <div className="text-[11px] font-medium text-slate-500">
                Document PO Total
              </div>
              <div className="font-mono text-sm font-bold text-slate-900">
                {formatPaiseToINR(
                  canEdit
                    ? parseCurrencyToPaise(documentTotal)
                    : po.document_total_paise
                )}
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 px-3 py-2">
              <div className="text-[11px] font-medium text-slate-500">
                Calculated Sum of Lines
              </div>
              <div className="font-mono text-sm font-bold text-slate-900">
                {lineItems.length > 0
                  ? formatPaiseToINR(liveSumPaise)
                  : "Line items not checked"}
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 px-3 py-2">
              <div className="text-[11px] font-medium text-slate-500">
                Totals Match (±₹1)
              </div>
              <div className="text-sm font-bold">
                {!validation.line_items_checked ? (
                  <span className="text-amber-700">Line items not checked</span>
                ) : validation.totals_match ? (
                  <span className="text-emerald-700">Matched</span>
                ) : (
                  <span className="text-rose-700">Mismatch detected</span>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* PO Header & Line Items Form */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900">
              Purchase Order Details
            </h2>
            {canEdit && lineItems.length > 0 && (
              <button
                type="button"
                onClick={() => setDocumentTotal(paiseToInputString(liveSumPaise))}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <Calculator className="h-3.5 w-3.5" />
                Set PO Total to Sum ({formatPaiseToINR(liveSumPaise)})
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {/* PO Number */}
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                PO Number *
              </label>
              {canEdit ? (
                <input
                  type="text"
                  value={poNumber}
                  onChange={(e) => setPoNumber(e.target.value)}
                  placeholder="PO-2026-001"
                  className={`w-full rounded-lg border px-3 py-2 font-mono text-sm focus:outline-none ${
                    hasIssue("po_number")
                      ? "border-rose-500 bg-rose-50/50 text-rose-900 focus:ring-1 focus:ring-rose-500"
                      : "border-slate-300 bg-white focus:border-slate-900"
                  }`}
                />
              ) : (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm font-semibold text-slate-900">
                  {po.po_number || "—"}
                </div>
              )}
              {hasIssue("po_number") && (
                <p className="mt-1 text-[11px] font-medium text-rose-700">
                  {getIssueMsg("po_number")}
                </p>
              )}
            </div>

            {/* PO Date */}
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                PO Date * {poDate ? `(${formatISOToDisplay(poDate)})` : ""}
              </label>
              {canEdit ? (
                <input
                  type="date"
                  value={poDate}
                  onChange={(e) => setPoDate(e.target.value)}
                  className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none ${
                    hasIssue("po_date")
                      ? "border-rose-500 bg-rose-50/50 text-rose-900 focus:ring-1 focus:ring-rose-500"
                      : "border-slate-300 bg-white focus:border-slate-900"
                  }`}
                />
              ) : (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900">
                  {formatISOToDisplay(po.po_date)}
                </div>
              )}
              {hasIssue("po_date") && (
                <p className="mt-1 text-[11px] font-medium text-rose-700">
                  {getIssueMsg("po_date")}
                </p>
              )}
            </div>

            {/* Vendor Name */}
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                Vendor Name *
              </label>
              {canEdit ? (
                <input
                  type="text"
                  value={vendorName}
                  onChange={(e) => setVendorName(e.target.value)}
                  placeholder="ABC Industries"
                  className={`w-full rounded-lg border px-3 py-2 text-sm focus:outline-none ${
                    hasIssue("vendor_name")
                      ? "border-rose-500 bg-rose-50/50 text-rose-900 focus:ring-1 focus:ring-rose-500"
                      : "border-slate-300 bg-white focus:border-slate-900"
                  }`}
                />
              ) : (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900">
                  {po.vendor_name || "—"}
                </div>
              )}
              {hasIssue("vendor_name") && (
                <p className="mt-1 text-[11px] font-medium text-rose-700">
                  {getIssueMsg("vendor_name")}
                </p>
              )}
            </div>

            {/* Document PO Total */}
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                PO Total (₹) *
              </label>
              {canEdit ? (
                <input
                  type="text"
                  value={documentTotal}
                  onChange={(e) => setDocumentTotal(e.target.value)}
                  placeholder="124500.00"
                  className={`w-full rounded-lg border px-3 py-2 font-mono text-sm focus:outline-none ${
                    hasIssue("document_total")
                      ? "border-rose-500 bg-rose-50/50 text-rose-900 focus:ring-1 focus:ring-rose-500"
                      : "border-slate-300 bg-white focus:border-slate-900"
                  }`}
                />
              ) : (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm font-bold text-slate-900">
                  {formatPaiseToINR(po.document_total_paise)}
                </div>
              )}
              {hasIssue("document_total") && (
                <p className="mt-1 text-[11px] font-medium text-rose-700">
                  {getIssueMsg("document_total")}
                </p>
              )}
            </div>
          </div>

          {/* Line Items Table */}
          <div className="mt-6">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-800">
                Line Items ({lineItems.length})
              </h3>
              {canEdit && (
                <button
                  type="button"
                  onClick={addLineItem}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Row
                </button>
              )}
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                <thead className="bg-slate-50 font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-2.5 w-28">SKU</th>
                    <th className="px-3 py-2.5">Description</th>
                    <th className="px-3 py-2.5 w-24 text-right">Qty</th>
                    <th className="px-3 py-2.5 w-32 text-right">Unit Price (₹)</th>
                    <th className="px-3 py-2.5 w-36 text-right">Line Total (₹)</th>
                    {canEdit && <th className="px-3 py-2.5 w-20 text-right">Row</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {lineItems.length === 0 ? (
                    <tr>
                      <td
                        colSpan={canEdit ? 6 : 5}
                        className="px-4 py-6 text-center text-slate-500"
                      >
                        No line items yet.{" "}
                        {canEdit
                          ? 'Click "Add Row" to enter line items (otherwise "Line items not checked" will be flagged).'
                          : "Line items not checked."}
                      </td>
                    </tr>
                  ) : (
                    lineItems.map((item, idx) => {
                      const qtyErr = hasIssue(`line_items.${idx}.quantity`);
                      const priceErr = hasIssue(`line_items.${idx}.unit_price`);
                      const totalErr = hasIssue(`line_items.${idx}.line_total`);

                      return (
                        <tr key={idx} className="align-top">
                          <td className="px-3 py-2">
                            {canEdit ? (
                              <input
                                type="text"
                                value={item.sku}
                                onChange={(e) =>
                                  updateLineItem(idx, "sku", e.target.value)
                                }
                                placeholder="MC-001"
                                className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono text-xs focus:border-slate-900 focus:outline-none"
                              />
                            ) : (
                              <span className="font-mono font-semibold text-slate-900">
                                {item.sku || "—"}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            {canEdit ? (
                              <input
                                type="text"
                                value={item.description}
                                onChange={(e) =>
                                  updateLineItem(idx, "description", e.target.value)
                                }
                                placeholder="Product description"
                                className="w-full rounded border border-slate-300 px-2 py-1.5 text-xs focus:border-slate-900 focus:outline-none"
                              />
                            ) : (
                              <span className="text-slate-800">{item.description}</span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {canEdit ? (
                              <input
                                type="text"
                                value={item.quantity}
                                onChange={(e) =>
                                  updateLineItem(idx, "quantity", e.target.value)
                                }
                                className={`w-full rounded border px-2 py-1.5 text-right font-mono text-xs focus:outline-none ${
                                  qtyErr
                                    ? "border-rose-500 bg-rose-50 text-rose-900"
                                    : "border-slate-300 focus:border-slate-900"
                                }`}
                              />
                            ) : (
                              <span className="font-mono text-slate-900">
                                {item.quantity}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {canEdit ? (
                              <input
                                type="text"
                                value={item.unit_price}
                                onChange={(e) =>
                                  updateLineItem(idx, "unit_price", e.target.value)
                                }
                                className={`w-full rounded border px-2 py-1.5 text-right font-mono text-xs focus:outline-none ${
                                  priceErr
                                    ? "border-rose-500 bg-rose-50 text-rose-900"
                                    : "border-slate-300 focus:border-slate-900"
                                }`}
                              />
                            ) : (
                              <span className="font-mono text-slate-900">
                                {formatPaiseToINR(parseCurrencyToPaise(item.unit_price))}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {canEdit ? (
                              <div>
                                <input
                                  type="text"
                                  value={item.line_total}
                                  onChange={(e) =>
                                    updateLineItem(idx, "line_total", e.target.value)
                                  }
                                  className={`w-full rounded border px-2 py-1.5 text-right font-mono text-xs focus:outline-none ${
                                    totalErr
                                      ? "border-rose-500 bg-rose-50 text-rose-900"
                                      : "border-slate-300 focus:border-slate-900"
                                  }`}
                                />
                                {totalErr && (
                                  <div className="mt-0.5 text-[10px] text-rose-700">
                                    Check qty × price
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="font-mono font-semibold text-slate-900">
                                {formatPaiseToINR(parseCurrencyToPaise(item.line_total))}
                              </span>
                            )}
                          </td>
                          {canEdit && (
                            <td className="px-3 py-2 text-right">
                              <div className="flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => recalculateRowTotal(idx)}
                                  title="Recalculate Qty × Unit Price"
                                  className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                                >
                                  <Calculator className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => removeLineItem(idx)}
                                  title="Remove row"
                                  className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Creator Save / Submit Bar */}
          {canEdit && (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
              <div>
                {po.status === "DRAFT" && (
                  <button
                    type="button"
                    onClick={async () => {
                      const label = po.po_number || "this untitled draft";
                      if (
                        !window.confirm(
                          `Delete draft PO (${label})? This will also remove its attached PDF.`
                        )
                      ) {
                        return;
                      }
                      setFeedback(null);
                      setDeleting(true);
                      try {
                        const res = await fetch(`/api/pos/${poId}`, { method: "DELETE" });
                        const payload = (await res.json()) as { error?: string };
                        if (!res.ok) {
                          setFeedback({
                            type: "error",
                            message: payload.error || "Could not delete draft.",
                          });
                          return;
                        }
                        router.push("/dashboard");
                        router.refresh();
                      } catch {
                        setFeedback({
                          type: "error",
                          message: "Network error while deleting draft.",
                        });
                      } finally {
                        setDeleting(false);
                      }
                    }}
                    disabled={saving || submitting || deleting}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                  >
                    {deleting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                    Delete Draft
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => void saveDraft()}
                  disabled={saving || submitting || deleting}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                >
                  {saving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  Save Draft &amp; Re-check
                </button>

                <button
                  type="button"
                  onClick={() => void handleSaveAndSubmit()}
                  disabled={saving || submitting || deleting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {submitting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  {po.status === "REJECTED"
                    ? "Save & Resubmit for Approval"
                    : "Save & Submit for Approval"}
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Finance Approver Decision Panel */}
        {canDecide && (
          <section className="rounded-2xl border border-indigo-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-bold text-slate-900">
              Finance Manager Decision
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Review the extracted amounts against the attached PDF. Approved POs are
              final; rejected POs return to the creator with your reason.
            </p>

            <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
              {/* Approve Box */}
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4">
                <div className="text-xs font-bold uppercase tracking-wide text-emerald-900">
                  Approve Purchase Order
                </div>
                <input
                  type="text"
                  value={approveNote}
                  onChange={(e) => setApproveNote(e.target.value)}
                  placeholder="Optional approval remark (e.g. Verified against rate card)"
                  className="mt-2.5 w-full rounded-lg border border-emerald-200 bg-white px-3 py-2 text-xs focus:border-emerald-600 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleApprove()}
                  disabled={deciding}
                  className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-800 disabled:opacity-50"
                >
                  {deciding ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ThumbsUp className="h-3.5 w-3.5" />
                  )}
                  Approve PO ({formatPaiseToINR(po.document_total_paise)})
                </button>
              </div>

              {/* Reject Box */}
              <div className="rounded-xl border border-rose-200 bg-rose-50/40 p-4">
                <div className="text-xs font-bold uppercase tracking-wide text-rose-900">
                  Reject Purchase Order (Reason Required)
                </div>
                <textarea
                  rows={2}
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="Explain what needs to be fixed (e.g. Unit price for MC-014 exceeds agreed rate)"
                  className="mt-2.5 w-full rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs focus:border-rose-600 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleReject()}
                  disabled={deciding}
                  className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-rose-700 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-800 disabled:opacity-50"
                >
                  {deciding ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ThumbsDown className="h-3.5 w-3.5" />
                  )}
                  Reject &amp; Return to Creator
                </button>
              </div>
            </div>
          </section>
        )}

        {/* Append-Only Action History */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-slate-600" />
            <h2 className="text-base font-bold text-slate-900">Action History</h2>
            <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              Append-Only Audit Log
            </span>
          </div>

          {action_history.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500">
              No workflow actions recorded yet. History begins when this PO is
              submitted for approval.
            </p>
          ) : (
            <ol className="mt-4 space-y-3 border-l-2 border-slate-200 pl-4">
              {action_history.map((entry) => (
                <li key={entry.id} className="relative">
                  <span
                    className={`absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-white ${
                      entry.action === "APPROVED"
                        ? "bg-emerald-500"
                        : entry.action === "REJECTED"
                          ? "bg-rose-500"
                          : "bg-amber-500"
                    }`}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-900">
                      <span className="uppercase">{entry.action}</span> by{" "}
                      {entry.actor_name} (@{entry.actor_username})
                    </div>
                    <div className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                      <Clock className="h-3 w-3" />
                      {formatTimestampIST(entry.created_at)} IST
                    </div>
                  </div>
                  {entry.remark && (
                    <p className="mt-1 rounded-lg bg-slate-50 px-3 py-1.5 text-xs text-slate-700">
                      {entry.remark}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </section>
      </main>
    </div>
  );
}
