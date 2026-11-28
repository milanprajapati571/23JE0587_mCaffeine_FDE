import { NextResponse } from "next/server";
import { checkDatabaseHealth } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export async function GET() {
  const result = await checkDatabaseHealth();
  const timestamp = new Date().toISOString();

  if (!result.ok) {
    return NextResponse.json(
      {
        status: "error",
        database: "unreachable",
        latency_ms: result.latencyMs,
        timestamp,
      },
      { status: 503 }
    );
  }

  return NextResponse.json(
    {
      status: "ok",
      database: "connected",
      latency_ms: result.latencyMs,
      timestamp,
    },
    { status: 200 }
  );
}
