-- Fix DEMO data isolation in SECURITY DEFINER inventory summary RPC
-- and backfill is_demo = true on any existing DEMO product and its records.

-- 1. Backfill existing DEMO product(s) and all linked records so they remain
--    in the database for Developer Mode but are completely hidden from normal users.
DO $$
BEGIN
  UPDATE public.products
  SET is_demo = true
  WHERE is_demo = false
    AND (
      upper(trim(product_code)) = 'DEMO'
      OR upper(trim(name)) = 'DEMO'
    );

  UPDATE public.stock_batches sb
  SET is_demo = true
  FROM public.products p
  WHERE sb.product_id = p.id
    AND p.is_demo = true
    AND sb.is_demo = false;

  UPDATE public.stock_units su
  SET is_demo = true
  FROM public.products p
  WHERE su.product_id = p.id
    AND p.is_demo = true
    AND su.is_demo = false;

  UPDATE public.stock_out_slips s
  SET is_demo = true
  WHERE s.is_demo = false
    AND (
      EXISTS (
        SELECT 1
        FROM public.stock_out_slip_lines l
        JOIN public.products p ON p.id = l.product_id
        WHERE l.slip_id = s.id AND p.is_demo = true
      )
      OR EXISTS (
        SELECT 1
        FROM public.stock_out_slip_units u
        JOIN public.stock_units su ON su.id = u.stock_unit_id
        WHERE u.slip_id = s.id AND su.is_demo = true
      )
    );

  UPDATE public.bills b
  SET is_demo = true
  WHERE b.is_demo = false
    AND EXISTS (
      SELECT 1
      FROM public.bill_items bi
      JOIN public.products p ON p.id = bi.product_id
      WHERE bi.bill_id = b.id AND p.is_demo = true
    );

  UPDATE public.inventory_logs il
  SET is_demo = true
  WHERE il.is_demo = false
    AND (
      EXISTS (
        SELECT 1 FROM public.products p
        WHERE p.id = il.product_id AND p.is_demo = true
      )
      OR EXISTS (
        SELECT 1 FROM public.stock_units su
        WHERE su.id = il.stock_unit_id AND su.is_demo = true
      )
      OR EXISTS (
        SELECT 1 FROM public.stock_out_slips s
        WHERE s.id = il.stock_out_slip_id AND s.is_demo = true
      )
    );

  UPDATE public.stock_return_events sre
  SET is_demo = true
  FROM public.stock_units su
  WHERE sre.stock_unit_id = su.id
    AND su.is_demo = true
    AND sre.is_demo = false;
END $$;

-- 2. Also propagate is_demo from stock_out_slip_lines to stock_out_slips.
CREATE OR REPLACE FUNCTION public.propagate_is_demo_from_slip_line()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_demo BOOLEAN := false;
BEGIN
  IF NEW.product_id IS NOT NULL THEN
    SELECT COALESCE(is_demo, false) INTO v_demo
    FROM public.products WHERE id = NEW.product_id;
  END IF;
  IF v_demo THEN
    UPDATE public.stock_out_slips
    SET is_demo = true
    WHERE id = NEW.slip_id AND is_demo = false;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_stock_out_slip_lines_is_demo ON public.stock_out_slip_lines;
CREATE TRIGGER trg_stock_out_slip_lines_is_demo
  AFTER INSERT ON public.stock_out_slip_lines
  FOR EACH ROW
  EXECUTE FUNCTION public.propagate_is_demo_from_slip_line();

-- 3. Enforce is_demo isolation inside get_inventory_stock_summary (SECURITY DEFINER
--    bypasses RLS unless filtered explicitly).
CREATE OR REPLACE FUNCTION public.get_inventory_stock_summary(p_godown_id uuid DEFAULT NULL)
RETURNS TABLE (
  product_id uuid,
  godown_id uuid,
  godown_name text,
  total_bags numeric,
  open_bales bigint,
  product_name text,
  product_code text,
  barcode_id text,
  size text,
  quality text,
  category text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    su.product_id,
    su.godown_id,
    g.location_name AS godown_name,
    COALESCE(SUM(su.remaining_bags), 0) AS total_bags,
    COUNT(*) FILTER (
      WHERE su.remaining_bags > 0 AND su.remaining_bags < 1000
    )::bigint AS open_bales,
    p.name AS product_name,
    p.product_code,
    p.barcode_id,
    p.size,
    p.quality,
    p.category
  FROM stock_units su
  INNER JOIN products p ON p.id = su.product_id
  LEFT JOIN godowns g ON g.id = su.godown_id
  WHERE su.status = 'STOCKED_IN'
    AND su.godown_id IS NOT NULL
    AND su.is_demo = public.current_user_is_developer()
    AND p.is_demo = public.current_user_is_developer()
    AND (p_godown_id IS NULL OR su.godown_id = p_godown_id)
  GROUP BY
    su.product_id,
    su.godown_id,
    g.location_name,
    p.name,
    p.product_code,
    p.barcode_id,
    p.size,
    p.quality,
    p.category
  ORDER BY p.name, g.location_name;
$$;

REVOKE ALL ON FUNCTION public.get_inventory_stock_summary(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_inventory_stock_summary(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
