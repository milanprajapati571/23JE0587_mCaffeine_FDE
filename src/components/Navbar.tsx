"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FileCheck2, LogOut, ShieldCheck } from "lucide-react";
import type { SessionUser } from "@/types/po";

export function Navbar({ user }: { user: SessionUser }) {
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);

  async function handleLogout() {
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
        <Link href="/dashboard" className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-white">
            <FileCheck2 className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight text-slate-900">
              PEP Brands PO Portal
            </div>
            <div className="text-[11px] text-slate-500">
              mCaffeine &amp; HYPHEN Procurement
            </div>
          </div>
        </Link>

        <div className="flex items-center gap-4">
          <Link
            href="/health"
            target="_blank"
            className="hidden items-center gap-1.5 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 sm:inline-flex"
            title="Live database & app health check"
          >
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            System Health
          </Link>

          <div className="flex items-center gap-2 border-l border-slate-200 pl-4">
            <div className="text-right">
              <div className="text-xs font-semibold text-slate-900">
                {user.full_name}
              </div>
              <div className="flex items-center justify-end gap-1">
                <span className="text-[11px] text-slate-500">@{user.username}</span>
                {user.roles.map((role) => (
                  <span
                    key={role}
                    className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      role === "APPROVER"
                        ? "bg-indigo-50 text-indigo-700"
                        : "bg-teal-50 text-teal-700"
                    }`}
                  >
                    {role === "APPROVER" && <ShieldCheck className="h-2.5 w-2.5" />}
                    {role}
                  </span>
                ))}
              </div>
            </div>

            <button
              onClick={handleLogout}
              disabled={signingOut}
              className="ml-1 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              {signingOut ? "Signing out..." : "Sign out"}
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}
