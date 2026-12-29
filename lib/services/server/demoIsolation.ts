import type { createServiceClient } from "@/lib/supabase/service";

type ServiceClient = ReturnType<typeof createServiceClient>;

const DEV_MISMATCH_MSG =
  "Developer Mode: production records are read-only and isolated. Only DEMO/test records can be modified.";
const PROD_MISMATCH_MSG = "Record not found.";

export async function assertProductDemoMatch(
  supabase: ServiceClient,
  productId: string,
  isDeveloper: boolean
): Promise<string | null> {
  const { data } = await supabase
    .from("products")
    .select("is_demo")
    .eq("id", productId)
    .maybeSingle();

  if (!data) return null;
  if (Boolean(data.is_demo) !== isDeveloper) {
    return isDeveloper ? DEV_MISMATCH_MSG : PROD_MISMATCH_MSG;
  }
  return null;
}

export async function assertUnitDemoMatchByBarcode(
  supabase: ServiceClient,
  barcode: string,
  isDeveloper: boolean
): Promise<string | null> {
  const { data } = await supabase
    .from("stock_units")
    .select("is_demo")
    .eq("unit_barcode", barcode)
    .maybeSingle();

  if (!data) return null;
  if (Boolean(data.is_demo) !== isDeveloper) {
    return isDeveloper ? DEV_MISMATCH_MSG : PROD_MISMATCH_MSG;
  }
  return null;
}

export async function assertSlipDemoMatch(
  supabase: ServiceClient,
  slipId: string,
  isDeveloper: boolean
): Promise<string | null> {
  const { data } = await supabase
    .from("stock_out_slips")
    .select("is_demo")
    .eq("id", slipId)
    .maybeSingle();

  if (!data) return null;
  if (Boolean(data.is_demo) !== isDeveloper) {
    return isDeveloper ? DEV_MISMATCH_MSG : PROD_MISMATCH_MSG;
  }
  return null;
}

export async function assertBillDemoMatch(
  supabase: ServiceClient,
  billId: string,
  isDeveloper: boolean
): Promise<string | null> {
  const { data } = await supabase
    .from("bills")
    .select("is_demo")
    .eq("id", billId)
    .maybeSingle();

  if (!data) return null;
  if (Boolean(data.is_demo) !== isDeveloper) {
    return isDeveloper ? DEV_MISMATCH_MSG : PROD_MISMATCH_MSG;
  }
  return null;
}

export async function assertBatchDemoMatch(
  supabase: ServiceClient,
  batchId: string,
  isDeveloper: boolean
): Promise<string | null> {
  const { data } = await supabase
    .from("stock_batches")
    .select("is_demo")
    .eq("id", batchId)
    .maybeSingle();

  if (!data) return null;
  if (Boolean(data.is_demo) !== isDeveloper) {
    return isDeveloper ? DEV_MISMATCH_MSG : PROD_MISMATCH_MSG;
  }
  return null;
}
