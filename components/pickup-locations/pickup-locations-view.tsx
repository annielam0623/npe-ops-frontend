"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { byTick } from "@/lib/by-tick";
import { usePermissions } from "@/lib/staff-permissions";
import type { ActionResult } from "@/components/ui/action-result";
import { BulkImportButton } from "@/components/ui/bulk-import";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorBanner, Panel } from "@/components/ui/panel";
import { usePhoneCollapse } from "@/components/ui/phone";
import { describeError, isStatus } from "@/lib/api-errors";
import { fetchCurrentUser } from "@/lib/auth-api";
import {
  createPickupLocation,
  deletePickupLocation,
  fetchPickupLocations,
  fetchShuttleRoutes,
  fetchShuttleSeasons,
  setPickupLocationActive,
  setPickupLocationDirection,
  setPickupLocationTourDeparture,
  setPickupLocationArrivalPoint,
  updatePickupLocation,
} from "@/lib/pickup-locations-api";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { cn } from "@/lib/utils";
import type { PickupLocation, ShuttleRoute, ShuttleSeason } from "@/types";

import { ActionLog } from "./action-log";
import { PickupImportPanel } from "./import-panel";
import {
  draftOf,
  emptyDraft,
  arrivalPointOf,
  inputOf,
  type LocationDraft,
  matchesSearch,
} from "./config";
import {
  BTN_SUBMIT_CLASS,
  CARD_CLASS,
  CARD_HEADER_CLASS,
  CARD_TITLE_CLASS,
  LegacyHowTo,
  LegacyPageHeader,
  resultClass,
} from "./legacy-ui";
import { LocationFields } from "./location-fields";
import { LocationSections, type SavedNote } from "./location-sections";
import {
  type LocationTypes,
  noType,
  TypeChecks,
  typeRequiredMessage,
} from "./location-type";
import { type EditState } from "./locations-table";
import { currentSeasons, routeNames, timesError } from "./shuttle-times";
import { TourPickupTimesCard } from "./tour-pickup-times";

type ViewState =
  | { kind: "loading" }
  | { kind: "forbidden" }
  | { kind: "error"; message: string }
  | { kind: "ready"; locations: PickupLocation[] };

type DialogState =
  | { kind: "deactivate"; loc: PickupLocation }
  | { kind: "delete"; loc: PickupLocation }
  | null;

type AddResult = { tone: "ok" | "error"; text: string } | null;

export function PickupLocationsView() {
  const [view, setView] = useState<ViewState>({ kind: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [search, setSearch] = useState("");
  const [addDraft, setAddDraft] = useState<LocationDraft>(emptyDraft);
  // 手机上 + Add New Location 默认收起（Annie 2026-11-01 手机版规则）。
  const addFold = usePhoneCollapse();
  const [adding, setAdding] = useState(false);
  const [addResult, setAddResult] = useState<AddResult>(null);
  const [edits, setEdits] = useState<Record<number, EditState>>({});
  const [dialog, setDialog] = useState<DialogState>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  /** 有改动成功就 +1：Action Log 据此重拉。 */
  const [logVersion, setLogVersion] = useState(0);
  // Shuttle 站的时间（preview v3）：全站共用的季节、线路下拉；后端还没有这组接口时是空的。
  const [seasons, setSeasons] = useState<ShuttleSeason[]>([]);
  const [routes, setRoutes] = useState<ShuttleRoute[]>([]);
  const [seasonsDirty, setSeasonsDirty] = useState(false);
  /** Tour pickup times 卡片里有没存的格子。 */
  const [tourTimesDirty, setTourTimesDirty] = useState(false);
  /** 后端已经有 tour-times 接口：How to use 出那几条。 */
  const [tourTimesOn, setTourTimesOn] = useState(false);
  const [savedNote, setSavedNote] = useState<SavedNote>(null);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const redirectingRef = useRef(false);
  const addOkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const redirectToLogin = useCallback(() => {
    if (!redirectingRef.current) {
      redirectingRef.current = true;
      window.location.href = buildLegacyLoginRedirectUrl(window.location.href);
    }
  }, []);

  const applyLoadError = useCallback(
    (error: unknown) => {
      if (isStatus(error, 401)) {
        redirectToLogin();
      } else if (isStatus(error, 403)) {
        setView({ kind: "forbidden" });
      } else {
        setView({ kind: "error", message: describeError(error) });
      }
    },
    [redirectToLogin],
  );

  // 全部按照勾选（Annie 2026-10-30 置顶 10c）：开关开着按勾（settings.pickup，同后端接口），关着照旧；Super Admin 全过。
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
        // 只有 admin 能管接客点（后端也会 403）。
        if (
          !byTick(tickPermsRef.current, "settings.pickup", {
            superAdmin: !!me.is_superadmin,
          })
        ) {
          setView({ kind: "forbidden" });
          return;
        }
        const locations = await fetchPickupLocations(signal);
        if (!signal.aborted) {
          setView({ kind: "ready", locations });
        }
        // 后端有类别了才去读季节、线路；读不到（还没上线 / 出错）就当没有，页面照样能用。
        if (locations.some((l) => l.is_tour_bus !== undefined)) {
          const [s, r] = await Promise.all([
            fetchShuttleSeasons(signal).catch(() => [] as ShuttleSeason[]),
            fetchShuttleRoutes(signal).catch(() => [] as ShuttleRoute[]),
          ]);
          if (!signal.aborted) {
            setSeasons(s);
            setRoutes(r);
          }
        }
      } catch (error) {
        if (!signal.aborted) {
          applyLoadError(error);
        }
      }
    })();
    return () => controller.abort();
  }, [reloadKey, applyLoadError, tickPerms.ready, tickPerms.active]);

  useEffect(
    () => () => {
      if (addOkTimerRef.current) clearTimeout(addOkTimerRef.current);
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    },
    [],
  );

  /** 改动成功后重拉列表（不闪整页 Loading），Action Log 作废。 */
  async function refresh() {
    setLogVersion((v) => v + 1);
    try {
      const locations = await fetchPickupLocations();
      setView({ kind: "ready", locations });
    } catch (error) {
      applyLoadError(error);
    }
  }

  async function addLocation() {
    if (adding) return;
    const input = inputOf(addDraft, typesSupported, eventSupported);
    if (!input.hotel_name) {
      setAddResult({ tone: "error", text: "Hotel name is required." });
      return;
    }
    if (typesSupported && noType(addDraft)) {
      setAddResult({
        tone: "error",
        text: typeRequiredMessage(eventSupported),
      });
      return;
    }
    setAdding(true);
    setAddResult(null);
    try {
      await createPickupLocation(input);
      setAddDraft(emptyDraft());
      setAddResult({ tone: "ok", text: "✓ Added" });
      if (addOkTimerRef.current) clearTimeout(addOkTimerRef.current);
      addOkTimerRef.current = setTimeout(() => setAddResult(null), 3000);
      void refresh();
    } catch (error) {
      if (isStatus(error, 401)) {
        redirectToLogin();
        return;
      }
      setAddResult({ tone: "error", text: describeError(error) });
    } finally {
      setAdding(false);
    }
  }

  function startEdit(loc: PickupLocation) {
    setEdits((all) => ({
      ...all,
      [loc.id]: {
        draft: draftOf(loc),
        original: draftOf(loc),
        saving: false,
        error: null,
      },
    }));
  }

  /** 存好的一句绿字，几秒后收起。 */
  function showSaved(id: number, text: string) {
    setSavedNote({ id, text });
    if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    savedTimerRef.current = setTimeout(() => setSavedNote(null), 6000);
  }

  function closeEdit(id: number) {
    setEdits((all) => {
      const next = { ...all };
      delete next[id];
      return next;
    });
  }

  async function saveEdit(id: number) {
    const edit = edits[id];
    if (!edit || edit.saving) return;
    const input = inputOf(edit.draft, typesSupported, eventSupported);
    // Samsara 到站的坐标（后端上线了才有）：改过才另发 PATCH …/arrival-point。
    const pointChanged =
      arrivalSupported &&
      !!edit.original &&
      (["coordinates", "radius"] as const).some(
        (k) => edit.draft[k].trim() !== edit.original![k].trim(),
      );
    const point = pointChanged ? arrivalPointOf(edit.draft) : null;
    // 页面上就看得出来的错：红字，不发请求，改动留着。
    const localError = !input.hotel_name
      ? "Hotel name is required."
      : typesSupported && noType(edit.draft)
        ? typeRequiredMessage(eventSupported)
        : typesSupported && edit.draft.is_shuttle
          ? timesError(
              edit.draft.times,
              currentSeasons(seasons),
              routeNames(routes, locations),
            )
          : point && "error" in point
            ? point.error
            : null;
    if (localError) {
      setEdits((all) => ({
        ...all,
        [id]: { ...edit, error: `Could not save: ${localError}` },
      }));
      return;
    }
    setEdits((all) => ({
      ...all,
      [id]: { ...edit, saving: true, error: null },
    }));
    const direction = edit.draft.direction;
    const directionChanged =
      direction !== undefined && direction !== edit.original?.direction;
    let otherSaved = false;
    try {
      await updatePickupLocation(id, input);
      otherSaved = true;
      // Direction 是单独的接口（置顶 72），同一个 Save 一起存，没改就不发。
      if (directionChanged) await setPickupLocationDirection(id, direction);
    } catch (error) {
      if (isStatus(error, 401)) {
        redirectToLogin();
        return;
      }
      setEdits((all) =>
        all[id]
          ? {
              ...all,
              [id]: {
                ...all[id],
                saving: false,
                // 一样都不存（后端整份一个事务），改动留着；只有 Direction 没存上时照实说。
                error: otherSaved
                  ? `Could not save Direction: ${describeError(error)} The other boxes were saved.`
                  : `Could not save: ${describeError(error)} Nothing was saved.`,
                ...(otherSaved && all[id].original
                  ? {
                      original: {
                        ...all[id].draft,
                        direction: all[id].original!.direction,
                      },
                    }
                  : {}),
              },
            }
          : all,
      );
      return;
    }
    try {
      if (point && "point" in point)
        await setPickupLocationArrivalPoint(id, point.point);
      closeEdit(id);
      const n = input.times?.length ?? 0;
      showSaved(
        id,
        `✓ Saved ${input.hotel_name}${typesSupported && edit.draft.is_shuttle ? ` · ${n} ${n === 1 ? "time" : "times"}` : ""}`,
      );
      void refresh();
    } catch (error) {
      if (isStatus(error, 401)) {
        redirectToLogin();
        return;
      }
      // 酒店的其他格已经存了，只有坐标没存：改动留着，再按 Save 会再发一次（同样的内容，不会重复）。
      setEdits((all) =>
        all[id]
          ? {
              ...all,
              [id]: {
                ...all[id],
                saving: false,
                error: `The hotel was saved, but not the pickup point: ${describeError(error)}`,
              },
            }
          : all,
      );
      void refresh();
    }
  }

  function toActionError(error: unknown): ActionResult {
    if (isStatus(error, 401)) {
      redirectToLogin();
      return { status: "redirecting" };
    }
    return { status: "error", message: describeError(error) };
  }

  async function setActive(
    loc: PickupLocation,
    active: boolean,
  ): Promise<ActionResult> {
    try {
      await setPickupLocationActive(loc.id, active);
    } catch (error) {
      return toActionError(error);
    }
    void refresh();
    return { status: "ok" };
  }

  /** 「Tour bus departure」：点了就存（同旧页面），失败写原因、勾还原（重拉后以服务端为准）。 */
  async function toggleTourDeparture(loc: PickupLocation, on: boolean) {
    setBusyId(loc.id);
    setActionError(null);
    try {
      await setPickupLocationTourDeparture(loc.id, on);
      // 存好了就先在页面上勾上（同旧页面），不等列表重拉。
      setView((v) =>
        v.kind === "ready"
          ? {
              kind: "ready",
              locations: v.locations.map((l) =>
                l.id === loc.id ? { ...l, is_tour_departure: on } : l,
              ),
            }
          : v,
      );
    } catch (error) {
      if (isStatus(error, 401)) {
        redirectToLogin();
        return;
      }
      setActionError(
        `Could not change Tour bus departure for ${loc.hotel_name}: ${describeError(error)}`,
      );
    } finally {
      setBusyId(null);
    }
    void refresh();
  }

  /** 恢复没有确认框（同旧页面）；停用要确认。 */
  async function toggleActive(loc: PickupLocation) {
    if (loc.is_active) {
      setDialog({ kind: "deactivate", loc });
      return;
    }
    setBusyId(loc.id);
    setActionError(null);
    const result = await setActive(loc, true);
    if (result.status === "error") {
      setActionError(
        `Could not reactivate ${loc.hotel_name}: ${result.message}`,
      );
    }
    setBusyId(null);
  }

  async function confirmDelete(loc: PickupLocation): Promise<ActionResult> {
    try {
      await deletePickupLocation(loc.id);
    } catch (error) {
      return toActionError(error);
    }
    setDialog(null);
    closeEdit(loc.id);
    void refresh();
    return { status: "ok" };
  }

  /** Needs a type 黄条：勾好按 Save（其余字段原样送，PUT 要传全）。 */
  async function classify(
    loc: PickupLocation,
    types: LocationTypes,
  ): Promise<string | null> {
    try {
      await updatePickupLocation(
        loc.id,
        inputOf({ ...draftOf(loc), ...types }, true, eventSupported),
      );
    } catch (error) {
      if (isStatus(error, 401)) {
        redirectToLogin();
        return null;
      }
      return `Could not save: ${describeError(error)}`;
    }
    showSaved(loc.id, `✓ Saved ${loc.hotel_name}`);
    void refresh();
    return null;
  }

  const locations = view.kind === "ready" ? view.locations : [];
  const visible = locations.filter((loc) => matchesSearch(loc, search));
  /** 后端已经有类别（GET 带 is_tour_bus）：分块、两个勾、时间。没有就照旧一张 All Locations。 */
  const typesSupported = locations.some((l) => l.is_tour_bus !== undefined);
  /** G420：后端已经带 is_event（GET 每行有这个键）：第三个勾「Event pick-up」、第三块 Event。没带照旧。 */
  const eventSupported =
    typesSupported && locations.some((l) => l.is_event !== undefined);
  /** 后端已经有 Samsara 到站（GET 带 latitude）：编辑行出坐标格。 */
  const arrivalSupported = locations.some((l) => l.latitude !== undefined);
  // 有没存的改动（打开的编辑行改过、季节改过）时离开页面先问（全站规矩）。
  const dirty =
    seasonsDirty ||
    tourTimesDirty ||
    Object.values(edits).some(
      (e) =>
        !!e.original && JSON.stringify(e.draft) !== JSON.stringify(e.original),
    );
  useLeaveGuard(
    dirty,
    "You have unsaved changes on this page. Leave without saving?",
  );

  return (
    <main className="text-stone-800 night:text-white/90">
      <LegacyPageHeader
        title="📍 Pickup Locations"
        count={
          view.kind === "ready"
            ? `${locations.length} ${locations.length === 1 ? "location" : "locations"}`
            : null
        }
      />

      {view.kind === "forbidden" ? (
        <Panel>
          <p className="font-medium text-stone-800 night:text-white/90">
            Admin access required
          </p>
          <p className="mt-1">Only admins can change pickup locations.</p>
        </Panel>
      ) : view.kind === "error" ? (
        <ErrorBanner
          actionLabel="Retry"
          onAction={() => setReloadKey((k) => k + 1)}
        >
          Could not load pickup locations: {view.message}
        </ErrorBanner>
      ) : (
        <>
          {/* How to use：电脑上照旧在最上面；手机上放到页面最底（Annie 2026-11-01 手机版规则）。 */}
          <div className="max-sm:hidden">
            <HowToUse event={eventSupported} tourTimes={tourTimesOn} />
          </div>

          <section className={CARD_CLASS}>
            <div className={CARD_HEADER_CLASS}>
              <h2 className={CARD_TITLE_CLASS}>
                <button
                  type="button"
                  onClick={addFold.toggle}
                  aria-expanded={addFold.open}
                  data-phone-fold="add-location"
                  className="flex w-full items-center gap-2 text-left sm:pointer-events-none"
                >
                  + Add New Location
                  {addFold.caret}
                </button>
              </h2>
            </div>
            <form
              className={addFold.hide}
              onSubmit={(event) => {
                event.preventDefault();
                void addLocation();
              }}
            >
              {/* .add-form：4 列（最后一列 auto），6 个格子 + Add 键依次排。 */}
              <div className="grid grid-cols-1 items-end gap-3 px-5 py-[18px] max-sm:px-4 sm:grid-cols-[1fr_1fr_1fr_auto]">
                <LocationFields
                  draft={addDraft}
                  disabled={adding || view.kind !== "ready"}
                  onChange={setAddDraft}
                  idPrefix="new"
                />
                {typesSupported ? (
                  // 类别：至少勾一个（v3 ④）。Shuttle 站的时间加好以后用 Edit 填。
                  <div
                    data-add-type
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:col-span-3"
                  >
                    <span className="text-[13px] font-medium text-[#1a1a1a] night:text-white/80">
                      Type *
                    </span>
                    <TypeChecks
                      idPrefix="new"
                      tourBus={addDraft.is_tour_bus}
                      shuttle={addDraft.is_shuttle}
                      event={eventSupported ? addDraft.is_event : undefined}
                      disabled={adding}
                      onChange={(t) => setAddDraft((d) => ({ ...d, ...t }))}
                    />
                    {addDraft.is_shuttle ? (
                      <span className="text-[12px] text-[#6b7280] night:text-white/45">
                        Shuttle stop: add its times with Edit after you add it.
                      </span>
                    ) : null}
                  </div>
                ) : null}
                <button
                  type="submit"
                  disabled={adding || view.kind !== "ready"}
                  className={BTN_SUBMIT_CLASS}
                >
                  {adding ? "Adding…" : "Add"}
                </button>
              </div>
              <div className="px-5 pb-3">
                {addResult ? (
                  <span
                    role={addResult.tone === "error" ? "alert" : "status"}
                    className={cn(resultClass(addResult.tone), "ml-2.5")}
                  >
                    {addResult.text}
                  </span>
                ) : null}
              </div>
            </form>
          </section>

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
            <PickupImportPanel
              locations={locations}
              onClose={() => setImportOpen(false)}
              onSaved={() => void refresh()}
              onUnauthorized={redirectToLogin}
            />
          ) : null}

          <LocationSections
            locations={locations}
            visible={visible}
            search={search}
            onSearch={setSearch}
            loading={view.kind === "loading"}
            edits={edits}
            busyId={busyId}
            onEdit={startEdit}
            onDraftChange={(id, draft: LocationDraft) =>
              setEdits((all) =>
                all[id] ? { ...all, [id]: { ...all[id], draft } } : all,
              )
            }
            onSave={(id) => void saveEdit(id)}
            onCancel={closeEdit}
            onToggleActive={(loc) => void toggleActive(loc)}
            onTourDeparture={(loc, on) => void toggleTourDeparture(loc, on)}
            onDelete={(loc) => setDialog({ kind: "delete", loc })}
            typesSupported={typesSupported}
            eventSupported={eventSupported}
            seasons={seasons}
            routes={routes}
            onSeasonsSaved={(s) => {
              setSeasons(s);
              setLogVersion((v) => v + 1);
            }}
            onSeasonsDirty={setSeasonsDirty}
            tourTimes={
              view.kind === "ready" ? (
                <TourPickupTimesCard
                  locations={locations}
                  refreshKey={logVersion}
                  onDirty={setTourTimesDirty}
                  onAvailable={setTourTimesOn}
                  onSaved={() => setLogVersion((v) => v + 1)}
                  onUnauthorized={redirectToLogin}
                />
              ) : null
            }
            onClassify={classify}
            savedNote={savedNote}
            onUnauthorized={redirectToLogin}
            importButton={
              <BulkImportButton
                onClick={() => setImportOpen(true)}
                disabled={view.kind !== "ready" || importOpen}
              />
            }
          />

          {view.kind === "ready" ? (
            <ActionLog version={logVersion} onUnauthorized={redirectToLogin} />
          ) : null}
          <div className="sm:hidden">
            <HowToUse event={eventSupported} tourTimes={tourTimesOn} />
          </div>
        </>
      )}

      {dialog?.kind === "deactivate" ? (
        <ConfirmDialog
          title={`Deactivate "${dialog.loc.hotel_name}"?`}
          confirmLabel="Deactivate"
          busyLabel="Deactivating…"
          onConfirm={async () => {
            const result = await setActive(dialog.loc, false);
            if (result.status === "ok") setDialog(null);
            return result;
          }}
          onClose={() => setDialog(null)}
        >
          <p>
            It stops appearing when you add hotels in Dispatch. Days already
            scheduled keep it, and guests who already have it keep their pickup
            details. You can reactivate it here at any time.
          </p>
        </ConfirmDialog>
      ) : null}

      {dialog?.kind === "delete" ? (
        <ConfirmDialog
          title={`Delete "${dialog.loc.hotel_name}"?`}
          confirmLabel="Delete"
          busyLabel="Deleting…"
          danger
          onConfirm={() => confirmDelete(dialog.loc)}
          onClose={() => setDialog(null)}
        >
          <p>
            This removes it for good. Guests whose order uses this hotel will no
            longer get its pickup details, and it is taken out of tour default
            stops in Dispatch.
          </p>
          <p>
            If you only want to stop using it, close this and click{" "}
            <b>Deactivate</b> instead.
          </p>
        </ConfirmDialog>
      ) : null}
    </main>
  );
}

/** event：后端已经带 is_event（G420）时用三块的说法（preview 6fMsRqciSu8AmuEMYJqgMA ④ 原文）。 */
function HowToUse({
  event,
  tourTimes,
}: {
  event: boolean;
  /** 后端有 tour-times 接口时补 Tour pickup times 那几条（preview NvWQxUpeqUGRJA5Yt3DgLs How to use 1–4、6）。 */
  tourTimes: boolean;
}) {
  return (
    <LegacyHowTo
      title="How to use — Pickup Locations"
      padY="py-2.5"
      footer="If a save does not work, a message says why (for example Short is too long, or an alias already belongs to another hotel). Nothing is changed."
    >
      {event ? (
        <>
          <li data-howto-event>
            Add a hotel: fill in Hotel Name (the only box you must fill) and
            whatever else you have, tick at least one type (Tour bus pick-up,
            Shuttle stop, Event pick-up), then click Add. &ldquo;✓ Added&rdquo;
            shows under the form and the hotel appears in the list.
          </li>
          <li>
            The list has three blocks: Tour bus, Shuttle and Event. A place with
            more than one type shows in each of its blocks, marked &ldquo;also
            Tour bus&rdquo;, &ldquo;also Shuttle&rdquo; or &ldquo;also
            Event&rdquo;. One search box covers all three.
          </li>
          <li>
            Needs a type: a yellow bar lists places with no type ticked. Tick at
            least one type on each one, then Save.
          </li>
          <li>
            Event block: places for Special Event trips, such as game-day buses,
            airport transfers and concerts. They have no Times; the pick-up time
            comes from the order. Ticking Event does not change which orders
            match the place.
          </li>
        </>
      ) : (
        <>
          <li>
            Add a hotel: fill in Hotel Name (the only box you must fill) and
            whatever else you have, tick Tour bus pick-up, Shuttle stop, or
            both, then click Add. &ldquo;✓ Added&rdquo; shows under the form and
            the hotel appears in the list.
          </li>
          <li>
            The list has two blocks: Tour bus and Shuttle. A place that is both
            shows in both blocks, marked &ldquo;also Shuttle&rdquo; or
            &ldquo;also Tour bus&rdquo;. One search box covers both.
          </li>
          <li>
            Needs a type: a yellow bar lists places with neither box ticked.
            Tick Tour bus, Shuttle, or both on each one, then Save.
          </li>
        </>
      )}
      {tourTimes ? (
        <>
          <li data-howto-tour-times>
            Tour pickup times: each row is a tour bus hotel, each column a tour.
            The time is when the bus arrives at the hotel. Guests are told 15
            minutes earlier, shown under the time as Guest.
          </li>
          <li>
            Change a time: click the box and type the new time. The box turns
            orange and says Not saved yet. You can change as many boxes as you
            like, then click Save under the table. &ldquo;✓ Saved&rdquo; shows
            in green. If something is wrong, a red message says why and nothing
            is saved.
          </li>
          <li>
            Add a time: type into an empty (dashed) box. Remove a time: clear
            the box. Both need Save. With no time, orders for that hotel and
            tour are not checked.
          </li>
          <li>
            Every change to a tour pickup time is listed in the Action Log with
            the old time, the new time and who changed it.
          </li>
        </>
      ) : null}
      <li>
        Shuttle block: pick a season with the season buttons (today&rsquo;s
        season is picked first and marked today). The Times column shows that
        season&rsquo;s times, &ldquo;no service&rdquo;, or &ldquo;no time
        yet&rdquo;. A yellow tag means another season is still missing a time.
      </li>
      <li>
        Shuttle times: click ✏ Edit on a stop. Under the name, each route has
        one box per season: a time, No service, or empty. Click + Add time for
        another route or run. Changes say &ldquo;Not saved yet&rdquo; until you
        click Save on that row.
      </li>
      <li>
        Edit seasons: name each season with its From and To dates. Seasons
        can&rsquo;t overlap. A gap after the last season is shown in yellow but
        you can still save. Copy to next year adds next year&rsquo;s seasons
        with the same dates. A season that a stop still uses can&rsquo;t be
        deleted.
      </li>
      <li>
        If you leave the page with unsaved changes (a row, the seasons
        {tourTimes ? ", or tour pickup times" : ""}), you are asked first.
      </li>
      <li>
        Photo URL is a web page the guest clicks. Map image is the picture
        itself, shown in the email and on the guest page. Click ＋ to add a
        second picture.
      </li>
      <li>
        Short (for SMS) goes in text messages. Details goes in the email, on the
        guest page, and to the AI Agent. They are separate, so fill in both.
      </li>
      <li>
        Change a hotel: click ✏ Edit, change the boxes, then Save. Cancel closes
        that row without saving. You can have several rows open and search while
        you edit; what you typed stays until you save or cancel.
      </li>
      <li>
        Deactivate: the hotel stops appearing when you add hotels in Dispatch.
        Days already scheduled and guests who already have it are not affected.
        Reactivate brings it back. Delete removes it for good, and is refused
        while the hotel is still used in Dispatch.
      </li>
      <li>
        Direction (only in the Tour bus block): click ✏ Edit and pick North,
        South, or Flexible, then Save. Auto on Dispatch → Seat guests uses it
        when a tour has two or more buses: Bus A takes the side with more guests
        (North or South), the last bus takes the other side, and Flexible guests
        fill whichever bus has more empty seats. If both sides have the same
        number of guests, Bus A takes South. If a side does not fit on its bus,
        the extra orders go to a middle bus first, then to the other bus. Auto
        never splits an order: guests who still do not fit stay in Not on a bus
        for you to place. Not set counts as Flexible. Antelope is split by
        canyon instead (Upper, Lower, Canyon X).
      </li>
      <li>
        <b>Pickup point (live tracking)</b>: click ✏ Edit on a hotel. In Google
        Maps, right-click the spot where the van stops for these guests and
        click the numbers at the top of the menu to copy them (for example
        36.106711, -115.176612). Paste them into Coordinates, keep Within 10 m
        unless the stop is large, then press Save. Live tracking then records
        when a relay van gets there and when it leaves. Empty Coordinates to
        stop recording this hotel.
      </li>
      <li>
        Tour bus departure (only in the Tour bus block): tick it for a place
        where guests board the tour bus directly (Treasure Island). Guests
        picked up there are listed in Tour bus pick up on Dispatch → Send, under
        their tour&rsquo;s bus, and get the text with that bus&rsquo;s driver
        and tracking. It saves as soon as you click.
      </li>
      <li>
        If the list is wider than the window, scroll it sideways to see the
        columns on the right.
      </li>
      <li>
        Click ⬇ Export to download the active hotels as a CSV, all fields
        included (opens in Excel).
      </li>
      <li>
        Change or add many hotels at once: click ⬆ Import, then ⬇ Download
        template (every hotel, same columns). Change or add rows in Excel,
        choose the file, check the preview, then click Save. Rows are matched by
        Hotel Name or an alias; a blank cell never clears a box; rows marked
        Error are not saved.
      </li>
    </LegacyHowTo>
  );
}
