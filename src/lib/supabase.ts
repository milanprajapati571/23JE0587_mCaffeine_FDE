import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";

let cachedClient: SupabaseClient | null = null;

export function getStorageBucketName(): string {
  return process.env.SUPABASE_STORAGE_BUCKET?.trim() || "po-pdfs";
}

export function getSupabaseAdmin(): SupabaseClient {
  if (cachedClient) return cachedClient;

  const url = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    throw new Error(
      "Database configuration missing: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set."
    );
  }

  cachedClient = createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  return cachedClient;
}

export async function checkDatabaseHealth(): Promise<{
  ok: boolean;
  latencyMs: number;
  error?: string;
}> {
  const started = Date.now();
  try {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase
      .from("users")
      .select("id", { head: true, count: "exact" })
      .limit(1);

    const latencyMs = Date.now() - started;
    if (error) {
      logger.error("Health check database query failed", error, {
        route: "/health",
      });
      return { ok: false, latencyMs, error: "Database query failed" };
    }
    return { ok: true, latencyMs };
  } catch (err) {
    const latencyMs = Date.now() - started;
    logger.error("Health check exception", err, { route: "/health" });
    return { ok: false, latencyMs, error: "Database unreachable" };
  }
}

export function sanitizeFilename(name: string): string {
  return name
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/_+/g, "_")
    .slice(0, 100);
}

export async function uploadPdfToStorage(
  userId: string,
  originalFilename: string,
  buffer: Buffer
): Promise<string> {
  const supabase = getSupabaseAdmin();
  const bucket = getStorageBucketName();
  const safeName = sanitizeFilename(originalFilename || "purchase_order.pdf");
  const storagePath = `${userId}/${Date.now()}_${safeName}`;

  const { error } = await supabase.storage.from(bucket).upload(storagePath, buffer, {
    contentType: "application/pdf",
    upsert: false,
  });

  if (error) {
    logger.error("Failed to upload PDF to Supabase Storage", error, {
      userId,
      storagePath,
    });
    throw new Error("Could not store uploaded PDF file.");
  }

  return storagePath;
}

export async function deletePdfFromStorage(storagePath: string | null): Promise<void> {
  if (!storagePath) return;
  try {
    const supabase = getSupabaseAdmin();
    const bucket = getStorageBucketName();
    await supabase.storage.from(bucket).remove([storagePath]);
  } catch (err) {
    logger.warn("Best-effort PDF cleanup failed", {
      storagePath,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function createSignedPdfUrl(
  storagePath: string,
  expiresInSeconds = 120
): Promise<string> {
  const supabase = getSupabaseAdmin();
  const bucket = getStorageBucketName();
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(storagePath, expiresInSeconds);

  if (error || !data?.signedUrl) {
    logger.error("Failed to generate signed PDF URL", error, { storagePath });
    throw new Error("Could not generate secure PDF link.");
  }

  return data.signedUrl;
}
