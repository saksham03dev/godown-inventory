"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  STOCK_OUT_QUEUE_STORAGE_KEY,
  STOCK_OUT_SAVED_IDLE_CLOSE_MS,
  STOCK_OUT_STAGED_STORAGE_KEY,
  STOCK_OUT_UPLOAD_BATCH_SIZE,
  STOCK_OUT_UPLOAD_INTERVAL_MS,
  type StockOutSaleMode,
} from "@/lib/constants/stockOut";
import {
  cancelStockOutSlip,
  confirmStockOutSlip,
} from "@/lib/services/stockOutSlipService";
import type { MutationResult } from "@/lib/types/database";
import { getTodayBusinessDate } from "@/lib/utils/businessDay";

export type StockOutQueueStatus = "pending" | "uploading" | "saved" | "failed";

export interface StockOutQueueItem {
  barcode: string;
  bagsQty: number;
  productId: string;
  productName: string;
  productCode: string;
  size: string | null;
  unitNumber: number;
  status: StockOutQueueStatus;
  uploadId: string | null;
  error: string | null;
}

export interface StockOutSession {
  id: string;
  saleMode: StockOutSaleMode;
  billerName: string;
  billNo: string;
  slipId: string | null;
  /** Channel sent to the warehouse. Frozen on the first upload so a later mode switch stays on this bill. */
  uploadChannel: StockOutSaleMode | null;
  openedAt: string;
  lastActivityAt: string;
  closed: boolean;
  items: StockOutQueueItem[];
}

export interface StockOutQueueCounts {
  scanned: number;
  stockedOut: number;
  sending: number;
}

interface Store {
  sessions: StockOutSession[];
}

const EMPTY_ITEMS: StockOutQueueItem[] = [];

function newId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

function sessionReady(session: StockOutSession | null | undefined): session is StockOutSession {
  return Boolean(session && session.billNo.trim());
}

function normalizeItem(value: unknown): StockOutQueueItem | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<StockOutQueueItem>;
  const barcode = typeof row.barcode === "string" ? row.barcode.trim() : "";
  if (!barcode) return null;
  const status: StockOutQueueStatus =
    row.status === "saved" || row.status === "failed" || row.status === "uploading"
      ? row.status === "uploading"
        ? "pending"
        : row.status
      : "pending";
  return {
    barcode,
    bagsQty: Math.max(1, Math.floor(Number(row.bagsQty) || 1)),
    productId: String(row.productId ?? ""),
    productName: String(row.productName ?? "Product"),
    productCode: String(row.productCode ?? ""),
    size: row.size ? String(row.size) : null,
    unitNumber: Math.floor(Number(row.unitNumber) || 0),
    status,
    uploadId: typeof row.uploadId === "string" && row.uploadId ? row.uploadId : null,
    error: typeof row.error === "string" ? row.error : null,
  };
}

function normalizeSession(value: unknown): StockOutSession | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<StockOutSession>;
  const items = Array.isArray(row.items)
    ? row.items.map(normalizeItem).filter((item): item is StockOutQueueItem => Boolean(item))
    : [];
  const openedAt =
    typeof row.openedAt === "string" && row.openedAt ? row.openedAt : new Date().toISOString();
  const lastActivityAt =
    typeof row.lastActivityAt === "string" && row.lastActivityAt ? row.lastActivityAt : openedAt;
  return {
    id: typeof row.id === "string" && row.id ? row.id : newId("stock-out"),
    saleMode: row.saleMode === "retail" ? "retail" : "wholesale",
    billerName: typeof row.billerName === "string" ? row.billerName : "",
    billNo: typeof row.billNo === "string" ? row.billNo : "",
    slipId: typeof row.slipId === "string" && row.slipId ? row.slipId : null,
    uploadChannel: row.uploadChannel === "retail" || row.uploadChannel === "wholesale" ? row.uploadChannel : null,
    openedAt,
    lastActivityAt,
    closed: Boolean(row.closed),
    items,
  };
}

function readLegacySession(): StockOutSession | null {
  if (typeof window === "undefined") return null;
  const raw = localStorage.getItem(STOCK_OUT_STAGED_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as {
      mode?: StockOutSaleMode;
      items?: unknown[];
      slipId?: string | null;
    };
    const items = Array.isArray(parsed.items)
      ? parsed.items.map(normalizeItem).filter((item): item is StockOutQueueItem => Boolean(item))
      : [];
    if (!items.length) return null;
    const nowIso = new Date().toISOString();
    return {
      id: newId("stock-out"),
      saleMode: parsed.mode === "retail" ? "retail" : "wholesale",
      billerName: "",
      billNo: "",
      slipId: parsed.slipId ? String(parsed.slipId) : null,
      uploadChannel: null,
      openedAt: nowIso,
      lastActivityAt: nowIso,
      closed: false,
      items,
    };
  } catch {
    return null;
  }
}

function readStore(): Store {
  if (typeof window === "undefined") return { sessions: [] };
  try {
    const raw = localStorage.getItem(STOCK_OUT_QUEUE_STORAGE_KEY);
    if (!raw) {
      const legacy = readLegacySession();
      if (legacy) localStorage.removeItem(STOCK_OUT_STAGED_STORAGE_KEY);
      return { sessions: legacy ? [legacy] : [] };
    }
    const parsed = JSON.parse(raw) as { sessions?: unknown[] };
    const sessions = Array.isArray(parsed.sessions)
      ? parsed.sessions
          .map(normalizeSession)
          .filter((session): session is StockOutSession => Boolean(session))
      : [];
    return { sessions };
  } catch {
    return { sessions: [] };
  }
}

function unfinished(session: StockOutSession): StockOutQueueItem[] {
  return session.items.filter((item) => item.status !== "saved");
}

function isSessionStale(session: StockOutSession, now = new Date()): boolean {
  if (session.closed) return false;
  const openedAt = new Date(session.openedAt);
  if (
    !Number.isNaN(openedAt.getTime()) &&
    getTodayBusinessDate(openedAt) !== getTodayBusinessDate(now)
  ) {
    return true;
  }
  if (session.items.length === 0 || unfinished(session).length > 0) {
    return false;
  }
  const lastMs = Date.parse(session.lastActivityAt || session.openedAt);
  return (
    Number.isFinite(lastMs) &&
    now.getTime() - lastMs >= STOCK_OUT_SAVED_IDLE_CLOSE_MS
  );
}

function pruneStore(store: Store): Store {
  const now = new Date();
  return {
    sessions: store.sessions.flatMap((session) => {
      const normalized = isSessionStale(session, now)
        ? { ...session, closed: true }
        : session;
      if (!normalized.closed) return [normalized];
      const items = unfinished(normalized);
      return items.length ? [{ ...normalized, items }] : [];
    }),
  };
}

function writeStore(store: Store) {
  if (typeof window === "undefined") return;
  if (!store.sessions.length) {
    localStorage.removeItem(STOCK_OUT_QUEUE_STORAGE_KEY);
    return;
  }
  localStorage.setItem(STOCK_OUT_QUEUE_STORAGE_KEY, JSON.stringify(store));
}

function replaceSession(store: Store, sessionId: string, next: StockOutSession | null): Store {
  const sessions = store.sessions.flatMap((session) => {
    if (session.id !== sessionId) return [session];
    return next ? [next] : [];
  });
  return { sessions };
}

interface UploadBatch {
  sessionId: string;
  uploadId: string;
  slipId: string | null;
  billerName: string;
  billNo: string;
  saleMode: StockOutSaleMode;
  items: StockOutQueueItem[];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function sessionStillSending(session: StockOutSession): boolean {
  return session.items.some(
    (item) => item.status === "pending" || item.status === "uploading"
  );
}

function pickBatch(
  store: Store,
  allowPartial: boolean,
  blockedSessionId?: string | null
): UploadBatch | null {
  for (const session of store.sessions) {
    if (blockedSessionId && session.id === blockedSessionId) continue;
    if (!sessionReady(session)) continue;
    const retry = session.items.filter((item) => item.status === "pending" && item.uploadId);
    if (!retry.length) continue;
    const uploadId = retry[0].uploadId as string;
    return {
      sessionId: session.id,
      uploadId,
      slipId: session.slipId,
      billerName: session.billerName,
      billNo: session.billNo,
      saleMode: session.uploadChannel ?? session.saleMode,
      items: retry.filter((item) => item.uploadId === uploadId).slice(0, STOCK_OUT_UPLOAD_BATCH_SIZE),
    };
  }

  for (const session of store.sessions) {
    if (blockedSessionId && session.id === blockedSessionId) continue;
    if (!sessionReady(session)) continue;
    const fresh = session.items.filter((item) => item.status === "pending" && !item.uploadId);
    if (!fresh.length) continue;
    if (!allowPartial && fresh.length < STOCK_OUT_UPLOAD_BATCH_SIZE) continue;
    return {
      sessionId: session.id,
      uploadId: newId("stock-out-upload"),
      slipId: session.slipId,
      billerName: session.billerName,
      billNo: session.billNo,
      saleMode: session.uploadChannel ?? session.saleMode,
      items: fresh.slice(0, STOCK_OUT_UPLOAD_BATCH_SIZE),
    };
  }

  return null;
}

function isRetryable(message: string): boolean {
  return /network|timeout|session expired|not logged in|staged bales|unexpected server/i.test(message);
}

function applyUploadResult(
  session: StockOutSession,
  batch: UploadBatch,
  result: MutationResult<unknown>
): StockOutSession {
  const saved = new Set(result.processedBarcodes ?? []);
  const retry = !result.success && isRetryable(result.message);
  return {
    ...session,
    lastActivityAt: new Date().toISOString(),
    slipId: result.slipId ?? session.slipId,
    uploadChannel: session.uploadChannel ?? (result.slipId ? batch.saleMode : null),
    items: session.items.map((item) => {
      if (!batch.items.some((row) => row.barcode === item.barcode)) return item;
      if (saved.has(item.barcode)) {
        return { ...item, status: "saved", uploadId: batch.uploadId, error: null };
      }
      if (retry || result.success) {
        return { ...item, status: "pending", uploadId: batch.uploadId, error: null };
      }
      return {
        ...item,
        status: "failed",
        uploadId: batch.uploadId,
        error: result.message || "Could not stock out this label.",
      };
    }),
  };
}

export function stockOutCounts(items: StockOutQueueItem[]): StockOutQueueCounts {
  const active = items.filter((item) => item.status !== "failed");
  return {
    scanned: active.length,
    stockedOut: items.filter((item) => item.status === "saved").length,
    sending: items.filter((item) => item.status === "pending" || item.status === "uploading").length,
  };
}

export function clubStockOutByCode(items: StockOutQueueItem[]): Array<{
  productCode: string;
  productName: string;
  size: string | null;
  bales: number;
  bags: number;
}> {
  const grouped = new Map<string, { productCode: string; productName: string; size: string | null; bales: number; bags: number }>();
  for (const item of items) {
    if (item.status === "failed") continue;
    const code = item.productCode.trim() || "—";
    const existing = grouped.get(code);
    if (!existing) {
      grouped.set(code, {
        productCode: code,
        productName: item.productName,
        size: item.size,
        bales: 1,
        bags: item.bagsQty,
      });
      continue;
    }
    existing.bales += 1;
    existing.bags += item.bagsQty;
    if (existing.size && item.size && existing.size !== item.size) existing.size = null;
  }
  return [...grouped.values()].sort((a, b) => a.productCode.localeCompare(b.productCode));
}

export function useStockOutQueue() {
  const [store, setStore] = useState<Store>({ sessions: [] });
  const storeRef = useRef<Store>({ sessions: [] });
  const flushingRef = useRef(false);
  const hydratedRef = useRef(false);
  const cancellingSessionIdRef = useRef<string | null>(null);

  const commit = useCallback((next: Store) => {
    const pruned = pruneStore(next);
    storeRef.current = pruned;
    setStore(pruned);
    writeStore(pruned);
  }, []);

  const waitForFlushIdle = useCallback(async () => {
    while (flushingRef.current) {
      await sleep(50);
    }
  }, []);

  const flush = useCallback(async (allowPartial: boolean) => {
    if (flushingRef.current) return;
    const batch = pickBatch(storeRef.current, allowPartial, cancellingSessionIdRef.current);
    if (!batch) return;

    flushingRef.current = true;
    const barcodes = new Set(batch.items.map((item) => item.barcode));
    const current = storeRef.current.sessions.find((session) => session.id === batch.sessionId);
    if (!current) {
      flushingRef.current = false;
      return;
    }
    commit(
      replaceSession(storeRef.current, batch.sessionId, {
        ...current,
        items: current.items.map((item) => {
          return barcodes.has(item.barcode)
            ? { ...item, status: "uploading", uploadId: batch.uploadId, error: null }
            : item;
        }),
      })
    );

    const revertToPending = () => {
      const latest = storeRef.current.sessions.find((session) => session.id === batch.sessionId);
      if (!latest) return;
      commit(
        replaceSession(storeRef.current, batch.sessionId, {
          ...latest,
          items: latest.items.map((item) =>
            barcodes.has(item.barcode) && item.status === "uploading"
              ? { ...item, status: "pending", uploadId: batch.uploadId }
              : item
          ),
        })
      );
    };

    try {
      const result = await confirmStockOutSlip({
        billerName: batch.billerName,
        billNo: batch.billNo,
        saleChannel: batch.saleMode === "retail" ? "RETAIL" : "WHOLESALE",
        items: batch.items.map((item) => ({ barcode: item.barcode, bagsQty: item.bagsQty })),
        existingSlipId: batch.slipId,
        submissionId: batch.uploadId,
      });
      const latest = storeRef.current.sessions.find((session) => session.id === batch.sessionId);
      if (!latest) return;
      commit(replaceSession(storeRef.current, batch.sessionId, applyUploadResult(latest, batch, result)));
    } catch {
      revertToPending();
    } finally {
      flushingRef.current = false;
      const more = pickBatch(storeRef.current, false, cancellingSessionIdRef.current);
      if (
        more &&
        more.uploadId !== batch.uploadId &&
        more.sessionId !== cancellingSessionIdRef.current
      ) {
        void flush(false);
      }
    }
  }, [commit]);

  useEffect(() => {
    const stored = pruneStore(readStore());
    storeRef.current = stored;
    setStore(stored);
    hydratedRef.current = true;
    writeStore(stored);
    void flush(true);
  }, [flush]);

  useEffect(() => {
    const pruneStaleIfNeeded = () => {
      if (!hydratedRef.current || flushingRef.current) return;
      if (storeRef.current.sessions.some((session) => isSessionStale(session))) {
        commit(storeRef.current);
      }
    };

    const timer = window.setInterval(() => {
      pruneStaleIfNeeded();
      void flush(true);
    }, STOCK_OUT_UPLOAD_INTERVAL_MS);

    const onFocusOrVisible = () => {
      if (document.visibilityState === "hidden") return;
      pruneStaleIfNeeded();
    };

    const sendCurrentBatch = () => {
      if (flushingRef.current) return;
      const batch = pickBatch(storeRef.current, true, cancellingSessionIdRef.current);
      if (!batch) return;
      const session = storeRef.current.sessions.find((row) => row.id === batch.sessionId);
      if (!session) return;
      const barcodes = new Set(batch.items.map((item) => item.barcode));
      commit(
        replaceSession(storeRef.current, batch.sessionId, {
          ...session,
          items: session.items.map((item) =>
            barcodes.has(item.barcode)
              ? { ...item, status: "pending", uploadId: batch.uploadId }
              : item
          ),
        })
      );
      try {
        void fetch("/api/inventory/stock-out-slip/confirm", {
          method: "POST",
          credentials: "include",
          keepalive: true,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            billerName: batch.billerName,
            billNo: batch.billNo,
            saleChannel: batch.saleMode === "retail" ? "RETAIL" : "WHOLESALE",
            items: batch.items.map((item) => ({ barcode: item.barcode, bagsQty: item.bagsQty })),
            existingSlipId: batch.slipId,
            submissionId: batch.uploadId,
          }),
        });
      } catch {
        // The saved queue retries the same upload id when Stock Out opens again.
      }
    };

    window.addEventListener("pagehide", sendCurrentBatch);
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pagehide", sendCurrentBatch);
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
    };
  }, [commit, flush]);

  const active = store.sessions.find((session) => !session.closed) ?? null;
  const recovery = store.sessions.filter(
    (session) => session.closed && unfinished(session).length > 0
  );

  const containsBarcode = useCallback((barcode: string) => {
    const needle = barcode.trim();
    return storeRef.current.sessions.some((session) =>
      session.items.some((item) => item.barcode === needle)
    );
  }, []);

  const startSession = useCallback(
    (input: { billerName: string; billNo: string; saleMode: StockOutSaleMode }) => {
      const billerName = input.billerName.trim();
      const billNo = input.billNo.trim();
      if (!billNo) return false;
      const nowIso = new Date().toISOString();
      const open = storeRef.current.sessions.find((session) => !session.closed);
      if (open) {
        commit(
          replaceSession(storeRef.current, open.id, {
            ...open,
            billerName,
            billNo,
            saleMode: input.saleMode,
            lastActivityAt: nowIso,
          })
        );
      } else {
        commit({
          sessions: [
            ...storeRef.current.sessions,
            {
              id: newId("stock-out"),
              saleMode: input.saleMode,
              billerName,
              billNo,
              slipId: null,
              uploadChannel: null,
              openedAt: nowIso,
              lastActivityAt: nowIso,
              closed: false,
              items: [],
            },
          ],
        });
      }
      void flush(true);
      return true;
    },
    [commit, flush]
  );

  const enqueue = useCallback(
    (item: Omit<StockOutQueueItem, "status" | "uploadId" | "error">) => {
      const open = storeRef.current.sessions.find((session) => !session.closed);
      if (!sessionReady(open)) return false;
      const barcode = item.barcode.trim();
      if (containsBarcode(barcode)) return false;
      commit(
        replaceSession(storeRef.current, open.id, {
          ...open,
          lastActivityAt: new Date().toISOString(),
          items: [
            ...open.items,
            { ...item, barcode, status: "pending", uploadId: null, error: null },
          ],
        })
      );
      const pending = (storeRef.current.sessions.find((session) => session.id === open.id)?.items ?? [])
        .filter((row) => row.status === "pending" && !row.uploadId);
      if (pending.length >= STOCK_OUT_UPLOAD_BATCH_SIZE) void flush(false);
      return true;
    },
    [commit, containsBarcode, flush]
  );

  const setScanMode = useCallback(
    (saleMode: StockOutSaleMode) => {
      const open = storeRef.current.sessions.find((session) => !session.closed);
      if (!open || open.saleMode === saleMode) return;
      commit(
        replaceSession(storeRef.current, open.id, {
          ...open,
          saleMode,
          lastActivityAt: new Date().toISOString(),
        })
      );
    },
    [commit]
  );

  const closeActive = useCallback(() => {
    const open = storeRef.current.sessions.find((session) => !session.closed);
    if (!open) return;
    commit(replaceSession(storeRef.current, open.id, { ...open, closed: true }));
  }, [commit]);

  const discardActive = useCallback(() => {
    const open = storeRef.current.sessions.find((session) => !session.closed);
    if (!open) return;
    commit(replaceSession(storeRef.current, open.id, null));
  }, [commit]);

  const discardEmptyActive = useCallback(() => {
    const open = storeRef.current.sessions.find((session) => !session.closed);
    if (!open || open.items.length > 0) return false;
    commit(replaceSession(storeRef.current, open.id, null));
    return true;
  }, [commit]);

  const removeFailedItem = useCallback(
    (barcode: string) => {
      const open = storeRef.current.sessions.find((session) => !session.closed);
      if (!open) return;
      const needle = barcode.trim();
      if (!needle) return;
      commit(
        replaceSession(storeRef.current, open.id, {
          ...open,
          items: open.items.filter(
            (item) => !(item.barcode === needle && item.status === "failed")
          ),
        })
      );
    },
    [commit]
  );

  const finalizeActiveBill = useCallback(async (): Promise<MutationResult<{ failed: number }>> => {
    const open = storeRef.current.sessions.find((session) => !session.closed);
    if (!open || !sessionReady(open)) {
      return { success: false, message: "No open bill." };
    }
    const activeCount = open.items.filter((item) => item.status !== "failed").length;
    if (activeCount === 0) {
      return { success: false, message: "Scan at least one bale before confirming." };
    }

    const sessionId = open.id;
    const maxRounds = 24;
    let backoffMs = 300;
    for (let round = 0; round < maxRounds; round++) {
      while (pickBatch(storeRef.current, true, cancellingSessionIdRef.current)?.sessionId === sessionId) {
        await waitForFlushIdle();
        await flush(true);
        await waitForFlushIdle();
      }
      const latest = storeRef.current.sessions.find((session) => session.id === sessionId);
      if (!latest || !sessionStillSending(latest)) {
        break;
      }
      if (round < maxRounds - 1) {
        await sleep(backoffMs);
        backoffMs = Math.min(Math.round(backoffMs * 1.45), 2000);
      }
    }

    const latest = storeRef.current.sessions.find((session) => session.id === sessionId);
    if (!latest) {
      return { success: false, message: "Bill was closed." };
    }

    const failed = latest.items.filter((item) => item.status === "failed").length;
    if (failed > 0) {
      return {
        success: false,
        message: `${failed} label${failed === 1 ? "" : "s"} could not be stocked out. This bill is still open — remove or fix the failed rows below, then tap CONFIRM again.`,
      };
    }
    if (sessionStillSending(latest)) {
      return {
        success: false,
        message:
          "Some labels are still sending. This bill is still open — check the network and tap CONFIRM again.",
      };
    }

    return { success: true, message: "Bill confirmed.", data: { failed: 0 } };
  }, [flush, waitForFlushIdle]);

  const cancelActiveBill = useCallback(async (): Promise<MutationResult<null>> => {
    const open = storeRef.current.sessions.find((session) => !session.closed);
    if (!open) {
      return { success: false, message: "No open bill." };
    }

    cancellingSessionIdRef.current = open.id;
    await waitForFlushIdle();

    const slipId =
      storeRef.current.sessions.find((session) => session.id === open.id)?.slipId ?? null;
    if (slipId) {
      const result = await cancelStockOutSlip({ slipId });
      if (!result.success) {
        cancellingSessionIdRef.current = null;
        return result;
      }
      await waitForFlushIdle();
      const slipAfter = storeRef.current.sessions.find((session) => session.id === open.id)?.slipId;
      if (slipAfter) {
        const retry = await cancelStockOutSlip({ slipId: slipAfter });
        if (!retry.success) {
          cancellingSessionIdRef.current = null;
          return retry;
        }
      }
    }

    commit(replaceSession(storeRef.current, open.id, null));
    cancellingSessionIdRef.current = null;
    return {
      success: true,
      message: slipId
        ? "Bill cancelled. Bales already sent were returned to stock."
        : "Bill cancelled on this phone.",
    };
  }, [commit, waitForFlushIdle]);

  return {
    hydrated: hydratedRef.current || store.sessions.length > 0,
    active,
    ready: sessionReady(active),
    recovery,
    items: active?.items ?? EMPTY_ITEMS,
    counts: stockOutCounts(active?.items ?? EMPTY_ITEMS),
    containsBarcode,
    startSession,
    enqueue,
    setScanMode,
    closeActive,
    discardActive,
    discardEmptyActive,
    finalizeActiveBill,
    cancelActiveBill,
    removeFailedItem,
  };
}
