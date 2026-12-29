"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Printer, RefreshCw, Save, Trash2, X } from "lucide-react";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { AddSlipGoodsDialog } from "@/components/slips/AddSlipGoodsDialog";
import { SlipBaleEditRow } from "@/components/slips/SlipBaleEditRow";
import { StockOutSlipListRow } from "@/components/slips/StockOutSlipListRow";
import { StockOutSlipManageDialog } from "@/components/slips/StockOutSlipManageDialog";
import { StockOutSlipPrintView } from "@/components/slips/StockOutSlipPrintView";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { FieldLabel } from "@/components/ui/FieldLabel";
import { LoadingSpinner } from "@/components/ui/LoadingSpinner";
import { useAuth } from "@/contexts/AuthContext";
import {
  fetchStockOutSlips,
  updateStockOutSlip,
} from "@/lib/services/stockOutSlipService";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import type { StockOutSlipWithDetails } from "@/lib/types/database";
import { isStockOutSlipEditDirty } from "@/lib/utils/stockOutSlipEdit";

const inputClass =
  "w-full rounded-xl border border-surface-border bg-surface-overlay px-4 py-2.5 text-sm text-zinc-100 outline-none focus:border-accent disabled:opacity-60";

function formatWhen(ts: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(ts));
}

function SlipSection({
  title,
  slips,
  empty,
  selectedId,
  onSelect,
}: {
  title: string;
  slips: StockOutSlipWithDetails[];
  empty: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <section className="overflow-hidden rounded-2xl border border-surface-border bg-surface-raised">
      <h2 className="border-b border-surface-border px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-zinc-400">
        {title}
        <span className="ml-2 font-medium tabular-nums text-zinc-500">
          {slips.length}
        </span>
      </h2>
      {slips.length === 0 ? (
        <p className="px-4 py-6 text-sm text-zinc-500">{empty}</p>
      ) : (
        <ul className="divide-y divide-surface-border">
          {slips.map((slip) => (
            <li key={slip.id}>
              <StockOutSlipListRow
                slip={slip}
                active={slip.id === selectedId}
                onSelect={() => onSelect(slip.id)}
                formatWhen={formatWhen}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function StockOutSlipsPage() {
  const { can } = useAuth();
  const canEdit = can("slips.edit");

  const [todaySlips, setTodaySlips] = useState<StockOutSlipWithDetails[]>([]);
  const [recentSlips, setRecentSlips] = useState<StockOutSlipWithDetails[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editBiller, setEditBiller] = useState("");
  const [editBillNo, setEditBillNo] = useState("");
  const [editBags, setEditBags] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [printOpen, setPrintOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [removeProductId, setRemoveProductId] = useState<string | null>(null);
  const [removeUnit, setRemoveUnit] = useState<{
    id: string;
    unitNumber: number;
  } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [slipDialogOpen, setSlipDialogOpen] = useState(false);
  const [useSlipDialog, setUseSlipDialog] = useState(false);
  const [rushOnly, setRushOnly] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("filter") === "rush") {
      setRushOnly(true);
    }
  }, []);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 1023px)");
    const update = () => setUseSlipDialog(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!useSlipDialog) setSlipDialogOpen(false);
  }, [useSlipDialog]);

  const handleSelectSlip = useCallback(
    (id: string) => {
      setSelectedId(id);
      if (useSlipDialog) setSlipDialogOpen(true);
    },
    [useSlipDialog]
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchStockOutSlips();
      setTodaySlips(data.today);
      setRecentSlips(data.recent);
      const ids = new Set([...data.today, ...data.recent].map((slip) => slip.id));
      setSelectedId((current) => (current && ids.has(current) ? current : null));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load slips.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const isRushSlip = useCallback(
    (slip: StockOutSlipWithDetails) =>
      (slip.bill_no ?? "").trim().toUpperCase().startsWith("RUSH-"),
    []
  );

  const visibleTodaySlips = useMemo(
    () => (rushOnly ? todaySlips.filter(isRushSlip) : todaySlips),
    [todaySlips, rushOnly, isRushSlip]
  );

  const visibleRecentSlips = useMemo(
    () => (rushOnly ? recentSlips.filter(isRushSlip) : recentSlips),
    [recentSlips, rushOnly, isRushSlip]
  );

  const rushCount = useMemo(
    () =>
      todaySlips.filter(isRushSlip).length +
      recentSlips.filter(isRushSlip).length,
    [todaySlips, recentSlips, isRushSlip]
  );

  const slips = useMemo(
    () => [...todaySlips, ...recentSlips],
    [todaySlips, recentSlips]
  );

  const selected = useMemo(
    () => slips.find((s) => s.id === selectedId) ?? null,
    [slips, selectedId]
  );

  const hasEdits = useMemo(
    () =>
      selected
        ? isStockOutSlipEditDirty(selected, editBiller, editBillNo, editBags)
        : false,
    [selected, editBiller, editBillNo, editBags]
  );

  useEffect(() => {
    if (!selected) return;
    setEditBiller(selected.biller_name ?? "");
    setEditBillNo(selected.bill_no ?? "");
    setEditBags(
      Object.fromEntries(
        selected.stock_out_slip_units.map((u) => [
          u.id,
          String(Math.round(u.bags_moved)),
        ])
      )
    );
    setSaveMessage(null);
  }, [selected]);

  const handleSave = async () => {
    if (!selected || !canEdit) return;
    setSaving(true);
    setSaveMessage(null);
    try {
      const unitEdits = selected.stock_out_slip_units
        .map((u) => {
          const next = Math.floor(Number(editBags[u.id]));
          return { id: u.id, bagsMoved: next, prev: Math.round(u.bags_moved) };
        })
        .filter((u) => Number.isFinite(u.bagsMoved) && u.bagsMoved !== u.prev)
        .map(({ id, bagsMoved }) => ({ id, bagsMoved }));

      const result = await updateStockOutSlip({
        id: selected.id,
        billerName: editBiller,
        billNo: editBillNo,
        units: unitEdits.length > 0 ? unitEdits : undefined,
      });
      if (!result.success || !result.data) {
        setSaveMessage(result.message);
        return;
      }
      replaceSlip(result.data);
      setSaveMessage("Saved.");
    } finally {
      setSaving(false);
    }
  };

  const replaceSlip = (next: StockOutSlipWithDetails) => {
    const swap = (prev: StockOutSlipWithDetails[]) =>
      prev.map((slip) => (slip.id === next.id ? next : slip));
    setTodaySlips(swap);
    setRecentSlips(swap);
  };

  const handleRemoveUnit = async () => {
    if (!selected || !removeUnit || !canEdit) return;
    setRemoving(true);
    setSaveMessage(null);
    try {
      const result = await updateStockOutSlip({
        id: selected.id,
        removeSlipUnitIds: [removeUnit.id],
      });
      if (!result.success || !result.data) {
        setSaveMessage(result.message);
        return;
      }
      replaceSlip(result.data);
      setSaveMessage(`Bale #${removeUnit.unitNumber} returned to stock.`);
      setRemoveUnit(null);
    } finally {
      setRemoving(false);
    }
  };

  const handleRemoveProduct = async () => {
    if (!selected || !removeProductId || !canEdit) return;
    setRemoving(true);
    setSaveMessage(null);
    try {
      const result = await updateStockOutSlip({
        id: selected.id,
        removeProductId,
      });
      if (!result.success || !result.data) {
        setSaveMessage(result.message);
        return;
      }
      replaceSlip(result.data);
      setSaveMessage("Product returned to stock.");
      setRemoveProductId(null);
    } finally {
      setRemoving(false);
    }
  };

  const handlePrint = () => {
    setPrintOpen(true);
    setTimeout(() => window.print(), 200);
  };

  if (!isSupabaseConfigured()) {
    return (
      <DashboardLayout title="Stock Out Slips">
        <AlertBanner
          alert={{
            type: "info",
            message: "Configure Supabase in .env.local to view slips.",
          }}
        />
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout
      title="Stock Out Slips"
      subtitle="Session stock-outs by bill no and name"
      actions={
        <button
          type="button"
          onClick={() => void load()}
          className="flex items-center gap-2 rounded-xl border border-surface-border px-3 py-2 text-sm text-zinc-400 transition hover:bg-white/5 hover:text-zinc-200"
        >
          <RefreshCw className="h-4 w-4" />
          <span className="hidden sm:inline">Refresh</span>
        </button>
      }
    >
      <div className="mx-auto max-w-6xl space-y-6 animate-fade-in">
        {error && (
          <AlertBanner
            alert={{ type: "error", message: error }}
            onDismiss={() => setError(null)}
          />
        )}

        {loading ? (
          <LoadingSpinner label="Loading slips…" />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setRushOnly(false)}
                className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                  !rushOnly
                    ? "border-accent bg-accent/15 text-accent"
                    : "border-surface-border text-zinc-400 hover:text-zinc-200"
                }`}
              >
                All slips ({todaySlips.length + recentSlips.length})
              </button>
              <button
                type="button"
                onClick={() => setRushOnly(true)}
                className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                  rushOnly
                    ? "border-amber-500 bg-amber-500/15 text-amber-400"
                    : "border-surface-border text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Rush · pending bill ({rushCount})
              </button>
            </div>

            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
              <div className="space-y-4">
                <SlipSection
                  title="Today"
                  slips={visibleTodaySlips}
                  empty={rushOnly ? "No pending rush slips today." : "No slips today."}
                  selectedId={selectedId}
                  onSelect={handleSelectSlip}
                />
                <SlipSection
                  title="Last 10"
                  slips={visibleRecentSlips}
                  empty={rushOnly ? "No earlier pending rush slips." : "No earlier slips."}
                  selectedId={selectedId}
                  onSelect={handleSelectSlip}
                />
              </div>

            <div className="hidden rounded-2xl border border-surface-border bg-surface-raised p-5 lg:block">
              {!selected ? (
                <p className="text-sm text-zinc-500">
                  Select a slip to view details.
                </p>
              ) : (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-xs uppercase tracking-wider text-zinc-500">
                        {selected.sale_channel}
                      </p>
                      <p className="mt-1 text-lg font-semibold text-zinc-100">
                        {Math.round(selected.total_bags)} bags
                      </p>
                      <p className="text-xs text-zinc-500">
                        {formatWhen(selected.confirmed_at)}
                        {selected.created_by_label
                          ? ` · ${selected.created_by_label}`
                          : ""}
                      </p>
                    </div>
                    {canEdit && (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setAddOpen(true)}
                          className="inline-flex items-center gap-2 rounded-xl bg-accent px-3 py-2 text-sm font-medium text-white hover:bg-accent-muted"
                        >
                          <Plus className="h-4 w-4" />
                          Add
                        </button>
                        <button
                          type="button"
                          onClick={handlePrint}
                          className="inline-flex items-center gap-2 rounded-xl border border-surface-border px-3 py-2 text-sm text-zinc-300 transition hover:bg-white/5"
                        >
                          <Printer className="h-4 w-4" />
                          Print
                        </button>
                      </div>
                    )}
                  </div>

                  {canEdit ? (
                    <div className="space-y-3 rounded-xl border border-surface-border bg-surface-overlay/40 p-4">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="block space-y-1">
                          <span className="text-xs text-zinc-400">Name</span>
                          <input
                            className={inputClass}
                            value={editBiller}
                            onChange={(e) => setEditBiller(e.target.value)}
                            disabled={saving}
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-xs font-medium text-accent">
                            <FieldLabel required>Bill No</FieldLabel>
                          </span>
                          <input
                            className={`${inputClass} border-l-[3px] border-l-accent`}
                            value={editBillNo}
                            onChange={(e) => setEditBillNo(e.target.value)}
                            disabled={saving}
                          />
                        </label>
                      </div>
                      <p className="text-[11px] text-zinc-500">
                        Fix bag qty per bale, remove one bale with the trash icon, or remove a whole product. Add is for a bale that was missed.
                      </p>
                      {(hasEdits || saving || saveMessage) && (
                        <div className="flex items-center gap-3">
                          {hasEdits || saving ? (
                            <button
                              type="button"
                              onClick={() => void handleSave()}
                              disabled={saving || !hasEdits}
                              className="inline-flex items-center gap-2 rounded-xl bg-accent px-3 py-2 text-sm font-medium text-white hover:bg-accent-muted disabled:opacity-50"
                            >
                              <Save className="h-4 w-4" />
                              {saving ? "Saving…" : "Save"}
                            </button>
                          ) : null}
                          {saveMessage ? (
                            <span className="text-xs text-zinc-400">
                              {saveMessage}
                            </span>
                          ) : null}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="grid gap-2 text-sm sm:grid-cols-2">
                      <p>
                        <span className="text-zinc-500">Name: </span>
                        {selected.biller_name?.trim() || "—"}
                      </p>
                      <p>
                        <span className="text-zinc-500">Bill No: </span>
                        {selected.bill_no?.trim() || "—"}
                      </p>
                    </div>
                  )}

                  <ul className="space-y-3">
                    {selected.stock_out_slip_lines.map((line) => {
                      const lineUnits = selected.stock_out_slip_units
                        .filter((u) => u.product_id === line.product_id)
                        .sort((a, b) => a.unit_number - b.unit_number);
                      return (
                        <li
                          key={line.id}
                          className="rounded-xl border border-surface-border px-4 py-3"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="font-semibold tabular-nums text-zinc-100">
                                {line.products?.product_code ?? "—"}
                              </p>
                              <p className="truncate text-xs text-zinc-500">
                                {[
                                  line.products?.size?.trim()
                                    ? `Size ${line.products.size.trim()}`
                                    : null,
                                  line.products?.name,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <span className="rounded-lg bg-danger/15 px-2.5 py-1 text-sm font-semibold tabular-nums text-danger">
                                {Math.round(line.bag_count)}
                              </span>
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => setRemoveProductId(line.product_id)}
                                  disabled={saving || removing}
                                  className="inline-flex items-center gap-1 rounded-lg border border-danger/40 px-2 py-1 text-xs text-danger hover:bg-danger/10 disabled:opacity-50"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  Remove
                                </button>
                              )}
                            </div>
                          </div>
                          {lineUnits.length > 0 && (
                            <ul className="mt-3 space-y-2 border-t border-surface-border pt-3">
                              {lineUnits.map((u) =>
                                canEdit ? (
                                  <SlipBaleEditRow
                                    key={u.id}
                                    slipUnitId={u.id}
                                    unitNumber={u.unit_number}
                                    bagsValue={editBags[u.id] ?? ""}
                                    onBagsChange={(id, value) =>
                                      setEditBags((prev) => ({
                                        ...prev,
                                        [id]: value,
                                      }))
                                    }
                                    onRemove={(id, unitNumber) =>
                                      setRemoveUnit({ id, unitNumber })
                                    }
                                    disabled={saving || removing}
                                  />
                                ) : (
                                  <li
                                    key={u.id}
                                    className="flex items-center justify-between gap-3"
                                  >
                                    <span className="text-xs text-zinc-500">
                                      Bale #{u.unit_number}
                                    </span>
                                    <span className="text-sm tabular-nums text-zinc-200">
                                      {Math.round(u.bags_moved)} bags
                                    </span>
                                  </li>
                                )
                              )}
                            </ul>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          </div>
          </div>
        )}
      </div>

      <StockOutSlipManageDialog
        open={slipDialogOpen && useSlipDialog && Boolean(selectedId)}
        slipId={selectedId}
        initialSlip={selected}
        onClose={() => {
          setSlipDialogOpen(false);
          setSelectedId(null);
        }}
        onUpdated={replaceSlip}
      />

      {selected && (
        <AddSlipGoodsDialog
          open={addOpen}
          slipId={selected.id}
          onClose={() => setAddOpen(false)}
          onAdded={replaceSlip}
        />
      )}

      <ConfirmDialog
        open={Boolean(removeUnit)}
        onClose={() => {
          if (!removing) setRemoveUnit(null);
        }}
        onConfirm={() => void handleRemoveUnit()}
        title={
          removeUnit ? `Remove bale #${removeUnit.unitNumber}?` : "Remove bale?"
        }
        message="This bale leaves the slip and its bags return to warehouse stock."
        confirmLabel="Remove bale"
        loading={removing}
        destructive
      />

      <ConfirmDialog
        open={Boolean(removeProductId)}
        onClose={() => {
          if (!removing) setRemoveProductId(null);
        }}
        onConfirm={() => void handleRemoveProduct()}
        title="Remove this product?"
        message="Every bale of this product leaves the bill and returns to warehouse stock."
        confirmLabel="Remove and restock"
        loading={removing}
        destructive
      />

      {printOpen && selected && (
        <div className="fixed inset-0 z-[60] overflow-auto bg-white print:static print:z-auto">
          <div className="flex justify-end gap-2 p-4 print:hidden">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 rounded-xl bg-zinc-900 px-4 py-2 text-sm text-white"
            >
              <Printer className="h-4 w-4" />
              Print
            </button>
            <button
              type="button"
              onClick={() => setPrintOpen(false)}
              className="inline-flex items-center gap-2 rounded-xl border border-zinc-300 px-4 py-2 text-sm text-zinc-700"
            >
              <X className="h-4 w-4" />
              Close
            </button>
          </div>
          <StockOutSlipPrintView slip={selected} />
        </div>
      )}
    </DashboardLayout>
  );
}
