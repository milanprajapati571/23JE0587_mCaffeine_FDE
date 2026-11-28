-- ============================================================================
-- PEP Brands Purchase Order Management Portal - Initial Database Schema
-- Author: Milan Prajapati (23JE0587)
-- Target: Supabase PostgreSQL
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Users table (bcrypt password hashes + multi-role support)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  roles TEXT[] NOT NULL DEFAULT ARRAY['CREATOR']::TEXT[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT users_roles_non_empty CHECK (array_length(roles, 1) >= 1),
  CONSTRAINT users_roles_valid CHECK (roles <@ ARRAY['CREATOR', 'APPROVER']::TEXT[])
);

CREATE INDEX IF NOT EXISTS idx_users_username_lower ON public.users (LOWER(username));
CREATE INDEX IF NOT EXISTS idx_users_email_lower ON public.users (LOWER(email));

-- ----------------------------------------------------------------------------
-- 2. Purchase Orders table
--    - Money stored as BIGINT integer paise (1 INR = 100 paise), NEVER float.
--    - Dates stored as PostgreSQL DATE (ISO YYYY-MM-DD).
--    - PO number normalized uppercase and enforced UNIQUE at database level.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.purchase_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  po_number TEXT,
  po_date DATE,
  vendor_name TEXT,
  document_total_paise BIGINT,
  calculated_total_paise BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'DRAFT',
  extraction_method TEXT NOT NULL DEFAULT 'manual',
  extraction_notes TEXT,
  pdf_storage_path TEXT,
  pdf_original_filename TEXT,
  created_by UUID NOT NULL REFERENCES public.users(id),
  decided_by UUID REFERENCES public.users(id),
  decided_at TIMESTAMPTZ,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT uq_purchase_orders_po_number UNIQUE (po_number),
  CONSTRAINT chk_purchase_orders_status
    CHECK (status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED')),
  CONSTRAINT chk_purchase_orders_extraction_method
    CHECK (extraction_method IN ('text_layer', 'ocr', 'manual')),
  CONSTRAINT chk_purchase_orders_document_total_non_negative
    CHECK (document_total_paise IS NULL OR document_total_paise >= 0),
  CONSTRAINT chk_purchase_orders_calculated_total_non_negative
    CHECK (calculated_total_paise >= 0),
  CONSTRAINT chk_purchase_orders_no_self_decision
    CHECK (decided_by IS NULL OR decided_by <> created_by)
);

-- Normalize po_number on insert/update (trim whitespace, uppercase, empty -> NULL)
CREATE OR REPLACE FUNCTION public.normalize_purchase_order()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.po_number IS NOT NULL THEN
    NEW.po_number := NULLIF(UPPER(BTRIM(NEW.po_number)), '');
  END IF;
  IF NEW.vendor_name IS NOT NULL THEN
    NEW.vendor_name := NULLIF(BTRIM(NEW.vendor_name), '');
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_normalize_purchase_order ON public.purchase_orders;
CREATE TRIGGER trg_normalize_purchase_order
  BEFORE INSERT OR UPDATE ON public.purchase_orders
  FOR EACH ROW
  EXECUTE FUNCTION public.normalize_purchase_order();

CREATE INDEX IF NOT EXISTS idx_purchase_orders_created_by ON public.purchase_orders (created_by);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_status ON public.purchase_orders (status);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_created_at ON public.purchase_orders (created_at DESC);

-- ----------------------------------------------------------------------------
-- 3. PO Line Items table
--    - Money in integer paise (BIGINT), quantity as exact NUMERIC(14,3).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.po_line_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  po_id UUID NOT NULL REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
  line_order INTEGER NOT NULL DEFAULT 0,
  sku TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  quantity NUMERIC(14, 3) NOT NULL DEFAULT 0,
  unit_price_paise BIGINT NOT NULL DEFAULT 0,
  line_total_paise BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_po_line_items_po_id ON public.po_line_items (po_id, line_order);

-- ----------------------------------------------------------------------------
-- 4. Append-only Action History table
--    - Records every SUBMITTED, RESUBMITTED, APPROVED, and REJECTED event.
--    - Protected against UPDATE and DELETE at the database layer via trigger.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.po_action_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  po_id UUID NOT NULL REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  actor_id UUID NOT NULL REFERENCES public.users(id),
  actor_username TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  remark TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_po_action_history_action
    CHECK (action IN ('SUBMITTED', 'RESUBMITTED', 'APPROVED', 'REJECTED'))
);

CREATE INDEX IF NOT EXISTS idx_po_action_history_po_id
  ON public.po_action_history (po_id, created_at ASC);

CREATE OR REPLACE FUNCTION public.prevent_action_history_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'po_action_history is append-only: % is not permitted', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS trg_po_action_history_immutable ON public.po_action_history;
CREATE TRIGGER trg_po_action_history_immutable
  BEFORE UPDATE OR DELETE ON public.po_action_history
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_action_history_mutation();

-- ----------------------------------------------------------------------------
-- 5. Atomic Status Transition RPC Functions (race-condition safe)
-- ----------------------------------------------------------------------------

-- Atomically submit a DRAFT or resubmit a REJECTED PO and write action history.
CREATE OR REPLACE FUNCTION public.submit_po_atomic(
  p_po_id UUID,
  p_actor_id UUID,
  p_actor_username TEXT,
  p_actor_name TEXT,
  p_remark TEXT DEFAULT NULL
)
RETURNS TABLE (
  outcome TEXT,
  po_status TEXT
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_existing RECORD;
  v_action TEXT;
BEGIN
  SELECT id, status, created_by
  INTO v_existing
  FROM public.purchase_orders
  WHERE id = p_po_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'NOT_FOUND'::TEXT, NULL::TEXT;
    RETURN;
  END IF;

  IF v_existing.created_by <> p_actor_id THEN
    RETURN QUERY SELECT 'FORBIDDEN'::TEXT, v_existing.status;
    RETURN;
  END IF;

  IF v_existing.status NOT IN ('DRAFT', 'REJECTED') THEN
    RETURN QUERY SELECT 'INVALID_STATUS'::TEXT, v_existing.status;
    RETURN;
  END IF;

  v_action := CASE WHEN v_existing.status = 'REJECTED' THEN 'RESUBMITTED' ELSE 'SUBMITTED' END;

  UPDATE public.purchase_orders
  SET
    status = 'SUBMITTED',
    rejection_reason = NULL,
    decided_by = NULL,
    decided_at = NULL,
    updated_at = NOW()
  WHERE id = p_po_id
    AND created_by = p_actor_id
    AND status IN ('DRAFT', 'REJECTED');

  INSERT INTO public.po_action_history (po_id, action, actor_id, actor_username, actor_name, remark)
  VALUES (p_po_id, v_action, p_actor_id, p_actor_username, p_actor_name, NULLIF(BTRIM(COALESCE(p_remark, '')), ''));

  RETURN QUERY SELECT 'OK'::TEXT, 'SUBMITTED'::TEXT;
END;
$$;

-- Atomically approve or reject a SUBMITTED PO (conditional update prevents double-approve).
CREATE OR REPLACE FUNCTION public.decide_po_atomic(
  p_po_id UUID,
  p_decision TEXT,
  p_actor_id UUID,
  p_actor_username TEXT,
  p_actor_name TEXT,
  p_reason TEXT DEFAULT NULL
)
RETURNS TABLE (
  outcome TEXT,
  po_status TEXT
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_existing RECORD;
  v_clean_reason TEXT;
  v_updated_count INTEGER;
BEGIN
  IF p_decision NOT IN ('APPROVED', 'REJECTED') THEN
    RETURN QUERY SELECT 'INVALID_DECISION'::TEXT, NULL::TEXT;
    RETURN;
  END IF;

  v_clean_reason := NULLIF(BTRIM(COALESCE(p_reason, '')), '');

  IF p_decision = 'REJECTED' AND v_clean_reason IS NULL THEN
    RETURN QUERY SELECT 'REASON_REQUIRED'::TEXT, NULL::TEXT;
    RETURN;
  END IF;

  SELECT id, status, created_by
  INTO v_existing
  FROM public.purchase_orders
  WHERE id = p_po_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'NOT_FOUND'::TEXT, NULL::TEXT;
    RETURN;
  END IF;

  -- Absolute rule: nobody can approve or reject their own PO
  IF v_existing.created_by = p_actor_id THEN
    RETURN QUERY SELECT 'SELF_DECISION_FORBIDDEN'::TEXT, v_existing.status;
    RETURN;
  END IF;

  -- Atomic conditional update: only SUBMITTED POs can transition
  UPDATE public.purchase_orders
  SET
    status = p_decision,
    decided_by = p_actor_id,
    decided_at = NOW(),
    rejection_reason = CASE WHEN p_decision = 'REJECTED' THEN v_clean_reason ELSE NULL END,
    updated_at = NOW()
  WHERE id = p_po_id
    AND status = 'SUBMITTED'
    AND created_by <> p_actor_id;

  GET DIAGNOSTICS v_updated_count = ROW_COUNT;

  IF v_updated_count = 0 THEN
    RETURN QUERY SELECT 'INVALID_STATUS'::TEXT, v_existing.status;
    RETURN;
  END IF;

  INSERT INTO public.po_action_history (po_id, action, actor_id, actor_username, actor_name, remark)
  VALUES (p_po_id, p_decision, p_actor_id, p_actor_username, p_actor_name, v_clean_reason);

  RETURN QUERY SELECT 'OK'::TEXT, p_decision;
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. Private Storage Bucket for PO PDFs (signed URL access only)
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('po-pdfs', 'po-pdfs', FALSE, 5242880, ARRAY['application/pdf'])
ON CONFLICT (id) DO UPDATE
SET
  public = FALSE,
  file_size_limit = 5242880,
  allowed_mime_types = ARRAY['application/pdf'];
