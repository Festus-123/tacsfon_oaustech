-- ============================================================
-- TACSFON: CUSTOM BANK TRANSFER PAYMENT & HALF-FARE MIGRATION
-- Run in the Supabase SQL Editor. Safe to run more than once.
--
-- 1. Allows half-fare counts (e.g. 0.5, 1.5, 2.5) in total_people.
-- 2. Adds approval status ('PENDING', 'APPROVED', 'DECLINED') and
--    audit metadata to payment_submissions. Existing rows default to
--    'APPROVED' so Squad and prior registrations stay confirmed.
-- 3. Preserves all Squad tables, functions, and policies intact.
-- ============================================================

BEGIN;

-- 1. Support fractional (half) passenger counts such as 0.5, 1.5, 2.5
ALTER TABLE public.payment_submissions
  ALTER COLUMN total_people TYPE NUMERIC(6, 1) USING total_people::NUMERIC(6, 1);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'payment_transactions'
      AND column_name = 'total_people'
  ) THEN
    ALTER TABLE public.payment_transactions
      ALTER COLUMN total_people TYPE NUMERIC(6, 1) USING total_people::NUMERIC(6, 1);
  END IF;
END $$;

-- 2. Add verification status & metadata to payment_submissions
ALTER TABLE public.payment_submissions
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'APPROVED',
  ADD COLUMN IF NOT EXISTS reference TEXT,
  ADD COLUMN IF NOT EXISTS payer_email TEXT,
  ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'MANUAL',
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS review_note TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'payment_submissions_status_check'
  ) THEN
    ALTER TABLE public.payment_submissions
      ADD CONSTRAINT payment_submissions_status_check
      CHECK (status IN ('PENDING', 'APPROVED', 'DECLINED'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS payment_submissions_status_idx
  ON public.payment_submissions (payment_request_id, status, created_at DESC);

-- 3. Ensure bank detail columns on payment_requests remain nullable for legacy Squad records
ALTER TABLE public.payment_requests ALTER COLUMN bank_name DROP NOT NULL;
ALTER TABLE public.payment_requests ALTER COLUMN account_name DROP NOT NULL;
ALTER TABLE public.payment_requests ALTER COLUMN account_number DROP NOT NULL;

COMMIT;
