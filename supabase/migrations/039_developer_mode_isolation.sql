-- Developer Mode isolation:
-- 1. profiles.is_developer marks dedicated developer test accounts.
-- 2. is_demo marks test products, labels, units, slips, bills, logs, and returns
--    so they are visible ONLY to developer accounts and never affect production data.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_developer BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.stock_batches
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.stock_units
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.stock_out_slips
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.bills
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.inventory_logs
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.stock_return_events
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_products_is_demo ON public.products (is_demo);
CREATE INDEX IF NOT EXISTS idx_stock_batches_is_demo ON public.stock_batches (is_demo);
CREATE INDEX IF NOT EXISTS idx_stock_units_is_demo ON public.stock_units (is_demo);
CREATE INDEX IF NOT EXISTS idx_stock_out_slips_is_demo ON public.stock_out_slips (is_demo);
CREATE INDEX IF NOT EXISTS idx_bills_is_demo ON public.bills (is_demo);
CREATE INDEX IF NOT EXISTS idx_inventory_logs_is_demo ON public.inventory_logs (is_demo);

CREATE OR REPLACE FUNCTION public.current_user_is_developer()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT is_developer FROM public.profiles WHERE id = auth.uid()),
    false
  );
$$;

-- Restrictive RLS policies ensure browser/anon-key queries automatically isolate
-- developer test data (is_demo = true) from normal users (is_demo = false).
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'products',
    'stock_batches',
    'stock_units',
    'stock_out_slips',
    'bills',
    'inventory_logs',
    'stock_return_events'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "developer_demo_isolation" ON public.%I;', tbl);
    EXECUTE format(
      'CREATE POLICY "developer_demo_isolation" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (is_demo = public.current_user_is_developer()) WITH CHECK (is_demo = public.current_user_is_developer());',
      tbl
    );
  END LOOP;
END $$;

-- Automatically propagate is_demo from parent product / stock_unit on RPC inserts
CREATE OR REPLACE FUNCTION public.propagate_is_demo_from_product()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.product_id IS NOT NULL THEN
    SELECT COALESCE(is_demo, false)
    INTO NEW.is_demo
    FROM public.products
    WHERE id = NEW.product_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_stock_batches_is_demo ON public.stock_batches;
CREATE TRIGGER trg_stock_batches_is_demo
  BEFORE INSERT ON public.stock_batches
  FOR EACH ROW
  EXECUTE FUNCTION public.propagate_is_demo_from_product();

DROP TRIGGER IF EXISTS trg_stock_units_is_demo ON public.stock_units;
CREATE TRIGGER trg_stock_units_is_demo
  BEFORE INSERT ON public.stock_units
  FOR EACH ROW
  EXECUTE FUNCTION public.propagate_is_demo_from_product();

CREATE OR REPLACE FUNCTION public.propagate_is_demo_for_log()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_demo BOOLEAN := false;
BEGIN
  IF NEW.stock_unit_id IS NOT NULL THEN
    SELECT COALESCE(is_demo, false) INTO v_demo
    FROM public.stock_units WHERE id = NEW.stock_unit_id;
  ELSIF NEW.product_id IS NOT NULL THEN
    SELECT COALESCE(is_demo, false) INTO v_demo
    FROM public.products WHERE id = NEW.product_id;
  END IF;
  NEW.is_demo := COALESCE(v_demo, NEW.is_demo, false);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_inventory_logs_is_demo ON public.inventory_logs;
CREATE TRIGGER trg_inventory_logs_is_demo
  BEFORE INSERT ON public.inventory_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.propagate_is_demo_for_log();

CREATE OR REPLACE FUNCTION public.propagate_is_demo_to_slip()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_demo BOOLEAN := false;
BEGIN
  IF NEW.stock_unit_id IS NOT NULL THEN
    SELECT COALESCE(is_demo, false) INTO v_demo
    FROM public.stock_units WHERE id = NEW.stock_unit_id;
  END IF;
  IF v_demo THEN
    UPDATE public.stock_out_slips
    SET is_demo = true
    WHERE id = NEW.slip_id AND is_demo = false;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_stock_out_slip_units_is_demo ON public.stock_out_slip_units;
CREATE TRIGGER trg_stock_out_slip_units_is_demo
  AFTER INSERT ON public.stock_out_slip_units
  FOR EACH ROW
  EXECUTE FUNCTION public.propagate_is_demo_to_slip();
