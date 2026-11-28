"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  FileText,
  RefreshCw,
  Trash2,
  XCircle,
} from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { ExtractionBadge, StatusBadge } from "@/components/StatusBadge";
import { UploadPOBox } from "@/components/UploadPOBox";
import { formatPaiseToINR } from "@/lib/money";
import { formatISOToDisplay } from "@/lib/date";
import type { ExtractionMethod, POStatus, SessionUser } from "@/types/po";

interface POListItem {
  id: string;
  po_number: string | null;
  po_date: string | null;
  vendor_name: string | null;
  document_total_paise: number | null;
  calculated_total_paise: number;
  status: POStatus;
  extraction_method: ExtractionMethod;
  created_by: string;
  creator_username: string;
  creator_name: string;
  rejection_reason: string | null;
  created_at: string;
}

export function DashboardClient({ user }: { user: SessionUser }) {
  const isCreator = user.roles.includes("CREATOR");
  const isApprover = user.roles.includes("APPROVER");

  const defaultTab = isApprover && !isCreator ? "queue" : "all";
  const [activeTab, setActiveTab] = useState<"all" | "mine" | "queue">(defaultTab);
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [pos, setPos] = useState<POListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleDeleteDraft(po: POListItem) {
    const label = po.po_number || "this untitled draft";
    if (!window.confirm(`Delete draft PO (${label})? This will also remove its attached PDF.`)) {
      return;
    }
    setError(null);
    setDeletingId(po.id);
    try {
      const res = await fetch(`/api/pos/${po.id}`, { method: "DELETE" });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || "Could not delete draft purchase order.");
        return;
      }
      setPos((prev) => prev.filter((item) => item.id !== po.id));
    } catch {
      setError("Network error while deleting draft.");
    } finally {
      setDeletingId(null);
    }
  }

  const loadPOs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set("scope", activeTab);
      if (statusFilter !== "ALL" && activeTab !== "queue") {
        params.set("status", statusFilter);
      }

      const res = await fetch(`/api/pos?${params.toString()}`, {
        cache: "no-store",
      });
      const data = (await res.json()) as { pos?: POListItem[]; error?: string };
      if (!res.ok) {
        setError(data.error || "Failed to load purchase orders.");
        return;
      }
      setPos(data.pos || []);
    } catch {
      setError("Network error loading purchase orders.");
    } finally {
      setLoading(false);
    }
  }, [activeTab, statusFilter]);

  useEffect(() => {
    void loadPOs();
  }, [loadPOs]);

  const counts = {
    draft: pos.filter((p) => p.status === "DRAFT").length,
    submitted: pos.filter((p) => p.status === "SUBMITTED").length,
    approved: pos.filter((p) => p.status === "APPROVED").length,
    rejected: pos.filter((p) => p.status === "REJECTED").length,
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar user={user} />

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {isApprover && !isCreator
                ? "Finance Approval Queue"
                : isApprover && isCreator
                  ? "Operations & Finance Dashboard"
                  : "My Purchase Orders"}
            </h1>
            <p className="text-sm text-slate-600">
              {isApprover && !isCreator
                ? "Review submitted Purchase Orders, inspect original PDFs, and approve or reject with an audit trail."
                : "Upload vendor PO PDFs, catch total mismatches and duplicates early, and track approval status."}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadPOs()}
            className="inline-flex items-center gap-1.5 self-start rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 sm:self-auto"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              Drafts
              <FileText className="h-4 w-4 text-slate-400" />
            </div>
            <div className="mt-1.5 text-2xl font-bold text-slate-900">{counts.draft}</div>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-amber-800">
              Pending Approval
              <Clock className="h-4 w-4 text-amber-600" />
            </div>
            <div className="mt-1.5 text-2xl font-bold text-amber-900">{counts.submitted}</div>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-emerald-800">
              Approved
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            </div>
            <div className="mt-1.5 text-2xl font-bold text-emerald-900">{counts.approved}</div>
          </div>
          <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-rose-800">
              Rejected
              <XCircle className="h-4 w-4 text-rose-600" />
            </div>
            <div className="mt-1.5 text-2xl font-bold text-rose-900">{counts.rejected}</div>
          </div>
        </div>

        {/* Upload Box for Creators */}
        {isCreator && <UploadPOBox />}

        {/* Filters & Tabs */}
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-col justify-between gap-3 border-b border-slate-200 px-5 py-3.5 sm:flex-row sm:items-center">
            <div className="flex flex-wrap items-center gap-1.5">
              {isApprover && (
                <button
                  type="button"
                  onClick={() => setActiveTab("queue")}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    activeTab === "queue"
                      ? "bg-slate-900 text-white"
                      : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  Pending Approvals
                </button>
              )}
              {isCreator && (
                <button
                  type="button"
                  onClick={() => setActiveTab("mine")}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    activeTab === "mine"
                      ? "bg-slate-900 text-white"
                      : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  My POs
                </button>
              )}
              {isApprover && (
                <button
                  type="button"
                  onClick={() => setActiveTab("all")}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    activeTab === "all"
                      ? "bg-slate-900 text-white"
                      : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  All Visible POs
                </button>
              )}
            </div>

            {activeTab !== "queue" && (
              <div className="flex items-center gap-2">
                <label htmlFor="status-filter" className="text-xs font-medium text-slate-500">
                  Status:
                </label>
                <select
                  id="status-filter"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-slate-900 focus:outline-none"
                >
                  <option value="ALL">All statuses</option>
                  <option value="DRAFT">Draft</option>
                  <option value="SUBMITTED">Submitted</option>
                  <option value="APPROVED">Approved</option>
                  <option value="REJECTED">Rejected</option>
                </select>
              </div>
            )}
          </div>

          {error && (
            <div className="m-5 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
              {error}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">PO Number</th>
                  <th className="px-4 py-3">PO Date</th>
                  <th className="px-4 py-3">Vendor</th>
                  <th className="px-4 py-3 text-right">PO Total</th>
                  <th className="px-4 py-3">Source</th>
                  <th className="px-4 py-3">Created By</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="px-5 py-10 text-center text-sm text-slate-500">
                      Loading purchase orders...
                    </td>
                  </tr>
                ) : pos.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-5 py-10 text-center text-sm text-slate-500">
                      No purchase orders found in this view.
                    </td>
                  </tr>
                ) : (
                  pos.map((po) => {
                    const isOwn = po.created_by === user.id;
                    return (
                      <tr key={po.id} className="transition hover:bg-slate-50/80">
                        <td className="whitespace-nowrap px-5 py-3.5 font-mono text-xs font-semibold text-slate-900">
                          {po.po_number || (
                            <span className="italic text-amber-700">Needs PO #</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-xs text-slate-600">
                          {formatISOToDisplay(po.po_date)}
                        </td>
                        <td className="px-4 py-3.5 text-sm font-medium text-slate-900">
                          {po.vendor_name || (
                            <span className="italic text-slate-400">Unspecified</span>
                          )}
                          {po.status === "REJECTED" && po.rejection_reason && (
                            <div className="mt-0.5 max-w-xs truncate text-[11px] text-rose-700">
                              Rejected: {po.rejection_reason}
                            </div>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-right font-mono text-xs font-semibold text-slate-900">
                          {formatPaiseToINR(po.document_total_paise)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5">
                          <ExtractionBadge method={po.extraction_method} />
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-xs text-slate-600">
                          <div>{po.creator_name || po.creator_username}</div>
                          {isOwn && isApprover && po.status === "SUBMITTED" && (
                            <span className="text-[10px] font-medium text-amber-700">
                              Own PO (cannot self-approve)
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5">
                          <StatusBadge status={po.status} />
                        </td>
                        <td className="whitespace-nowrap px-5 py-3.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <Link
                              href={`/pos/${po.id}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 transition hover:border-slate-400 hover:bg-slate-50"
                            >
                              {isOwn && (po.status === "DRAFT" || po.status === "REJECTED")
                                ? "Review & Edit"
                                : isApprover && !isOwn && po.status === "SUBMITTED"
                                  ? "Decide"
                                  : "View"}
                              <ArrowRight className="h-3 w-3" />
                            </Link>
                            {isOwn && isCreator && po.status === "DRAFT" && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteDraft(po)}
                                disabled={deletingId === po.id}
                                title="Delete unsubmitted draft"
                                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-700 transition hover:border-rose-300 hover:bg-rose-50 disabled:opacity-50"
                              >
                                <Trash2 className="h-3 w-3" />
                                {deletingId === po.id ? "Deleting..." : "Delete"}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </main>
    </div>
  );
}
