# PEP Brands Purchase Order (PO) Portal

**Admission Number:** `23JE0587`  
**Full Name:** Milan Prajapati  
**Repository Name:** `23JE0587_mCaffeine_FDE`  
**Live URL:** `<ADD_YOUR_VERCEL_URL_HERE>` *(deploy via Vercel in 3 minutes — instructions below)*

---

## 1. Test Accounts & Roles

All four accounts are seeded via `npm run seed` using `bcryptjs` (cost factor 10) password hashes stored in Supabase PostgreSQL.

| Username | Email | Password | Role(s) | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `creator1` | `creator1@pepbrands.in` | `PepBrands@2026` | `CREATOR` | Uploads, reviews, edits, and submits own POs |
| `creator2` | `creator2@pepbrands.in` | `PepBrands@2026` | `CREATOR` | Verifies creator data isolation (cannot view `creator1`'s POs) |
| `approver1` | `approver1@pepbrands.in` | `PepBrands@2026` | `APPROVER` | Reviews `SUBMITTED` POs across all creators; approves or rejects with reason |
| `lead1` | `lead1@pepbrands.in` | `PepBrands@2026` | `CREATOR`, `APPROVER` | Verifies separation-of-duties (cannot approve/reject own POs) |

*(Users can sign in with either their **username** or **email**. Default password can be overridden via `SEED_DEFAULT_PASSWORD` before running `npm run seed`.)*

---

## 2. Scope Implemented (Core A, Core B & Part 1)

- **Core A (Compulsory — Complete):** Username/email + `bcryptjs` login with signed HTTP-only JWT session cookies (`jose`), strict server-side RBAC & ownership guards, `DRAFT -> SUBMITTED -> APPROVED / REJECTED -> SUBMITTED` workflow with atomic conditional PostgreSQL RPC updates (`decide_po_atomic` / `submit_po_atomic`), and database-enforced append-only action history (`po_action_history` blocks `UPDATE` and `DELETE` via trigger).
- **Core B (Compulsory — Complete):** Next.js App Router + Supabase PostgreSQL (`UNIQUE` constraint on normalized `po_number`, dates stored as `DATE` ISO `YYYY-MM-DD`, money stored as `BIGINT` integer paise), private Supabase Storage bucket (`po-pdfs`) served via authenticated short-lived signed URLs, `/health` endpoint verifying live DB connectivity, structured JSON logs with request IDs, friendly user-facing errors (zero stack traces), and secrets strictly in environment variables.
- **Part 1 (Level 1 & Level 2 — Complete, plus Garbled Detection & Optional OCR Hook):**
  - **Level 1:** Digital PDF upload (max 5 MB, `%PDF-` magic header check), header extraction (`PO Number` / `P.O. #` / `Order No.` / `Purchase Order No.`, `PO Date` / `Order Date` across `DD-MM-YYYY`, `DD/MM/YYYY`, `DD.MM.YYYY`, `DD Mon YYYY`, `Vendor` / `SUPPLIER`), footer total extraction (`₹`, `Rs.`, `INR`, Indian & Western commas), full server-side validation, editable review form highlighting failing fields, and persisted `extraction_method`.
  - **Level 2:** Line-item table extraction (`SKU`, `Description` including wrapped multi-line descriptions like `MC-027`, `Qty`, `Unit Price`, `Line Total`) into an editable table with line-level (`±₹1`) and PO-level (`±₹1`) math verification.
  - **Garbled/Scan Handling & Optional OCR:** `sample_4_garbled.pdf` is accurately detected as having a garbled text layer (never fills garbage into the form) and opens cleanly for manual entry with the original PDF attached. If a free `OCR_SPACE_API_KEY` is configured in `.env`, the extractor automatically runs OCR and parses Template B (`Sr.`, `Item Code`, `Rate (Rs.)`, `Grand Total`) through the exact same server validation pipeline.

---

## 3. Architecture & Request Journey

```mermaid
flowchart LR
    B[Browser / Next.js UI] -->|HTTPS + HTTP-only Cookie| A[Next.js App Router API]
    A -->|Verify JWT & Fetch Roles| DB[(Supabase PostgreSQL)]
    A -->|Parse PDF Text Layer / Checks| P[PDF Extractor & Validator]
    A -->|Upload Original PDF| S[(Supabase Storage: private po-pdfs)]
    A -->|Insert DRAFT / Atomic RPC / Audit Log| DB
    A -->|Signed 120s URL| B
```

### Upload Request Journey (`POST /api/pos/upload`)
1. **Browser:** Creator selects or drops a PDF (client checks `.pdf` and `<= 5 MB`) and sends `multipart/form-data` to `POST /api/pos/upload` with the HTTP-only session cookie.
2. **Auth & Input Guard:** Server authenticates the JWT cookie against `users` (`401` if invalid), verifies `CREATOR` role (`403` if not), checks file size (`<= 5 MB`), and verifies the `%PDF-` magic bytes.
3. **PDF Extraction:** `src/lib/pdf/extractor.ts` extracts text using `pdf-parse` with a custom Y-coordinate visual-row renderer, evaluates text readability (`src/lib/pdf/readability.ts`), and parses header + line items (`src/lib/pdf/parser.ts`) in integer paise. Unreadable or garbled PDFs return empty fields (`extraction_method = 'manual'`) instead of garbage.
4. **Object Storage:** The original PDF bytes are uploaded to the private Supabase Storage bucket `po-pdfs` under `<user_id>/<timestamp>_<filename>`.
5. **Database & Duplicate Guard:** A `DRAFT` row is inserted into `purchase_orders` alongside `po_line_items`. If `po_number` already exists (any creator, any status), PostgreSQL raises unique violation `23505`; the server deletes the newly uploaded storage object and returns `409 Conflict` stating only that the PO number already exists—without revealing the owner or contents.
6. **Response:** On success (`201 Created`), the server returns the hydrated PO, server-computed validation issues (highlighting mismatches such as `sample_2_mismatch.pdf`), and the browser navigates directly to `/pos/[id]`.

---

## 4. Readable vs. Unreadable PDF Detection & OCR Strategy

### How We Distinguish Readable PDFs from Scans & Garbled Layers
Checking `text.length` alone fails on files like `sample_4_garbled.pdf`, which contains 384 characters of corrupted CMap/font glyph noise (`×¸÷ ¿«°×¦¶ ...`). Instead, `src/lib/pdf/readability.ts` combines four signals:
1. **Minimum non-whitespace length:** `< 40` characters -> classified as `no_text_layer` (scanned image PDF).
2. **Clean printable ratio:** Fraction of standard ASCII + `₹` characters must be `>= 0.85`.
3. **Alphanumeric & symbol-noise bounds:** Alphanumeric characters must be `>= 0.45`, and extended Latin-1 symbol/replacement noise (`0xA1–0xBF`, `×`, `÷`, ``) must be `<= 0.10`.
4. **Domain coherence:** At least `2` recognizable PO keywords (`purchase`, `order`, `vendor`, `supplier`, `total`, `amount`, `qty`, `sku`, `date`, `rate`, `inr`, etc.) must appear as whole words.

### OCR Pipeline & Trade-Offs
- **Default behavior (zero external dependencies):** Unreadable PDFs create a clean `manual` draft with an amber banner explaining why auto-fill was skipped, while preserving the attached original PDF.
- **Optional OCR (`src/lib/pdf/ocr.ts`):** When `OCR_SPACE_API_KEY` is provided, unreadable PDFs are sent to OCR.space (`OCREngine=2`, `isTable=true`), re-checked through `assessTextReadability`, parsed with our dual-template parser (handling Template B's `Sr.` column, `Purchase Order No.`, `Order Date`, `SUPPLIER`, and `Grand Total`), and validated by the exact same server math checks (`Qty × Price = Line Total`, `Sum = PO Total`) to catch OCR digit confusions (`0/O`, `1/I/l`, `5/S`, misplaced decimals).
- **Where OCR fails:** Heavy phone tilt/skew, low-resolution shadows, stamps overlapping totals, or handwritten rate corrections. Server-side arithmetic checks catch numerical OCR errors immediately before Finance ever sees the PO.

---

## 5. Authorization Choices (`401` / `403` / `404` / `409`) & Code Locations

| Rule | HTTP Status | Rationale | Enforced In |
| :--- | :---: | :--- | :--- |
| Unauthenticated request | `401` | No valid signed session cookie | `src/lib/auth.ts` (`getSessionUser`) + every route in `src/app/api/pos/**` |
| Creator opens another creator's PO (or Approver opens another's `DRAFT`) | `404` | Chosen over `403` to prevent ID enumeration and avoid leaking whether another creator's PO exists | `src/lib/rbac.ts` (`canViewPO`) -> `GET /api/pos/[id]`, `GET /api/pos/[id]/pdf` |
| Non-Approver tries to approve/reject, or Approver tries to edit PO | `403` | Authenticated user lacks required role/ownership | `src/lib/rbac.ts` (`canEditPO`, `canDecidePO`) -> `PATCH`, `POST /approve`, `POST /reject` |
| `lead1` (Creator+Approver) tries to approve/reject own PO | `403` | Separation of duties enforced in both TS (`canDecidePO`) and Postgres (`decide_po_atomic` + `CHECK (decided_by <> created_by)`) | `src/lib/rbac.ts`, `supabase/migrations/001_initial_schema.sql` |
| Approve/reject non-`SUBMITTED` PO, double approve, edit locked PO, or duplicate `po_number` | `409` | State or uniqueness conflict; atomic conditional `UPDATE ... WHERE status = 'SUBMITTED'` prevents concurrent double-approval | `decide_po_atomic`, `submit_po_atomic`, `uq_purchase_orders_po_number` |
| Rejection with empty/whitespace reason | `400` | Invalid request payload; enforced in route and RPC | `src/app/api/pos/[id]/reject/route.ts` & `decide_po_atomic` |

---

## 6. Running Locally & Deploying

### Local Setup
1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment variables:**
   ```bash
   cp .env.example .env.local
   ```
   Fill in `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET=po-pdfs`, and a random 32-byte `SESSION_SECRET` (`openssl rand -base64 32`).
3. **Run database migration:**
   Open your Supabase project's **SQL Editor**, paste and run `supabase/migrations/001_initial_schema.sql`. This creates all tables, constraints, triggers, atomic RPC functions, and the private `po-pdfs` storage bucket.
4. **Seed the 4 test users:**
   ```bash
   npm run seed
   ```
   *(Optional: run `npm run seed:demo` to also seed 3 non-colliding demo POs `PO-2026-901..903` without colliding with `sample_1_digital.pdf`'s `PO-2026-001`.)*
5. **Start the app & run tests:**
   ```bash
   npm run dev
   npm test
   ```
   Optionally run the automated `curl` security verification script against the running server:
   ```bash
   ./scripts/verify-api.sh http://localhost:3000
   ```

### Deployment (Vercel + Supabase Free Tier)
1. Push this repository to GitHub as `23JE0587_mCaffeine_FDE` (public, no `.env*` files).
2. Import the repo into **Vercel**, add all variables from `.env.example` under **Project Settings -> Environment Variables**, and deploy.
3. Verify `https://<your-app>.vercel.app/health` returns `200 OK` with `"database": "connected"`.
4. **Free-tier note:** Supabase free projects pause after ~7 days of inactivity. If paused, open the Supabase dashboard and click **Restore project** before testing.

---

## 7. Key Decisions, Libraries & Incident Triage

- **Stack & Libraries:** Next.js 15 (App Router), TypeScript, Tailwind CSS, `@supabase/supabase-js`, `bcryptjs`, `jose`, `pdf-parse` (v1.1.1 with custom coordinate-based row reconstruction), `zod`, `lucide-react`, `vitest`. Built from scratch without third-party starter templates.
- **Integer Paise Storage:** All currency amounts are stored in PostgreSQL as `BIGINT` paise (`₹120.00` = `12000`) and computed in integer math to eliminate floating-point rounding drift.
- **Debugging Scenario ("Approve button failing on Monday morning"):**
  1. Hit `GET /health` to check whether the app can reach Supabase Postgres (`503` indicates paused Supabase instance, bad credentials, or network outage).
  2. Inspect Vercel Function Logs filtered by `route: "POST /api/pos/[id]/approve"` and `level: "ERROR"` using the structured JSON logs (`timestamp`, `requestId`, `userId`, `poId`, `errorMessage`).
  3. Verify environment config (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET`) and confirm whether the 12 POs are in `SUBMITTED` state (not `DRAFT` or created by the same approver).

---

## 8. Known Limitations & What I Would Build Next

- **Known Limitations:**
  - Rule-based PDF parsing handles the PEP Brands standard and boxed PO templates (and label/date/currency variations), but highly irregular multi-page vendor layouts without SKU prefixes may require manual line-item adjustment in the review form.
  - Inline OCR is opt-in via `OCR_SPACE_API_KEY`; without it, scans cleanly fall back to manual entry.
  - Multi-currency POs (USD/EUR) are not yet converted—all amounts assume INR.
- **Next Steps:**
  - Add a self-hosted OCR worker (e.g., PaddleOCR / Tesseract on a containerized worker) so sensitive supplier POs never leave PEP Brands' infrastructure.
  - Add vendor master & SKU rate-card lookup to automatically flag price variances against contracted rates before Finance review.
  - Add email/Slack notifications when POs are submitted or rejected, plus CSV/Tally export for approved POs.
