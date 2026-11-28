# AI Collaboration Session Transcript

- **Student:** Milan Prajapati (`23JE0587`)
- **Assignment:** PEP Brands (mCaffeine & HYPHEN) Forward Deployed Engineer (FDE) Technical Assignment
- **Session Topic:** PO Portal Architecture, Core A RBAC, Core B Cloud Infrastructure, Part 1 PDF Parsing & Validation

---

## 1. Problem Breakdown & Initial Prompting

### User Prompt:
> We need to build a live internal tool for PEP Brands (mCaffeine and HYPHEN) replacing their manual spreadsheet and email purchase order process.
> The system must handle:
> 1. Core A: User login with 4 specific roles (`creator1`, `creator2`, `approver1`, `lead1`), strict server-side RBAC, approval workflow (`DRAFT -> SUBMITTED -> APPROVED / REJECTED`), and immutable audit history.
> 2. Core B: Hosted on Vercel with Supabase PostgreSQL, private object storage for PDFs, `/health` endpoint, clean error handling without stack traces, and environment configuration.
> 3. Part 1: Automated extraction of digital PO PDFs (headers, line items, and totals), arithmetic checks within ₹1 tolerance, duplicate detection, and robust classification of garbled/scanned files (`sample_4_garbled.pdf`).

### AI Strategy & Technical Decisions:
1. **Separation of Concerns & Defense in Depth:**
   - Enforce authorization not just in the UI, but strictly on the server:
     - API route level (`src/lib/rbac.ts`)
     - Database level: atomic stored procedures (`submit_po_atomic`, `decide_po_atomic`) with `FOR UPDATE` row locks, preventing race conditions (e.g. concurrent double approvals).
     - Table constraints: `CHECK (decided_by <> created_by)` guaranteeing that even if lead1 tries to approve their own PO directly via curl/Postman, the database aborts the transaction.
2. **Monetary Precision:**
   - Floating-point representations (`120.00 * 100 = 12000`) suffer from binary float rounding issues.
   - All currencies stored in database as `BIGINT` integer paise (`1 INR = 100 paise`).
   - Line-item and PO-level math tolerances evaluated in integer paise (tolerance `100 paise` = `₹1.00`).
3. **Information Disclosure Prevention:**
   - When a creator attempts to access another creator's PO by ID, the API returns `404 Not Found` rather than `403 Forbidden` to prevent PO ID enumeration.
   - When duplicate `po_number` is detected via database unique constraint (`uq_purchase_orders_po_number`), return generic `409 Conflict` without disclosing who created the duplicate or its details.
4. **PDF Extraction & Garbled Detection:**
   - Simple character count checks fail on corrupted font/CMap files like `sample_4_garbled.pdf` (which contains 384 garbage characters).
   - Multi-signal classifier implemented (`src/lib/pdf/readability.ts`):
     - Minimum length threshold
     - ASCII & printable ratio
     - Symbol noise bound (filtering high Latin-1 and currency noise)
     - Domain vocabulary verification (requiring recognizable PO terms)
   - Garbled files cleanly drop into manual entry mode without polluting fields with corrupt text, keeping original file linked.

---

## 2. Iterative Debugging & Corrections

### AI Issue 1: Floating Point Drifts in Total Validation
- *Issue:* Calculating line totals with standard JS numbers occasionally produced differences like `0.000000000001` or off-by-one paise errors.
- *Fix:* Created `src/lib/money.ts` using string-based decimal padding and integer arithmetic. All unit tests updated to verify exact integer paise matching.

### AI Issue 2: Concurrent Approval Race Condition
- *Issue:* If two finance managers click "Approve" simultaneously, both might read `status = 'SUBMITTED'` and execute updates.
- *Fix:* Implemented `decide_po_atomic` in PostgreSQL with row-level `FOR UPDATE` lock and conditional `WHERE status = 'SUBMITTED'`, returning conflict status if already decided.

### AI Issue 3: Multi-line SKU Descriptions in Table Parsing
- *Issue:* In `sample_1_digital.pdf`, item `MC-027` wraps its description across two lines (`Coffee Body Scrub with Arabica Extract` on line 1, `and Walnut Shell 250g` on line 2).
- *Fix:* Enhanced the parser in `src/lib/pdf/parser.ts` to look ahead for continuation lines lacking SKU and numbers, joining them into the parent line item description before verifying table columns.

---

## 3. Verification & Validation Results

- **Unit & Integration Tests:** 31 tests passed in `vitest`.
- **Production Compilation:** Next.js 15 build succeeded with static page generation and zero lint/type errors.
- **Seeding:** All 4 role-based accounts seeded into Supabase with encrypted bcrypt passwords.
