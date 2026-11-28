import "dotenv/config";
import bcrypt from "bcryptjs";
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const BUCKET = process.env.SUPABASE_STORAGE_BUCKET || "po-pdfs";
const DEFAULT_PASSWORD = process.env.SEED_DEFAULT_PASSWORD || "PepBrands@2026";

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment.");
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

interface SeedUser {
  username: string;
  email: string;
  full_name: string;
  roles: ("CREATOR" | "APPROVER")[];
}

const SEED_USERS: SeedUser[] = [
  {
    username: "creator1",
    email: "creator1@pepbrands.in",
    full_name: "Aarav Mehta",
    roles: ["CREATOR"],
  },
  {
    username: "creator2",
    email: "creator2@pepbrands.in",
    full_name: "Priya Sharma",
    roles: ["CREATOR"],
  },
  {
    username: "approver1",
    email: "approver1@pepbrands.in",
    full_name: "Rohan Kapoor",
    roles: ["APPROVER"],
  },
  {
    username: "lead1",
    email: "lead1@pepbrands.in",
    full_name: "Milan Prajapati",
    roles: ["CREATOR", "APPROVER"],
  },
];

// Minimal valid PDF buffer for optional seeded demo POs
function buildMinimalPdf(title: string): Buffer {
  const safeTitle = title.replace(/[()\\]/g, "");
  const content = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length ${46 + safeTitle.length} >> stream
BT /F1 14 Tf 50 760 Td (${safeTitle}) Tj ET
endstream endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000241 00000 n 
0000000360 00000 n 
trailer << /Size 6 /Root 1 0 R >>
startxref
430
%%EOF`;
  return Buffer.from(content, "utf-8");
}

async function ensureStorageBucket() {
  const { data: buckets, error } = await supabase.storage.listBuckets();
  if (error) {
    throw new Error(`Failed to list storage buckets: ${error.message}`);
  }
  const exists = buckets?.some((b) => b.name === BUCKET);
  if (!exists) {
    const { error: createErr } = await supabase.storage.createBucket(BUCKET, {
      public: false,
      fileSizeLimit: 5 * 1024 * 1024,
      allowedMimeTypes: ["application/pdf"],
    });
    if (createErr) {
      throw new Error(`Failed to create bucket '${BUCKET}': ${createErr.message}`);
    }
    console.log(`Created private storage bucket: ${BUCKET}`);
  } else {
    console.log(`Storage bucket '${BUCKET}' already exists.`);
  }
}

async function seedUsers(): Promise<Record<string, { id: string; username: string; full_name: string }>> {
  const passwordHash = await bcrypt.hash(DEFAULT_PASSWORD, 10);
  const map: Record<string, { id: string; username: string; full_name: string }> = {};

  for (const user of SEED_USERS) {
    const { data, error } = await supabase
      .from("users")
      .upsert(
        {
          username: user.username,
          email: user.email,
          full_name: user.full_name,
          password_hash: passwordHash,
          roles: user.roles,
        },
        { onConflict: "username" }
      )
      .select("id, username, full_name")
      .single();

    if (error || !data) {
      throw new Error(`Failed to seed user ${user.username}: ${error?.message}`);
    }
    map[user.username] = data;
    console.log(`Seeded user: ${user.username} (${user.email}) -> [${user.roles.join(", ")}]`);
  }

  return map;
}

async function seedDemoPOs(
  users: Record<string, { id: string; username: string; full_name: string }>
) {
  // Uses PO numbers in the 900 series so sample_1_digital.pdf (PO-2026-001) and
  // sample_2_mismatch.pdf (PO-2026-003) remain free for live testing.
  const demoPOs = [
    {
      po_number: "PO-2026-901",
      po_date: "2026-11-10",
      vendor_name: "Aroma Packaging Pvt. Ltd.",
      status: "SUBMITTED",
      creator: users.creator1,
      items: [
        { sku: "PK-101", description: "200ml Matte Pump Bottle", quantity: 1000, unit_price_paise: 1850, line_total_paise: 1850000 },
        { sku: "PK-204", description: "Outer Mono Carton - mCaffeine", quantity: 1000, unit_price_paise: 620, line_total_paise: 620000 },
      ],
    },
    {
      po_number: "PO-2026-902",
      po_date: "2026-11-12",
      vendor_name: "Deccan Botanicals LLP",
      status: "DRAFT",
      creator: users.creator2,
      items: [
        { sku: "RM-088", description: "Arabica Coffee Extract (kg)", quantity: 50, unit_price_paise: 145000, line_total_paise: 7250000 },
      ],
    },
    {
      po_number: "PO-2026-903",
      po_date: "2026-11-14",
      vendor_name: "Solstice Labels India",
      status: "SUBMITTED",
      creator: users.lead1,
      items: [
        { sku: "LB-501", description: "Waterproof Sunscreen Label 50ml", quantity: 5000, unit_price_paise: 250, line_total_paise: 1250000 },
      ],
    },
  ];

  for (const demo of demoPOs) {
    const totalPaise = demo.items.reduce((acc, item) => acc + item.line_total_paise, 0);
    const storagePath = `${demo.creator.id}/demo_${demo.po_number}.pdf`;
    await supabase.storage.from(BUCKET).upload(storagePath, buildMinimalPdf(`PEP Brands ${demo.po_number}`), {
      contentType: "application/pdf",
      upsert: true,
    });

    const { data: existing } = await supabase
      .from("purchase_orders")
      .select("id")
      .eq("po_number", demo.po_number)
      .maybeSingle();

    if (existing) {
      console.log(`Demo PO ${demo.po_number} already exists, skipping.`);
      continue;
    }

    const { data: po, error: poErr } = await supabase
      .from("purchase_orders")
      .insert({
        po_number: demo.po_number,
        po_date: demo.po_date,
        vendor_name: demo.vendor_name,
        document_total_paise: totalPaise,
        calculated_total_paise: totalPaise,
        status: demo.status,
        extraction_method: "text_layer",
        pdf_storage_path: storagePath,
        pdf_original_filename: `${demo.po_number}.pdf`,
        created_by: demo.creator.id,
      })
      .select("id")
      .single();

    if (poErr || !po) {
      throw new Error(`Failed to insert demo PO ${demo.po_number}: ${poErr?.message}`);
    }

    await supabase.from("po_line_items").insert(
      demo.items.map((item, idx) => ({
        po_id: po.id,
        line_order: idx,
        ...item,
      }))
    );

    if (demo.status === "SUBMITTED") {
      await supabase.from("po_action_history").insert({
        po_id: po.id,
        action: "SUBMITTED",
        actor_id: demo.creator.id,
        actor_username: demo.creator.username,
        actor_name: demo.creator.full_name,
        remark: "Seeded sample submission",
      });
    }

    console.log(`Seeded demo PO: ${demo.po_number} (${demo.status}) by ${demo.creator.username}`);
  }
}

async function main() {
  const withDemoPOs = process.argv.includes("--with-demo-pos");
  await ensureStorageBucket();
  const users = await seedUsers();

  if (withDemoPOs) {
    await seedDemoPOs(users);
  }

  console.log("\nSeed complete.");
  console.log(`Test password for all 4 accounts: ${DEFAULT_PASSWORD}`);
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
