-- =============================================================================
-- Migration: Cleanup ShamCash Automation (Convert ShamCash to 100% Manual Flow)
-- =============================================================================
-- Safe & idempotent: can be executed repeatedly in Supabase SQL Editor.
-- Removes:
--   1. Trigger: trg_auto_claim_shamcash_on_topup_insert on public.topup_requests
--   2. Functions: process_shamcash_webhook, claim_shamcash_topup, trg_auto_claim_shamcash_on_topup_insert
--   3. Table: public.shamcash_incoming_transfers
--   4. KV keys: shamcash_webhook_secret_cfg, shamcash_webhook_debug_log (and payment_gateways_meta flags)
-- Updates:
--   5. payment_gateways row for 'shamcash' -> manual review & receipt upload required, no verification/KYC badge
-- Note: Syriatel Cash and all other gateways are left untouched.
-- =============================================================================

BEGIN;

-- 1. Drop ShamCash auto-claim trigger on topup_requests if it exists
DROP TRIGGER IF EXISTS trg_auto_claim_shamcash_on_topup_insert ON public.topup_requests;

-- 2. Drop all ShamCash webhook / auto-claim RPC & trigger functions
DO $$
DECLARE
  fn RECORD;
BEGIN
  FOR fn IN
    SELECT n.nspname AS schema_name, p.proname AS func_name, pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'process_shamcash_webhook',
        'claim_shamcash_topup',
        'auto_claim_shamcash_on_topup_insert',
        'trg_auto_claim_shamcash_on_topup_insert',
        'handle_shamcash_topup_insert'
      )
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS %I.%I(%s) CASCADE;', fn.schema_name, fn.func_name, fn.args);
  END LOOP;
END $$;

-- 3. Drop shamcash_incoming_transfers table if it exists
DROP TABLE IF EXISTS public.shamcash_incoming_transfers CASCADE;

-- 4. Remove ShamCash webhook secret & debug log entries from app_kv_store (if present)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'app_kv_store'
  ) THEN
    DELETE FROM public.app_kv_store
    WHERE key IN ('shamcash_webhook_secret_cfg', 'shamcash_webhook_debug_log');

    -- Clear automation/verification-badge flags on shamcash inside payment_gateways_meta if present
    UPDATE public.app_kv_store
    SET value = jsonb_set(
      jsonb_set(
        jsonb_set(
          jsonb_set(
            value,
            '{shamcash,isAutomated}',
            'false'::jsonb,
            true
          ),
          '{shamcash,showInstantBadge}',
          'false'::jsonb,
          true
        ),
        '{shamcash,showVerificationBadge}',
        'false'::jsonb,
        true
      ),
      '{shamcash,requireReceiptUpload}',
      'true'::jsonb,
      true
    )
    WHERE key = 'payment_gateways_meta'
      AND jsonb_typeof(value) = 'object'
      AND value ? 'shamcash';
  END IF;
END $$;

-- 5. Update payment_gateways instructions for shamcash to reflect manual transfer & review
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'payment_gateways'
  ) THEN
    UPDATE public.payment_gateways
    SET instructions_ar = 'قم بالتحويل إلى عنوان محفظة شام كاش أو امسح رمز QR، ثم أدخل رقم عملية التحويل والمبلغ وأرفق صورة إشعار الدفع ليتم التحقق والمراجعة من الإدارة.'
    WHERE LOWER(code) = 'shamcash';
  END IF;
END $$;

COMMIT;
