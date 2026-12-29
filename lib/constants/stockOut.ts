export type StockOutSaleMode = "wholesale" | "retail";

export const STOCK_OUT_MODE_STORAGE_KEY = "store-ims-stock-out-mode";
export const STOCK_OUT_STAGED_STORAGE_KEY = "store-ims-stock-out-staged";
export const STOCK_OUT_QUEUE_STORAGE_KEY = "store-ims-stock-out-queue";
/** Pending bales uploaded together once the list reaches this size. */
export const STOCK_OUT_UPLOAD_BATCH_SIZE = 4;
/** A smaller leftover list uploads on this interval so the slip moves during the session. */
export const STOCK_OUT_UPLOAD_INTERVAL_MS = 2000;
/** Open bill with zero scans is dropped after this idle period (mis-taps, wrong bill no). */
export const STOCK_OUT_EMPTY_BILL_INACTIVITY_MS = 3 * 60 * 1000;
/** Open bill whose scanned labels are all saved is closed after this idle period. */
export const STOCK_OUT_SAVED_IDLE_CLOSE_MS = 2 * 60 * 60 * 1000;

export const RETURN_REASONS = [
  "Customer return",
  "Damaged",
  "Wrong item",
  "Other",
] as const;

export type ReturnReason = (typeof RETURN_REASONS)[number];
