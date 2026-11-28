"use client";

import { useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, FileUp, Loader2, PlusCircle } from "lucide-react";

interface UploadErrorState {
  message: string;
  isDuplicate?: boolean;
}

export function UploadPOBox() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [creatingManual, setCreatingManual] = useState(false);
  const [errorState, setErrorState] = useState<UploadErrorState | null>(null);

  async function processFile(file: File) {
    setErrorState(null);

    if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
      setErrorState({ message: "Please select a valid PDF file." });
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setErrorState({ message: "File exceeds the 5 MB limit." });
      return;
    }

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch("/api/pos/upload", {
        method: "POST",
        body: formData,
      });

      const data = (await res.json()) as {
        error?: string;
        code?: string;
        po?: { id: string };
      };

      if (!res.ok) {
        setErrorState({
          message: data.error || "Unable to upload PDF. Please try again.",
          isDuplicate: data.code === "DUPLICATE_PO",
        });
        return;
      }

      if (data.po?.id) {
        router.push(`/pos/${data.po.id}`);
      }
    } catch {
      setErrorState({
        message: "Network error while uploading PDF. Please try again.",
      });
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) void processFile(file);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void processFile(file);
  }

  async function handleCreateManual() {
    setErrorState(null);
    setCreatingManual(true);
    try {
      const res = await fetch("/api/pos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          po_number: "",
          po_date: "",
          vendor_name: "",
          document_total: "",
          line_items: [],
        }),
      });
      const data = (await res.json()) as { error?: string; po?: { id: string } };
      if (!res.ok || !data.po?.id) {
        setErrorState({ message: data.error || "Could not create manual draft." });
        return;
      }
      router.push(`/pos/${data.po.id}`);
    } catch {
      setErrorState({ message: "Network error creating manual draft." });
    } finally {
      setCreatingManual(false);
    }
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            Upload Purchase Order PDF
          </h2>
          <p className="text-xs text-slate-500">
            Digital PDFs are read automatically (header + line items). Unreadable scans open cleanly for manual entry. Max 5 MB.
          </p>
        </div>

        <button
          type="button"
          onClick={handleCreateManual}
          disabled={creatingManual || uploading}
          className="inline-flex items-center gap-1.5 self-start rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 sm:self-auto"
        >
          {creatingManual ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <PlusCircle className="h-3.5 w-3.5" />
          )}
          Enter Manually
        </button>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        onClick={() => !uploading && fileInputRef.current?.click()}
        className={`mt-4 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition ${
          dragging
            ? "border-slate-900 bg-slate-100"
            : "border-slate-300 bg-slate-50 hover:border-slate-400 hover:bg-slate-100/70"
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf,.pdf"
          onChange={handleFileChange}
          className="hidden"
        />

        {uploading ? (
          <div className="flex flex-col items-center gap-2">
            <Loader2 className="h-8 w-8 animate-spin text-slate-700" />
            <div className="text-sm font-semibold text-slate-800">
              Reading PDF &amp; verifying totals...
            </div>
            <div className="text-xs text-slate-500">
              Storing original document securely in private storage
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-slate-700 shadow-sm">
              <FileUp className="h-5 w-5" />
            </div>
            <div className="text-sm font-semibold text-slate-800">
              Drop a PO PDF here, or click to browse
            </div>
            <div className="text-xs text-slate-500">
              Checks required fields, line math, PO totals, and duplicate PO numbers
            </div>
          </div>
        )}
      </div>

      {errorState && (
        <div
          className={`mt-4 flex items-start gap-2.5 rounded-xl border p-3.5 text-sm ${
            errorState.isDuplicate
              ? "border-rose-300 bg-rose-50 text-rose-900"
              : "border-amber-300 bg-amber-50 text-amber-900"
          }`}
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <div className="font-semibold">
              {errorState.isDuplicate ? "Duplicate Purchase Order Blocked" : "Upload Issue"}
            </div>
            <div className="mt-0.5 text-xs">{errorState.message}</div>
          </div>
        </div>
      )}
    </div>
  );
}
