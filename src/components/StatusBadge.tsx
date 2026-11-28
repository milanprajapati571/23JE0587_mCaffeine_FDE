"use client";

import type { ExtractionMethod, POStatus } from "@/types/po";

const STATUS_STYLES: Record<POStatus, string> = {
  DRAFT: "bg-slate-100 text-slate-700 border-slate-300",
  SUBMITTED: "bg-amber-50 text-amber-800 border-amber-300",
  APPROVED: "bg-emerald-50 text-emerald-800 border-emerald-300",
  REJECTED: "bg-rose-50 text-rose-800 border-rose-300",
};

const EXTRACTION_LABELS: Record<ExtractionMethod, { label: string; style: string }> = {
  text_layer: {
    label: "PDF Text Layer",
    style: "bg-sky-50 text-sky-800 border-sky-200",
  },
  ocr: {
    label: "OCR Extracted",
    style: "bg-violet-50 text-violet-800 border-violet-200",
  },
  manual: {
    label: "Manual Entry",
    style: "bg-stone-100 text-stone-700 border-stone-300",
  },
};

export function StatusBadge({ status }: { status: POStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold tracking-wide ${STATUS_STYLES[status]}`}
    >
      {status}
    </span>
  );
}

export function ExtractionBadge({ method }: { method: ExtractionMethod }) {
  const cfg = EXTRACTION_LABELS[method] ?? EXTRACTION_LABELS.manual;
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${cfg.style}`}
    >
      {cfg.label}
    </span>
  );
}
