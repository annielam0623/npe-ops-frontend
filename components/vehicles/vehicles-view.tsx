"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { byTick } from "@/lib/by-tick";
import { usePermissions } from "@/lib/staff-permissions";
import type { ActionResult } from "@/components/ui/action-result";
import {
  BTN_SUBMIT_CLASS,
  BTN_EDIT_CLASS,
  BTN_OFF_CLASS,
  BTN_ON_CLASS,
  BTN_SAVE_XS_CLASS,
  CARD_CLASS,
  CARD_HEADER_CLASS,
  CARD_TITLE_CLASS,
  FORM_INPUT_CLASS,
  HEADER_SEARCH_CLASS,
  INLINE_INPUT_CLASS,
  LegacyHowTo,
  LegacyPageHeader,
  resultClass,
  TD_CLASS,
  TH_CLASS,
  TBODY_CLASS,
  TR_CLASS,
  TR_HOVER,
} from "@/components/pickup-locations/legacy-ui";
import { BulkImportButton } from "@/components/ui/bulk-import";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorBanner, Panel } from "@/components/ui/panel";
import { describeError, isStatus } from "@/lib/api-errors";
import { fetchCurrentUser } from "@/lib/auth-api";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";
import { cn } from "@/lib/utils";
import {
  bulkErrorsOf,
  createVehicle,
  CUSTOM_VALUE_MAX,
  fetchVehicles,
  NOTES_MAX,
  normalizeVanNo,
  SAMSARA_PREFIX,
  setVehicleActive,
  updateVehicle,
  updateVehicles,
  VAN_NO_MAX,
  vehicleLiveUrl,
} from "@/lib/vehicles-api";
import type { Vehicle, VehicleColumn, VehicleInput } from "@/types";

import { ExtraColumns } from "./extra-columns";
import { usePhoneCollapse } from "@/components/ui/phone";
import { VehicleImportPanel } from "./import-panel";
import { VehicleLog } from "./vehicle-log";

type ViewState =
  | { kind: "loading" }
  | { kind: "forbidden" }
  | { kind: "error"; message: string }
  | { kind: "ready"; vehicles: Vehicle[]; columns: VehicleColumn[] };

interface Draft {
  van_no: string;
  samsara_url: string;
  seats: string;
  caps: string;
  notes: string;
  /** 只放显示着的自加列（隐藏列不送：服务端「没送的列原样留着」）。 */
  custom: Record<string, string>;
}

interface EditState {
  draft: Draft;
  saving: boolean;
  error: string | null;
}

type Banner = { tone: "ok" | "error"; text: string } | null;

const EMPTY_DRAFT: Draft = {
  van_no: "",
  samsara_url: "",
  seats: "",
  caps: "",
  notes: "",
  custom: {},
};

function draftOf(v: Vehicle, cols: VehicleColumn[]): Draft {
  const custom: Record<string, string> = {};
  for (const c of cols) custom[c.id] = v.custom[c.id] ?? "";
  return {
    van_no: v.van_no,
    samsara_url: v.samsara_url,
    seats: v.seats == null ? "" : String(v.seats),
    caps: v.caps == null ? "" : String(v.caps),
    notes: v.notes,
    custom,
  };
}

const norm = (s: string | null | undefined) => String(s ?? "").trim();

/** 这一行改没改过（Save all 只送改过的；同旧页面）。 */
function changed(v: Vehicle, d: Draft): boolean {
  if (
    normalizeVanNo(d.van_no) !== v.van_no ||
    norm(d.samsara_url) !== v.samsara_url ||
    norm(d.seats) !== (v.seats == null ? "" : String(v.seats)) ||
    norm(d.caps) !== (v.caps == null ? "" : String(v.caps)) ||
    norm(d.notes) !== v.notes
  )
    return true;
  return Object.keys(d.custom).some(
    (k) => norm(d.custom[k]) !== (v.custom[k] ?? ""),
  );
}

function inputOf(d: Draft): VehicleInput {
  return {
    van_no: d.van_no,
    samsara_url: d.samsara_url,
    seats: d.seats,
    caps: d.caps,
    notes: d.notes,
    custom: d.custom,
  };
}

export function VehiclesView() {
  const [view, setView] = useState<ViewState>({ kind: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  // 手机上「+ Add Vehicle」默认收起，先给列表（Annie 2026-11-01 题 2 同意推荐）。
  const addFold = usePhoneCollapse();
  const [search, setSearch] = useState("");
  const [addDraft, setAddDraft] = useState<Draft>(EMPTY_DRAFT);
  const [adding, setAdding] = useState(false);
  const [addResult, setAddResult] = useState<Banner>(null);
  const [edits, setEdits] = useState<Record<number, EditState>>({});
  /** Edit all：所有行都打开，存只有 Save all。 */
  const [bulk, setBulk] = useState(false);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkResult, setBulkResult] = useState<Banner>(null);
  const [rename, setRename] = useState<
    | { kind: "one"; vehicle: Vehicle; newNo: string }
    | { kind: "all"; list: string[]; rows: (VehicleInput & { id: number })[] }
    | null
  >(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [logVersion, setLogVersion] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  const redirectingRef = useRef(false);

  const redirectToLogin = useCallback(() => {
    if (!redirectingRef.current) {
      redirectingRef.current = true;
      window.location.href = buildLegacyLoginRedirectUrl(window.location.href);
    }
  }, []);

  // 全部按照勾选（Annie 2026-10-30 置顶 10c）：开关开着按勾（settings.vehicles，同后端接口），关着照旧；Super Admin 全过。
  const tickPerms = usePermissions();
  const tickPermsRef = useRef(tickPerms);
  tickPermsRef.current = tickPerms;
  useEffect(() => {
    // 权限读完再判断（开关开着时要按勾）。
    if (!tickPerms.ready) return;
    const controller = new AbortController();
    const { signal } = controller;
    setView({ kind: "loading" });
    (async () => {
      try {
        const me = await fetchCurrentUser(signal);
        if (signal.aborted) return;
        if (
          !byTick(tickPermsRef.current, "settings.vehicles", {
            superAdmin: !!me.is_superadmin,
          })
        ) {
          setView({ kind: "forbidden" });
          return;
        }
        const data = await fetchVehicles(signal);
        if (!signal.aborted) setView({ kind: "ready", ...data });
      } catch (error) {
        if (signal.aborted) return;
        if (isStatus(error, 401)) redirectToLogin();
        else if (isStatus(error, 403)) setView({ kind: "forbidden" });
        else setView({ kind: "error", message: describeError(error) });
      }
    })();
    return () => controller.abort();
  }, [reloadKey, redirectToLogin, tickPerms.ready, tickPerms.active]);

  const vehicles = view.kind === "ready" ? view.vehicles : [];
  const columns = view.kind === "ready" ? view.columns : [];
  const shownCols = columns.filter((c) => !c.is_hidden);
  // G363 Q3 B（Annie 11-23「2 同意推荐，动手」）：车型那一列（按后端的 is_model 标记找，不看列名）打字时
  // 下面列出已经用过的车型（还是文字框，新的也能打）。Annie 同日：车型不会变，不要 Model from 日期 / History。
  const modelCol = shownCols.find((c) => c.is_model) ?? null;
  const usedModels = modelCol
    ? [
        ...new Set(
          vehicles
            .map((v) => norm(v.custom[String(modelCol.id)]))
            .filter(Boolean),
        ),
      ].sort((a, b) => a.localeCompare(b))
    : [];

  async function refresh() {
    setLogVersion((v) => v + 1);
    try {
      const data = await fetchVehicles();
      setView({ kind: "ready", ...data });
      // 正在编辑的行补上新显示的列（加列 / Show 之后）。
      const shown = data.columns.filter((c) => !c.is_hidden);
      setEdits((all) => {
        const next: Record<number, EditState> = {};
        for (const [id, e] of Object.entries(all)) {
          const v = data.vehicles.find((x) => x.id === Number(id));
          if (!v) continue;
          const custom: Record<string, string> = {};
          for (const c of shown)
            custom[c.id] = e.draft.custom[c.id] ?? v.custom[c.id] ?? "";
          next[Number(id)] = { ...e, draft: { ...e.draft, custom } };
        }
        return next;
      });
    } catch (error) {
      if (isStatus(error, 401)) redirectToLogin();
      else setActionError(`Could not reload the list: ${describeError(error)}`);
    }
  }

  function messageOf(error: unknown): string {
    return error instanceof TypeError
      ? "Could not reach the server. Check your connection and try again - nothing was changed."
      : describeError(error);
  }

  async function addVehicle() {
    if (adding) return;
    setAdding(true);
    setAddResult(null);
    try {
      const v = await createVehicle({
        van_no: addDraft.van_no,
        samsara_url: addDraft.samsara_url,
        seats: addDraft.seats,
        caps: addDraft.caps,
        notes: addDraft.notes,
      });
      setAddDraft(EMPTY_DRAFT);
      setAddResult({
        tone: "ok",
        text: `✓ Added vehicle ${v.van_no}. It is now in the Dispatch vehicle list.`,
      });
      void refresh();
    } catch (error) {
      if (isStatus(error, 401)) {
        redirectToLogin();
        return;
      }
      setAddResult({ tone: "error", text: messageOf(error) });
    } finally {
      setAdding(false);
    }
  }

  function setEdit(id: number, patch: Partial<EditState> | null) {
    setEdits((all) => {
      const next = { ...all };
      if (patch === null) delete next[id];
      else if (next[id]) next[id] = { ...next[id], ...patch };
      return next;
    });
  }

  async function doSave(
    v: Vehicle,
    confirmRename: boolean,
  ): Promise<ActionResult> {
    const edit = edits[v.id];
    if (!edit) return { status: "ok" };
    setEdit(v.id, { saving: true, error: null });
    const input = inputOf(edit.draft);
    if (confirmRename) input.confirm_rename = true;
    try {
      await updateVehicle(v.id, input);
    } catch (error) {
      if (isStatus(error, 401)) {
        redirectToLogin();
        return { status: "redirecting" };
      }
      const message = messageOf(error);
      setEdit(v.id, { saving: false, error: message });
      return { status: "error", message };
    }
    setEdit(v.id, null);
    setRename(null);
    void refresh();
    return { status: "ok" };
  }

  function save(v: Vehicle) {
    const edit = edits[v.id];
    if (!edit || edit.saving) return;
    const newNo = normalizeVanNo(edit.draft.van_no);
    // 改车号先提醒；后端也要求带 confirm_rename。
    if (newNo && newNo !== v.van_no) {
      setRename({ kind: "one", vehicle: v, newNo });
      return;
    }
    void doSave(v, false);
  }

  function startBulk() {
    setEdits((all) => {
      const next = { ...all };
      for (const v of vehicles) {
        if (!next[v.id])
          next[v.id] = {
            draft: draftOf(v, shownCols),
            saving: false,
            error: null,
          };
      }
      return next;
    });
    setBulk(true);
    setBulkResult(null);
  }

  function cancelBulk() {
    setEdits({});
    setBulk(false);
    setBulkResult(null);
  }

  function saveAll() {
    if (bulkSaving) return;
    const rows: (VehicleInput & { id: number })[] = [];
    const renames: string[] = [];
    setEdits((all) => {
      const next = { ...all };
      for (const id of Object.keys(next))
        next[Number(id)] = { ...next[Number(id)], error: null };
      return next;
    });
    for (const v of vehicles) {
      const e = edits[v.id];
      if (!e || !changed(v, e.draft)) continue;
      const row: VehicleInput & { id: number } = {
        ...inputOf(e.draft),
        id: v.id,
      };
      const newNo = normalizeVanNo(e.draft.van_no);
      if (newNo && newNo !== v.van_no) {
        renames.push(`${v.van_no} to ${newNo}`);
        row.confirm_rename = true;
      }
      rows.push(row);
    }
    if (!rows.length) {
      setEdits({});
      setBulk(false);
      setBulkResult({ tone: "ok", text: "Nothing was changed." });
      return;
    }
    if (renames.length) {
      setRename({ kind: "all", list: renames, rows });
      return;
    }
    void doSaveAll(rows);
  }

  async function doSaveAll(
    rows: (VehicleInput & { id: number })[],
  ): Promise<ActionResult> {
    setBulkSaving(true);
    setBulkResult(null);
    try {
      const saved = await updateVehicles(rows);
      setEdits({});
      setBulk(false);
      setRename(null);
      setBulkResult({
        tone: "ok",
        text: `✓ Saved ${saved} ${saved === 1 ? "vehicle" : "vehicles"}.`,
      });
      void refresh();
      return { status: "ok" };
    } catch (error) {
      if (isStatus(error, 401)) {
        redirectToLogin();
        return { status: "redirecting" };
      }
      setRename(null);
      const bulkErr = bulkErrorsOf(error);
      if (bulkErr) {
        // 出错的行标红、原因写在行里；搜索清掉，免得出错的行被藏起来。
        setEdits((all) => {
          const next = { ...all };
          for (const [id, msg] of Object.entries(bulkErr.errors)) {
            if (next[Number(id)])
              next[Number(id)] = { ...next[Number(id)], error: msg };
          }
          return next;
        });
        if (Object.keys(bulkErr.errors).length) setSearch("");
        setBulkResult({ tone: "error", text: bulkErr.message });
      } else {
        setBulkResult({
          tone: "error",
          text: `${messageOf(error)} Nothing was saved.`,
        });
      }
      return { status: "ok" };
    } finally {
      setBulkSaving(false);
    }
  }

  async function toggleActive(v: Vehicle) {
    setBusyId(v.id);
    setActionError(null);
    try {
      await setVehicleActive(v.id, !v.is_active);
      await refresh();
    } catch (error) {
      if (isStatus(error, 401)) {
        redirectToLogin();
        return;
      }
      setActionError(
        `Could not ${v.is_active ? "deactivate" : "reactivate"} ${v.van_no}: ${messageOf(error)}`,
      );
    } finally {
      setBusyId(null);
    }
  }

  const q = search.trim().toLowerCase();
  // 单台在编辑的行不被搜索藏掉（Edit all 时照常按搜索过滤，同旧页面）；搜索也搜自加列的内容。
  const visible = vehicles.filter((v) => {
    if (edits[v.id] && !bulk) return true;
    if (!q) return true;
    const hay = `${v.van_no} ${v.notes} ${Object.values(v.custom).join(" ")}`;
    return hay.toLowerCase().includes(q);
  });
  const activeCount = vehicles.filter((v) => v.is_active).length;
  const colCount = 8 + shownCols.length;

  return (
    <main className="text-stone-800 night:text-white/90">
      <LegacyPageHeader
        title="🚐 Vehicles"
        count={
          view.kind === "ready"
            ? `${vehicles.length} vehicles · ${activeCount} active`
            : null
        }
      />

      {view.kind === "forbidden" ? (
        <Panel>
          <p className="font-medium text-stone-800 night:text-white/90">
            Admin access required
          </p>
          <p className="mt-1">Only admins can change the vehicle list.</p>
        </Panel>
      ) : view.kind === "error" ? (
        <ErrorBanner
          actionLabel="Retry"
          onAction={() => setReloadKey((k) => k + 1)}
        >
          Could not load vehicles: {view.message}
        </ErrorBanner>
      ) : (
        <>
          {/* How to use：电脑上照旧在最上面；手机上放到页面最底（Annie 2026-11-01 手机版规则）。 */}
          <div className="max-sm:hidden">
            <HowToUse />
          </div>

          <section className={CARD_CLASS}>
            <div className={CARD_HEADER_CLASS}>
              <h2 className={CARD_TITLE_CLASS}>
                <button
                  type="button"
                  onClick={addFold.toggle}
                  aria-expanded={addFold.open}
                  data-phone-fold="add-vehicle"
                  className="flex w-full items-center gap-2 text-left sm:pointer-events-none"
                >
                  + Add Vehicle
                  {addFold.caret}
                </button>
              </h2>
            </div>
            <div className={addFold.hide}>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void addVehicle();
              }}
              className="grid grid-cols-1 items-end gap-3 px-5 py-[18px] min-[901px]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto_auto_minmax(0,1.4fr)_auto]"
            >
              <Field label="Vehicle number *">
                <input
                  value={addDraft.van_no}
                  maxLength={VAN_NO_MAX}
                  placeholder="e.g. 2657"
                  autoComplete="off"
                  disabled={adding}
                  onChange={(e) =>
                    setAddDraft({ ...addDraft, van_no: e.target.value })
                  }
                  className={FORM_INPUT_CLASS}
                />
              </Field>
              <Field
                label="Samsara live-location link"
                hint={`Starts with ${SAMSARA_PREFIX} — leave empty if this vehicle has no GPS.`}
              >
                <input
                  value={addDraft.samsara_url}
                  placeholder={`${SAMSARA_PREFIX}o/...`}
                  autoComplete="off"
                  disabled={adding}
                  onChange={(e) =>
                    setAddDraft({ ...addDraft, samsara_url: e.target.value })
                  }
                  className={FORM_INPUT_CLASS}
                />
              </Field>
              <Field
                label="Seats"
                hint="Printed at the bottom of the bus manifest."
              >
                <input
                  type="number"
                  min={1}
                  max={99}
                  value={addDraft.seats}
                  placeholder="e.g. 54"
                  autoComplete="off"
                  disabled={adding}
                  onChange={(e) =>
                    setAddDraft({ ...addDraft, seats: e.target.value })
                  }
                  className={cn(FORM_INPUT_CLASS, "w-[90px] self-start")}
                />
              </Field>
              <Field
                label="Caps"
                hint="Most seats it can take. Dispatch can add seats up to this."
              >
                <input
                  type="number"
                  min={1}
                  max={99}
                  value={addDraft.caps}
                  placeholder="e.g. 56"
                  autoComplete="off"
                  disabled={adding}
                  data-veh-add-caps
                  onChange={(e) =>
                    setAddDraft({ ...addDraft, caps: e.target.value })
                  }
                  className={cn(FORM_INPUT_CLASS, "w-[90px] self-start")}
                />
              </Field>
              <Field label="Note">
                <input
                  value={addDraft.notes}
                  maxLength={NOTES_MAX}
                  placeholder="Optional"
                  autoComplete="off"
                  disabled={adding}
                  onChange={(e) =>
                    setAddDraft({ ...addDraft, notes: e.target.value })
                  }
                  className={FORM_INPUT_CLASS}
                />
              </Field>
              <button
                type="submit"
                disabled={adding || view.kind !== "ready"}
                className={BTN_SUBMIT_CLASS}
              >
                {adding ? "Adding…" : "Add"}
              </button>
            </form>
            <div className="px-5 pb-3">
              {addResult ? (
                <span
                  role={addResult.tone === "error" ? "alert" : "status"}
                  className={resultClass(addResult.tone)}
                >
                  {addResult.text}
                </span>
              ) : null}
            </div>
            </div>
          </section>

          {view.kind === "ready" ? (
            <ExtraColumns
              columns={columns}
              onChanged={() => refresh()}
              onUnauthorized={redirectToLogin}
            />
          ) : null}

          {actionError ? (
            <div className="mb-5">
              <ErrorBanner
                actionLabel="Dismiss"
                onAction={() => setActionError(null)}
              >
                {actionError}
              </ErrorBanner>
            </div>
          ) : null}

          {importOpen ? (
            <VehicleImportPanel
              vehicles={vehicles}
              columns={columns}
              onClose={() => setImportOpen(false)}
              onSaved={() => void refresh()}
              onUnauthorized={redirectToLogin}
            />
          ) : null}

          <section className={CARD_CLASS}>
            <div className={CARD_HEADER_CLASS}>
              <h2 className={CARD_TITLE_CLASS}>All Vehicles</h2>
              <div className="flex flex-wrap items-center gap-1.5">
                {bulkResult ? (
                  <span
                    role={bulkResult.tone === "error" ? "alert" : "status"}
                    className={cn(
                      "text-[12px] font-medium",
                      bulkResult.tone === "ok"
                        ? "text-[#3B6D11] night:text-emerald-300"
                        : "text-[#A32D2D] night:text-red-300",
                    )}
                  >
                    {bulkResult.text}
                  </span>
                ) : null}
                {bulk ? (
                  <span className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      disabled={bulkSaving}
                      onClick={saveAll}
                      className={BTN_SAVE_XS_CLASS}
                    >
                      {bulkSaving ? "Saving…" : "Save all"}
                    </button>
                    <button
                      type="button"
                      disabled={bulkSaving}
                      onClick={cancelBulk}
                      className={BTN_EDIT_CLASS}
                    >
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={view.kind !== "ready" || !vehicles.length}
                    onClick={startBulk}
                    className={BTN_EDIT_CLASS}
                  >
                    Edit all
                  </button>
                )}
                {bulk ? null : (
                  <BulkImportButton
                    onClick={() => setImportOpen(true)}
                    disabled={view.kind !== "ready" || importOpen}
                  />
                )}
                <input
                  type="text"
                  value={search}
                  placeholder="Search…"
                  aria-label="Search vehicles"
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && search) setSearch("");
                  }}
                  className={HEADER_SEARCH_CLASS}
                />
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[12px]">
                <thead>
                  <tr>
                    <th className={cn(TH, "w-[13%]")}>Vehicle</th>
                    <th className={cn(TH, "w-[24%]")}>Live GPS</th>
                    <th
                      className={cn(TH, "w-[7%]")}
                      title="Default seats. Printed at the bottom of the bus manifest"
                    >
                      Seats
                    </th>
                    <th
                      className={cn(TH, "w-[6%]")}
                      title="Most seats this vehicle can take. Dispatch can add seats for a day up to this number"
                    >
                      Caps
                    </th>
                    {shownCols.map((c) => (
                      <th key={c.id} className={cn(TH, "min-w-[110px]")}>
                        {c.label}
                      </th>
                    ))}
                    <th className={cn(TH, "w-[18%]")}>Note</th>
                    <th
                      className={cn(TH, "w-[9%]")}
                      title="How many days this vehicle has been scheduled in Dispatch"
                    >
                      In Dispatch
                    </th>
                    <th className={cn(TH, "w-[7%]")}>Status</th>
                    <th className={cn(TH, "w-[14%]")}>Actions</th>
                  </tr>
                </thead>
                <tbody className={TBODY_CLASS}>
                  {view.kind === "loading" ? (
                    <EmptyRow
                      cols={colCount}
                      text="Loading…"
                      className="text-[#1a1a1a] night:text-white/35"
                    />
                  ) : visible.length === 0 ? (
                    <EmptyRow
                      cols={colCount}
                      text={
                        vehicles.length === 0
                          ? "No vehicles yet."
                          : "No vehicle matches the search."
                      }
                    />
                  ) : (
                    visible.map((v) => (
                      <VehicleRow
                        key={v.id}
                        vehicle={v}
                        cols={shownCols}
                        edit={edits[v.id]}
                        bulk={bulk}
                        locked={bulkSaving}
                        busy={busyId === v.id}
                        modelColId={modelCol?.id ?? null}
                        onEdit={() =>
                          setEdits((all) => ({
                            ...all,
                            [v.id]: {
                              draft: draftOf(v, shownCols),
                              saving: false,
                              error: null,
                            },
                          }))
                        }
                        onDraft={(draft) => setEdit(v.id, { draft })}
                        onSave={() => save(v)}
                        onCancel={() => setEdit(v.id, null)}
                        onToggle={() => void toggleActive(v)}
                      />
                    ))
                  )}
                </tbody>
              </table>
              {modelCol ? (
                <datalist id="vehicle-model-options">
                  {usedModels.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              ) : null}
            </div>
          </section>

          {view.kind === "ready" ? (
            <VehicleLog version={logVersion} onUnauthorized={redirectToLogin} />
          ) : null}
          <div className="sm:hidden">
            <HowToUse />
          </div>
        </>
      )}

      {rename?.kind === "one" ? (
        <ConfirmDialog
          title={`Change vehicle ${rename.vehicle.van_no} to ${rename.newNo}?`}
          confirmLabel="Change number"
          busyLabel="Saving…"
          onConfirm={() => doSave(rename.vehicle, true)}
          onClose={() => setRename(null)}
        >
          <p>
            Tracking links already sent to guests with {rename.vehicle.van_no}{" "}
            will no longer show the map. Use the new number in the morning list
            from now on.
          </p>
        </ConfirmDialog>
      ) : rename?.kind === "all" ? (
        <ConfirmDialog
          title={`Change vehicle ${rename.list.join(", ")}?`}
          confirmLabel="Save all"
          submit
          busyLabel="Saving…"
          onConfirm={() => doSaveAll(rename.rows)}
          onClose={() => setRename(null)}
        >
          <p>
            Tracking links already sent to guests with the old numbers will no
            longer show the map. Use the new numbers in the morning list from
            now on.
          </p>
        </ConfirmDialog>
      ) : null}
    </main>
  );
}

/** .veh-tbl thead td（vehicles.html 的表头字色 #888；2026-10-14 改 #1a1a1a）。 */
const TH = cn(TH_CLASS, "text-[#1a1a1a] night:text-white/55");

/** .form-group：label 12px、hint 11px（旧模板 #666 / #888，2026-10-14 改 #1a1a1a）。 */
function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-[5px]">
      <span className="text-[12px] font-medium text-[#1a1a1a] night:text-white/55">
        {label}
      </span>
      {children}
      {hint ? (
        <span className="text-[11px] leading-[1.5] text-[#1a1a1a] night:text-white/55">
          {hint}
        </span>
      ) : null}
    </label>
  );
}

function EmptyRow({
  text,
  cols,
  className,
}: {
  text: string;
  cols: number;
  className?: string;
}) {
  return (
    <tr>
      <td
        colSpan={cols}
        className={cn(
          "p-5 text-center",
          className ?? "text-[#1a1a1a] night:text-white/35",
        )}
      >
        {text}
      </td>
    </tr>
  );
}

/** .pill（+ gps / nogps / on / off） */
const PILL =
  "inline-block rounded-full px-2 py-0.5 text-[10.5px] font-semibold whitespace-nowrap";
const MUTED = <span className="text-[#1a1a1a] night:text-white/35">-</span>;

function VehicleRow({
  vehicle: v,
  cols,
  edit,
  bulk,
  locked,
  busy,
  modelColId,
  onEdit,
  onDraft,
  onSave,
  onCancel,
  onToggle,
}: {
  vehicle: Vehicle;
  cols: VehicleColumn[];
  edit: EditState | undefined;
  bulk: boolean;
  locked: boolean;
  busy: boolean;
  /** G363：车型那一列的 id（没有 = null）：编辑时这一格给已用过的车型提示。 */
  modelColId: number | null;
  onEdit: () => void;
  onDraft: (draft: Draft) => void;
  onSave: () => void;
  onCancel: () => void;
  onToggle: () => void;
}) {
  const days = v.scheduled_days
    ? `${v.scheduled_days} ${v.scheduled_days === 1 ? "day" : "days"}`
    : MUTED;
  const status = v.is_active ? (
    <span
      className={cn(
        PILL,
        "bg-[#e6f4ec] text-[#1e6b43] night:bg-emerald-400/10 night:text-emerald-300",
      )}
    >
      Active
    </span>
  ) : (
    <span
      className={cn(
        PILL,
        "bg-[#f0f0ee] text-[#1a1a1a] night:bg-white/[.03] night:text-white/55",
      )}
    >
      Inactive
    </span>
  );
  const rowClass = cn(
    TR_CLASS,
    !v.is_active && "opacity-55",
    edit?.error ? "bg-[#fdecec] night:bg-red-500/10" : TR_HOVER,
  );

  if (edit) {
    const d = edit.draft;
    const dis = edit.saving || locked;
    return (
      <tr data-id={v.id} className={rowClass}>
        <td className={TD_CLASS}>
          <input
            aria-label="Vehicle number"
            value={d.van_no}
            maxLength={VAN_NO_MAX}
            disabled={dis}
            onChange={(e) => onDraft({ ...d, van_no: e.target.value })}
            className={INLINE_INPUT_CLASS}
          />
        </td>
        <td className={TD_CLASS}>
          <input
            aria-label="Samsara link"
            value={d.samsara_url}
            placeholder="Empty = no GPS"
            disabled={dis}
            onChange={(e) => onDraft({ ...d, samsara_url: e.target.value })}
            className={INLINE_INPUT_CLASS}
          />
        </td>
        <td className={TD_CLASS}>
          <input
            aria-label="Seats"
            type="number"
            min={1}
            max={99}
            value={d.seats}
            disabled={dis}
            onChange={(e) => onDraft({ ...d, seats: e.target.value })}
            className={INLINE_INPUT_CLASS}
          />
        </td>
        <td className={TD_CLASS}>
          <input
            aria-label="Caps"
            type="number"
            min={1}
            max={99}
            value={d.caps}
            disabled={dis}
            onChange={(e) => onDraft({ ...d, caps: e.target.value })}
            className={INLINE_INPUT_CLASS}
          />
        </td>
        {cols.map((c) => (
          <td key={c.id} className={cn(TD_CLASS, "min-w-[110px]")}>
            <input
              aria-label={c.label}
              data-c={c.id}
              value={d.custom[c.id] ?? ""}
              maxLength={CUSTOM_VALUE_MAX}
              disabled={dis}
              list={c.id === modelColId ? "vehicle-model-options" : undefined}
              autoComplete={c.id === modelColId ? "off" : undefined}
              onChange={(e) =>
                onDraft({
                  ...d,
                  custom: { ...d.custom, [c.id]: e.target.value },
                })
              }
              className={INLINE_INPUT_CLASS}
            />
          </td>
        ))}
        <td className={TD_CLASS}>
          <input
            aria-label="Note"
            value={d.notes}
            maxLength={NOTES_MAX}
            disabled={dis}
            onChange={(e) => onDraft({ ...d, notes: e.target.value })}
            className={INLINE_INPUT_CLASS}
          />
          {edit.error ? (
            <p
              role="alert"
              className="mt-1 text-[11px] text-[#A32D2D] night:text-red-300"
            >
              {edit.error}
            </p>
          ) : null}
        </td>
        <td className={TD_CLASS}>{days}</td>
        <td className={TD_CLASS}>{status}</td>
        <td className={TD_CLASS}>
          {bulk ? (
            <span className="text-[#1a1a1a] night:text-white/35">
              Save all above
            </span>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                disabled={dis}
                onClick={onSave}
                className={BTN_SAVE_XS_CLASS}
              >
                {edit.saving ? "Saving…" : "Save"}
              </button>
              <button
                type="button"
                disabled={dis}
                onClick={onCancel}
                className={BTN_EDIT_CLASS}
              >
                Cancel
              </button>
            </div>
          )}
        </td>
      </tr>
    );
  }

  return (
    <tr data-id={v.id} className={rowClass}>
      <td
        className={cn(
          TD_CLASS,
          "text-[13px] font-semibold text-[#1a1a1a] tabular-nums night:text-white/90",
        )}
      >
        {v.van_no}
      </td>
      <td className={TD_CLASS}>
        {v.samsara_url ? (
          <>
            <span
              className={cn(
                PILL,
                "bg-[#e6f4ec] text-[#1e6b43] night:bg-emerald-400/10 night:text-emerald-300",
              )}
            >
              Live GPS
            </span>
            {/* 只有真正的 Samsara https 链接才做成可点的（后端也只收这种）；点了走旧后台的当天临时链接入口。 */}
            {v.samsara_url.startsWith(SAMSARA_PREFIX) ? (
              <a
                href={vehicleLiveUrl(v.van_no)}
                target="_blank"
                rel="noopener noreferrer"
                className="ml-1.5 text-[11px] text-[#1d5fbf] no-underline hover:underline night:text-sky-300"
              >
                Open map
              </a>
            ) : null}
          </>
        ) : (
          <span
            className={cn(
              PILL,
              "bg-[#fdf6e7] text-[#8a5a00] night:bg-amber-400/10 night:text-amber-200",
            )}
          >
            No GPS
          </span>
        )}
      </td>
      <td className={TD_CLASS}>{v.seats ?? MUTED}</td>
      <td className={TD_CLASS} data-veh-caps>
        {v.caps ?? MUTED}
      </td>
      {cols.map((c) => (
        <td
          key={c.id}
          className={cn(TD_CLASS, "min-w-[110px] [overflow-wrap:anywhere]")}
        >
          {v.custom[c.id] || MUTED}
        </td>
      ))}
      <td className={cn(TD_CLASS, "[overflow-wrap:anywhere]")}>
        {v.notes || MUTED}
      </td>
      <td className={TD_CLASS}>{days}</td>
      <td className={TD_CLASS}>{status}</td>
      <td className={TD_CLASS}>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={onEdit} className={BTN_EDIT_CLASS}>
            Edit
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onToggle}
            className={v.is_active ? BTN_OFF_CLASS : BTN_ON_CLASS}
          >
            {v.is_active ? "Deactivate" : "Reactivate"}
          </button>
        </div>
      </td>
    </tr>
  );
}

function HowToUse() {
  return (
    <LegacyHowTo
      title="How to use — Vehicles"
      footer="If a save does not work, a message says why (for example the number is already in the list, or the link is not a Samsara link). Nothing is changed."
    >
      <li>
        Add a vehicle: type its number (the only box you must fill), paste its
        Samsara live-location link if it has GPS, then click Add. It appears in
        the list below and in the vehicle dropdown in Dispatch.
      </li>
      <li>
        The Samsara link is what guests see when they open their tracking link.
        Leave it empty for a vehicle with no GPS: guests then see the pickup
        details without a live map.
      </li>
      <li>
        Seats: the default number of seats. It is printed as TOTAL # OF PAX at
        the bottom of the bus manifest, and the manifest works out the seats
        left from it. Leave it empty and those boxes show a dash.
      </li>
      <li>
        Caps: the most seats this vehicle can take. In Dispatch, staff can add
        seats to this vehicle for one day, up to Caps. Caps can&rsquo;t be less
        than Seats. Leave it empty if the vehicle can&rsquo;t take more than its
        seats.
      </li>
      <li>
        Change a vehicle: click Edit, change the boxes, then Save. Cancel closes
        that row without saving. Changing the number asks you to confirm first,
        because tracking links already sent with the old number will stop
        showing the map.
      </li>
      <li>
        Change many vehicles at once: click Edit all above the list. Every row
        opens. Change what you need, then click Save all. If one row has a
        problem, nothing is saved: that row turns red with the reason. Fix it
        and click Save all again. Cancel closes all rows without saving.
      </li>
      <li>
        Add your own column: under Extra columns, type a name (for example
        Plate) and click Add column. It appears in the list. Fill it in with
        Edit or Edit all. These columns are only for reading on this page,
        except Model, which guide pay uses (see below).
      </li>
      <li>
        Model: Payroll uses this column to pay the vehicle extra to
        driver-guides (for example Sprinter, Mini Van, SUV; the amounts are
        under Human Resource › Payroll › Pay rates › Vehicle extras). Type the
        model the same way every time, like Sprinter: while you type, the
        models already used are listed under the box to pick from.
      </li>
      <li>
        If a change would change guide pay on locked days, it is not saved:
        the row turns red with the reason. For example, a vehicle number that
        is on locked pay can&rsquo;t be changed or used for a new vehicle. Ask
        an Admin to unlock those days first.
      </li>
      <li>
        Rename changes a column&rsquo;s name; what was filled in stays. Hide
        takes the column off the list but keeps what was filled in; Show brings
        it back. Columns are never deleted.
      </li>
      <li>
        Deactivate: the vehicle stops appearing in Dispatch. Days already
        scheduled with it stay as they are, and guests who already have its
        tracking link can still open the map. Reactivate brings it back.
        Vehicles are never deleted.
      </li>
      <li>
        Change or add many vehicles at once: click ⬆ Import, then ⬇ Download
        template (every vehicle, same columns). Change or add rows in Excel,
        choose the file, check the preview, then click Save. Rows are matched by
        the vehicle number; a blank cell never clears a box; rows marked Error
        are not saved.
      </li>
      <li>
        If the list is wider than the window, scroll it sideways to see the
        columns on the right.
      </li>
    </LegacyHowTo>
  );
}
