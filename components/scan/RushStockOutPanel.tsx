"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, RotateCcw, Trash2, Zap } from "lucide-react";
import { ScannerWindow } from "@/components/scan/ScannerWindow";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useBarcodeInput } from "@/hooks/useBarcodeInput";
import { fetchStockUnitByBarcode } from "@/lib/services/batchService";
import { confirmStockOutSlip } from "@/lib/services/stockOutSlipService";
import { playScanOkay, playScanReject } from "@/lib/utils/scanFeedbackAudio";
import type { AlertState, StockUnit } from "@/lib/types/database";

type RushBaleMode = "full" | "open";

interface RushItem {
  barcode: string;
  unitNumber: number;
  productCode: string;
  productName: string;
  size: string | null;
  remainingBags: number;
  bagsQty: number;
  baleMode: RushBaleMode;
  scannedAt: string;
}

interface RushDraft {
  billNo: string;
  note: string;
  submissionId: string;
  items: RushItem[];
}

const STORAGE_KEY = "store-ims:rush-stock-out:v1";

function createRushBillNo(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  return `RUSH-${hh}${mm}-${ss}`;
}

function createSubmissionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `rush-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function createEmptyDraft(): RushDraft {
  return {
    billNo: createRushBillNo(),
    note: "",
    submissionId: createSubmissionId(),
    items: [],
  };
}

function productFromUnit(unit: StockUnit) {
  const p = unit.products;
  if (p && typeof p === "object" && !Array.isArray(p) && "name" in p) {
    return {
      productName: String(p.name ?? "Product"),
      productCode:
        "product_code" in p ? String(p.product_code ?? "") : unit.unit_barcode,
      size: "size" in p && p.size ? String(p.size) : null,
    };
  }
  return {
    productName: "Product",
    productCode: unit.unit_barcode,
    size: null as string | null,
  };
}

export function RushStockOutPanel() {
  const [hydrated, setHydrated] = useState(false);
  const [draft, setDraft] = useState<RushDraft>(() => createEmptyDraft());
  const [baleMode, setBaleMode] = useState<RushBaleMode>("full");
  const [checkingLabel, setCheckingLabel] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [notice, setNotice] = useState<AlertState | null>(null);
  const [lastSavedBill, setLastSavedBill] = useState<{
    billNo: string;
    bales: number;
    bags: number;
  } | null>(null);
  const [flash, setFlash] = useState<"success" | "error" | null>(null);
  const [flashMessage, setFlashMessage] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);

  const baleModeRef = useRef<RushBaleMode>(baleMode);
  baleModeRef.current = baleMode;
  const draftRef = useRef<RushDraft>(draft);
  draftRef.current = draft;
  const processingRef = useRef(false);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const manualInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<RushDraft>;
        if (parsed && Array.isArray(parsed.items)) {
          setDraft({
            billNo: parsed.billNo || createRushBillNo(),
            note: parsed.note ?? "",
            submissionId: parsed.submissionId || createSubmissionId(),
            items: parsed.items,
          });
        }
      }
    } catch {
      // Ignore corrupt localStorage draft
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(draft));
    } catch {
      // Ignore storage quota errors
    }
  }, [draft, hydrated]);

  useEffect(() => {
    const sync = () =>
      setOffline(typeof navigator !== "undefined" && !navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  const triggerFlash = useCallback(
    (type: "success" | "error", message: string) => {
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
      setFlash(type);
      setFlashMessage(message);
      if (type === "success") {
        playScanOkay();
      } else {
        playScanReject();
      }
      flashTimerRef.current = setTimeout(() => {
        setFlash(null);
      }, 1100);
    },
    []
  );

  const onBarcodeDetected = useCallback(
    async (rawCode: string) => {
      const barcode = rawCode.trim();
      if (!barcode || processingRef.current || submitting) return;

      if (draftRef.current.items.some((item) => item.barcode === barcode)) {
        triggerFlash("error", "Already in this rush list");
        return;
      }

      processingRef.current = true;
      setCheckingLabel(true);
      setNotice(null);

      try {
        const unit = await fetchStockUnitByBarcode(barcode);
        if (!unit) {
          triggerFlash("error", "Barcode not found");
          return;
        }
        if (unit.status === "LABELLED") {
          triggerFlash("error", "Bale not stocked in yet");
          return;
        }
        if (unit.status === "IN_TRANSIT") {
          triggerFlash("error", "Bale is currently in transit");
          return;
        }
        if (unit.status === "STOCKED_OUT" || unit.remaining_bags <= 0) {
          triggerFlash("error", "0 bags remaining on this bale");
          return;
        }

        const mode = baleModeRef.current;
        const maxBags = Math.min(1000, Math.max(1, Math.floor(unit.remaining_bags)));
        const bagsQty = mode === "full" ? maxBags : 1;
        const product = productFromUnit(unit);

        const nextItem: RushItem = {
          barcode: unit.unit_barcode,
          unitNumber: unit.unit_number,
          productCode: product.productCode,
          productName: product.productName,
          size: product.size,
          remainingBags: maxBags,
          bagsQty,
          baleMode: mode,
          scannedAt: new Date().toISOString(),
        };

        setDraft((prev) => {
          if (prev.items.some((i) => i.barcode === nextItem.barcode)) {
            return prev;
          }
          return {
            ...prev,
            items: [nextItem, ...prev.items],
          };
        });
        setLastSavedBill(null);
        triggerFlash(
          "success",
          `#${unit.unit_number} · ${product.productCode} (${
            mode === "full" ? `${bagsQty} bags` : "Open · 1* provisional"
          })`
        );
      } catch (err) {
        triggerFlash(
          "error",
          err instanceof Error ? err.message : "Could not check bale"
        );
      } finally {
        processingRef.current = false;
        setCheckingLabel(false);
      }
    },
    [submitting, triggerFlash]
  );

  const {
    isScanning,
    cameraError,
    startScanning,
    stopScanning,
    scannerElementId,
    hardwareListening,
  } = useBarcodeInput({
    onScan: onBarcodeDetected,
    enabled: !submitting,
  });

  const updateItemQty = (barcode: string, nextQty: number) => {
    setDraft((prev) => ({
      ...prev,
      items: prev.items.map((item) => {
        if (item.barcode !== barcode) return item;
        const clamped = Math.min(
          item.remainingBags,
          Math.max(1, Math.floor(nextQty))
        );
        return {
          ...item,
          bagsQty: clamped,
          baleMode: clamped === item.remainingBags ? "full" : "open",
        };
      }),
    }));
  };

  const removeItem = (barcode: string) => {
    setDraft((prev) => ({
      ...prev,
      items: prev.items.filter((item) => item.barcode !== barcode),
    }));
  };

  const handleSaveRushOut = async () => {
    if (draft.items.length === 0 || submitting) return;
    setSubmitting(true);
    setNotice(null);

    const billNo = draft.billNo.trim().toUpperCase().startsWith("RUSH-")
      ? draft.billNo.trim()
      : `RUSH-${draft.billNo.trim() || createRushBillNo().replace("RUSH-", "")}`;

    try {
      const result = await confirmStockOutSlip({
        billerName: draft.note.trim(),
        billNo,
        saleChannel: "RETAIL",
        items: draft.items.map((item) => ({
          barcode: item.barcode,
          bagsQty: item.bagsQty,
        })),
        submissionId: draft.submissionId,
      });

      if (!result.success) {
        setNotice({
          type: "error",
          message:
            result.message || "Could not save rush stock out. List is kept safe.",
        });
        return;
      }

      const totalBags = draft.items.reduce((sum, i) => sum + i.bagsQty, 0);
      setLastSavedBill({
        billNo,
        bales: draft.items.length,
        bags: totalBags,
      });
      setDraft(createEmptyDraft());
    } catch (err) {
      setNotice({
        type: "error",
        message:
          err instanceof Error
            ? err.message
            : "Network error. Your scanned bales are saved locally — tap Save again when online.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const totalBags = draft.items.reduce((sum, i) => sum + i.bagsQty, 0);
  const openCount = draft.items.filter((i) => i.baleMode === "open").length;

  return (
    <div className="space-y-4">
      {offline && (
        <AlertBanner
          alert={{
            type: "warning",
            message:
              "Offline: keep scanning bales. Your list stays on this phone until you save.",
          }}
          onDismiss={() => setOffline(false)}
        />
      )}

      {notice && (
        <AlertBanner alert={notice} onDismiss={() => setNotice(null)} />
      )}

      {lastSavedBill && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-success/30 bg-success/10 px-4 py-3 text-sm">
          <div>
            <p className="font-semibold text-success">
              Saved {lastSavedBill.billNo}
            </p>
            <p className="text-xs text-zinc-300">
              {lastSavedBill.bales} bale{lastSavedBill.bales === 1 ? "" : "s"} ·{" "}
              {lastSavedBill.bags.toLocaleString("en-IN")} bags recorded
            </p>
          </div>
          <Link
            href="/stock-out-slips?filter=rush"
            className="rounded-xl bg-success/20 px-3 py-1.5 text-xs font-medium text-success transition hover:bg-success/30"
          >
            Reconcile in Slips →
          </Link>
        </div>
      )}

      {/* Rush header + 2-tap bale mode */}
      <div className="rounded-2xl border border-surface-border bg-surface-raised p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-lg bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-400">
              <Zap className="h-3.5 w-3.5" />
              {draft.billNo}
            </span>
            <span className="text-xs text-zinc-500">Auto-tagged for later</span>
          </div>
          {draft.items.length > 0 && (
            <button
              type="button"
              onClick={() => setClearOpen(true)}
              disabled={submitting}
              className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-300"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Clear
            </button>
          )}
        </div>

        <input
          type="text"
          value={draft.note}
          onChange={(e) =>
            setDraft((prev) => ({ ...prev, note: e.target.value }))
          }
          placeholder="Optional customer / counter note (e.g. Counter 2)…"
          disabled={submitting}
          className="w-full rounded-xl border border-surface-border bg-surface-overlay px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-accent"
        />

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setBaleMode("full")}
            className={`rounded-xl border px-3 py-2.5 text-left transition ${
              baleMode === "full"
                ? "border-accent bg-accent/15 text-zinc-100"
                : "border-surface-border bg-surface-overlay/50 text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <p className="text-xs font-semibold">Full Bale</p>
            <p className="text-[11px] text-zinc-400">
              Takes all remaining (up to 1,000)
            </p>
          </button>
          <button
            type="button"
            onClick={() => setBaleMode("open")}
            className={`rounded-xl border px-3 py-2.5 text-left transition ${
              baleMode === "open"
                ? "border-amber-500 bg-amber-500/15 text-zinc-100"
                : "border-surface-border bg-surface-overlay/50 text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <p className="text-xs font-semibold">Open Bale (1–1000)</p>
            <p className="text-[11px] text-zinc-400">
              Logs 1* provisional · edit qty later
            </p>
          </button>
        </div>
      </div>

      {/* Camera */}
      <div className="sticky top-0 z-10 -mx-1 bg-surface px-1 pb-2 pt-1 sm:static sm:mx-0 sm:bg-transparent sm:p-0">
        <ScannerWindow
          scannerElementId={scannerElementId}
          isScanning={isScanning}
          cameraError={cameraError}
          onStart={startScanning}
          onStop={stopScanning}
          disabled={submitting}
          contextLabel={
            baleMode === "full"
              ? "Rush · Full bale"
              : "Rush · Open bale (1* provisional)"
          }
          hardwareListening={hardwareListening && !submitting}
          onManualSubmit={onBarcodeDetected}
          manualInputRef={manualInputRef}
          manualInputMode="none"
          overlay={{
            processing: checkingLabel,
            flash,
            message: flashMessage,
            detail: null,
          }}
        />
      </div>

      {/* Staged rush list */}
      <div className="rounded-2xl border border-surface-border bg-surface-raised">
        <div className="flex items-center justify-between border-b border-surface-border px-4 py-3">
          <div>
            <p className="text-sm font-semibold text-zinc-100">
              Scanned Bales ({draft.items.length})
            </p>
            <p className="text-xs text-zinc-500">
              {totalBags.toLocaleString("en-IN")} bags total
              {openCount > 0 ? ` · ${openCount} open (edit qty later)` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={handleSaveRushOut}
            disabled={draft.items.length === 0 || submitting}
            className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white transition hover:bg-accent-muted disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Check className="h-4 w-4" />
            {submitting ? "Saving…" : "Save Rush Out"}
          </button>
        </div>

        {draft.items.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-zinc-500">
            Tap Start Camera and scan bales as they go out. No bill number or
            bag count popup needed.
          </p>
        ) : (
          <ul className="divide-y divide-surface-border">
            {draft.items.map((item) => (
              <li
                key={item.barcode}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-zinc-100">
                      Bale #{item.unitNumber}
                    </span>
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                        item.baleMode === "full"
                          ? "bg-accent/15 text-accent"
                          : "bg-amber-500/15 text-amber-400"
                      }`}
                    >
                      {item.baleMode === "full" ? "Full" : "Open"}
                    </span>
                  </div>
                  <p className="truncate text-xs text-zinc-300">
                    {item.productCode}
                    {item.size ? ` · ${item.size}` : ""} · {item.productName}
                  </p>
                  <p className="font-mono text-[11px] text-zinc-500">
                    {item.barcode} · Avail: {item.remainingBags}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={item.remainingBags}
                    value={item.bagsQty}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isFinite(val) && val >= 1) {
                        updateItemQty(item.barcode, val);
                      }
                    }}
                    disabled={submitting}
                    aria-label={`Bags for bale #${item.unitNumber}`}
                    className="w-20 rounded-lg border border-surface-border bg-surface-overlay px-2 py-1.5 text-right font-mono text-sm text-zinc-100 outline-none focus:border-accent"
                  />
                  <button
                    type="button"
                    onClick={() => removeItem(item.barcode)}
                    disabled={submitting}
                    aria-label={`Remove bale #${item.unitNumber}`}
                    className="rounded-lg p-1.5 text-zinc-500 transition hover:bg-white/5 hover:text-danger"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <ConfirmDialog
        open={clearOpen}
        title="Clear rush list?"
        message="This removes the scanned bales from this unsaved rush list without changing stock."
        confirmLabel="Clear List"
        destructive
        onConfirm={() => {
          setDraft(createEmptyDraft());
          setClearOpen(false);
        }}
        onClose={() => setClearOpen(false)}
      />
    </div>
  );
}
