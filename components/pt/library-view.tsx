"use client";

import Link from "next/link";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { CenteredPage } from "@/components/ui/centered-page";
import { plex } from "@/components/ui/dark-page";
import { FileDropZone } from "@/components/ui/file-drop";
import { HowToUse } from "@/components/ui/how-to-use";
import { SelectMenu } from "@/components/ui/select-menu";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  fetchLibrary,
  fetchPhotos,
  fetchPtSettings,
  photoUrl,
  saveLibraryItem,
  savePtTerms,
  searchPtProducts,
  uploadPhoto,
} from "@/lib/pt-api";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";
import { replaceUrl, useLeaveGuard } from "@/lib/use-leave-guard";
import { useTick } from "@/lib/use-tick";
import { cn } from "@/lib/utils";
import type {
  PtAttraction,
  PtCity,
  PtDay,
  PtHotel,
  PtHotelExtract,
  PtKind,
  PtPhotoLink,
  PtProduct,
  PtTerm,
  PtVehicle,
} from "@/types/pt";

import {
  BLUE_BUTTON,
  BLUE_SMALL_BUTTON,
  cityName,
  FIELD,
  FILLED_FIELD,
  LABEL,
  PLAIN_BUTTON,
  PT_HOME,
  shortDay,
  SMALL_BUTTON,
} from "./config";
import { HotelFill } from "./hotel-fill";

type ItemKind = Exclude<PtKind, "cities">;
type TabKey = ItemKind | "layouts" | "texts";
const TABS: { key: TabKey; label: string }[] = [
  { key: "days", label: "Itinerary days" },
  { key: "attractions", label: "Attractions" },
  { key: "hotels", label: "Hotels" },
  { key: "vehicles", label: "Vehicles" },
  { key: "layouts", label: "Layouts" },
  { key: "texts", label: "Default texts" },
];
const isTab = (v: string | null): v is TabKey => TABS.some((t) => t.key === v);

interface Libs {
  cities: PtCity[];
  days: PtDay[];
  attractions: PtAttraction[];
  hotels: PtHotel[];
  vehicles: PtVehicle[];
  maxBytes: number;
}
type AnyItem = PtDay | PtAttraction | PtHotel | PtVehicle;

type View =
  | { kind: "loading" }
  | { kind: "forbidden" }
  | { kind: "error"; message: string }
  | { kind: "ready"; libs: Libs };

function mb(bytes: number): string {
  if (bytes < 1048576) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const v = bytes / 1048576;
  return Number.isInteger(v) ? `${v} MB` : `${v.toFixed(1)} MB`;
}

function howTo(maxBytes: number): string[] {
  return [
    "Each tab holds one kind of content. Click Edit to change one, or + New to add one, then Save.",
    "To stop offering something in new quotes, untick Active and Save. Quotes already made keep what they had.",
    `Photos: JPG, PNG or WebP, up to ${mb(maxBytes)} each. ★ marks the cover photo.`,
    "Attractions and itinerary days can be linked to a product in Products. It is optional, only for reference, and never printed on a quote.",
    "Give every hotel and attraction a City, and every itinerary day the city it ends in (Overnight in). A quote then offers only the hotels in that city for that night.",
    "Hotels have a rate per night and a rate note for your reference when you work out prices. They are internal and never printed on a quote.",
    "Fill from screenshot (Hotels): on a new or open hotel, click Fill from screenshot and choose or drop up to 5 screenshots or a PDF of the hotel's page (JPG, PNG, WebP, HEIC or PDF up to 10 pages; 10 MB each, 20 MB in all), then click Read. The system fills in the name, address, city, heading, description and breakfast; enter the rate yourself. Boxes it could not read keep what was there. Check and change anything, then Save: nothing is saved until you do. If the city is not in the list yet, it shows the city it read; add it with + New city…, then Save. The files are not kept.",
    "Layouts shows how each finished quote looks: what goes on each page and where it comes from in the quote editor. Staff pick a layout in the quote; new layouts are added from samples.",
    "Default texts are the pricing page texts every new quote starts with.",
    "Only people who can edit quotation rates can change the library; everyone else can look.",
  ];
}

/** Quotation › Private Tour › Library（preview ④）。 */
export function PtLibraryView() {
  const [view, setView] = useState<View>({ kind: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [tab, setTab] = useState<TabKey>("hotels");
  const redirectingRef = useRef(false);
  const canEdit = useTick("quotation.rates_edit");

  const toLogin = useCallback(() => {
    if (!redirectingRef.current) {
      redirectingRef.current = true;
      window.location.href = buildLegacyLoginRedirectUrl(window.location.href);
    }
  }, []);

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (isTab(t)) setTab(t);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const all = { activeOnly: false };
    Promise.all([
      fetchLibrary("cities", all, signal),
      fetchLibrary("days", all, signal),
      fetchLibrary("attractions", all, signal),
      fetchLibrary("hotels", all, signal),
      fetchLibrary("vehicles", all, signal),
      fetchPhotos(signal),
    ])
      .then(([cities, days, attractions, hotels, vehicles, ph]) =>
        setView({
          kind: "ready",
          libs: {
            cities,
            days,
            attractions,
            hotels,
            vehicles,
            maxBytes: ph.max_bytes,
          },
        }),
      )
      .catch((error) => {
        if (signal.aborted) return;
        if (isStatus(error, 401)) toLogin();
        else if (isStatus(error, 403)) setView({ kind: "forbidden" });
        else setView({ kind: "error", message: describeError(error) });
      });
    return () => controller.abort();
  }, [reloadKey, toLogin]);

  const [formDirty, setFormDirty] = useState(false);
  useLeaveGuard(
    formDirty,
    "You have unsaved changes in the library. Leave without saving?",
  );

  function pickTab(t: TabKey) {
    if (t === tab) return;
    if (
      formDirty &&
      !window.confirm(
        "You have unsaved changes. Leave this tab without saving?",
      )
    )
      return;
    setFormDirty(false);
    setTab(t);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", t);
    replaceUrl(url);
  }

  const setLibs = (fn: (l: Libs) => Libs) =>
    setView((v) => (v.kind === "ready" ? { ...v, libs: fn(v.libs) } : v));

  const maxBytes = view.kind === "ready" ? view.libs.maxBytes : 15728640;
  return (
    <main className={cn(plex.className, "text-[14px] text-[#e6edf5]")}>
      <CenteredPage className="flex flex-col gap-3.5">
        <div className="text-[12.5px] text-white/55">
          <Link href={PT_HOME} className="hover:text-white">
            Quotation › Private Tour
          </Link>{" "}
          › <b className="text-white">Library</b>
        </div>
        <div className="max-sm:hidden">
          <HowToUse dark title="How to use" items={howTo(maxBytes)} />
        </div>
        <section
          aria-label="Library"
          className="rounded-[16px] border border-white/10 bg-white/[.032] p-[18px] max-sm:p-3"
        >
          <div
            role="tablist"
            className="mb-3 flex flex-wrap gap-1 border-b border-white/[.12]"
            data-pt-ltabs
          >
            {TABS.map((t) => {
              const count =
                view.kind === "ready" &&
                t.key !== "layouts" &&
                t.key !== "texts"
                  ? view.libs[t.key].filter((x) => x.is_active).length
                  : null;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.key}
                  data-pt-ltab={t.key}
                  onClick={() => pickTab(t.key)}
                  className={cn(
                    "border-b-2 px-3 py-2 text-[13px] font-semibold",
                    tab === t.key
                      ? "border-[#7dd3fc] text-white"
                      : "border-transparent text-white/65 hover:text-white",
                  )}
                >
                  {t.label}
                  {count != null ? (
                    <span className="text-white/55"> {count}</span>
                  ) : null}
                </button>
              );
            })}
          </div>
          {view.kind === "loading" ? (
            <p className="text-white/60">Loading…</p>
          ) : view.kind === "forbidden" ? (
            <p className="text-white/60">
              You do not have access to quotations. Ask an admin to tick
              Quotation for you.
            </p>
          ) : view.kind === "error" ? (
            <div>
              <p className="text-[#f87171]">Could not load: {view.message}</p>
              <button
                type="button"
                className={cn(PLAIN_BUTTON, "mt-2")}
                onClick={() => setReloadKey((k) => k + 1)}
              >
                Retry
              </button>
            </div>
          ) : tab === "layouts" ? (
            <LayoutsTab />
          ) : tab === "texts" ? (
            <TextsTab
              canEdit={canEdit}
              onDirty={setFormDirty}
              onUnauthorized={toLogin}
            />
          ) : (
            <ItemsTab
              key={tab}
              kind={tab}
              libs={view.libs}
              canEdit={canEdit}
              setLibs={setLibs}
              onDirty={setFormDirty}
              onUnauthorized={toLogin}
            />
          )}
        </section>
        <div className="sm:hidden">
          <HowToUse dark title="How to use" items={howTo(maxBytes)} />
        </div>
      </CenteredPage>
    </main>
  );
}

// ── 素材表 + 编辑框 ──

const COLS: Record<ItemKind, string[]> = {
  days: ["Title", "Linked attractions", "Overnight in", "Updated"],
  attractions: ["Name", "City", "Photos", "Updated"],
  hotels: [
    "Name",
    "City",
    "Breakfast",
    "Rate / night (internal)",
    "Photos",
    "Updated",
  ],
  vehicles: ["Name", "Seats", "Photos", "Updated"],
};

const SEARCH_LABEL: Record<ItemKind, string> = {
  days: "itinerary days",
  attractions: "attractions",
  hotels: "hotels",
  vehicles: "vehicles",
};

function itemName(kind: ItemKind, it: AnyItem): string {
  return kind === "days" ? (it as PtDay).title : (it as PtAttraction).name;
}

function cells(kind: ItemKind, it: AnyItem, libs: Libs): ReactNode[] {
  const updated = shortDay(it.updated_at);
  if (kind === "days") {
    const d = it as PtDay;
    const names = d.attraction_ids
      .map((id) => libs.attractions.find((a) => a.id === id)?.name)
      .filter(Boolean)
      .join(", ");
    return [
      d.title,
      names || "—",
      cityName(libs.cities, d.overnight_city_id),
      updated,
    ];
  }
  if (kind === "attractions") {
    const a = it as PtAttraction;
    return [
      a.name,
      cityName(libs.cities, a.city_id),
      String(a.photos.length),
      updated,
    ];
  }
  if (kind === "hotels") {
    const h = it as PtHotel;
    const rate = h.rate_per_night
      ? `$${h.rate_per_night.replace(/\.00$/, "")}${h.rate_note ? ` · ${h.rate_note}` : ""}`
      : h.rate_note || "—";
    return [
      h.name,
      cityName(libs.cities, h.city_id),
      h.breakfast_included ? "Included" : "Not included",
      rate,
      String(h.photos.length),
      updated,
    ];
  }
  const v = it as PtVehicle;
  return [v.name, String(v.seats), String(v.photos.length), updated];
}

function ItemsTab({
  kind,
  libs,
  canEdit,
  setLibs,
  onDirty,
  onUnauthorized,
}: {
  kind: ItemKind;
  libs: Libs;
  canEdit: boolean;
  setLibs: (fn: (l: Libs) => Libs) => void;
  onDirty: (d: boolean) => void;
  onUnauthorized: () => void;
}) {
  const [q, setQ] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  /** null = 没开；"new" = 新建；数字 = 编辑那一条。 */
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [dirty, setDirty] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  useEffect(() => onDirty(dirty), [dirty, onDirty]);

  const items = (libs[kind] as AnyItem[]).filter((it) => {
    if (!showInactive && !it.is_active && editing !== it.id) return false;
    const s = q.trim().toLowerCase();
    return !s || itemName(kind, it).toLowerCase().includes(s);
  });
  const cols = COLS[kind];

  function open(next: number | "new" | null) {
    if (
      dirty &&
      !window.confirm("You have unsaved changes. Close without saving?")
    )
      return;
    setDirty(false);
    setSavedMsg(null);
    setEditing(next);
  }

  function onSaved(it: AnyItem, isNew: boolean) {
    setLibs((l) => ({
      ...l,
      [kind]: isNew
        ? [...(l[kind] as AnyItem[]), it]
        : (l[kind] as AnyItem[]).map((x) => (x.id === it.id ? it : x)),
    }));
    setDirty(false);
    setEditing(null);
    setSavedMsg(`Saved: ${itemName(kind, it)}`);
  }

  const form = (item: AnyItem | null) => (
    <ItemForm
      kind={kind}
      item={item}
      libs={libs}
      canEdit={canEdit}
      setLibs={setLibs}
      onDirty={setDirty}
      onCancel={() => open(null)}
      onSaved={onSaved}
      onUnauthorized={onUnauthorized}
    />
  );

  const th = "px-2 py-1.5 text-left text-[11.5px] font-semibold text-white/62";
  const td = "border-t border-white/[.07] px-2 py-[5px] text-[13px]";
  return (
    <div data-pt-items={kind}>
      <div className="mb-2 flex flex-wrap items-center gap-2.5">
        <input
          className={cn(FIELD, "max-w-[260px]")}
          value={q}
          placeholder={`Search ${SEARCH_LABEL[kind]}…`}
          onChange={(e) => setQ(e.target.value)}
          data-pt-search
        />
        <label className="flex items-center gap-1.5 text-[12.5px] text-white/55">
          <input
            type="checkbox"
            checked={showInactive}
            onChange={(e) => setShowInactive(e.target.checked)}
            data-pt-show-inactive
          />
          Show inactive
        </label>
        {savedMsg ? (
          <span
            role="status"
            className="font-semibold text-[#4ade80]"
            data-pt-saved
          >
            {savedMsg}
          </span>
        ) : null}
        {canEdit ? (
          <button
            type="button"
            className={cn(PLAIN_BUTTON, "ml-auto")}
            onClick={() => open("new")}
            disabled={editing === "new"}
            data-pt-new-item
          >
            + New
          </button>
        ) : null}
      </div>
      {editing === "new" ? (
        <div className="mb-2 rounded-[12px] border border-white/10 bg-white/[.02] px-3.5 py-3">
          {form(null)}
        </div>
      ) : null}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              {cols.map((c) => (
                <th key={c} className={th}>
                  {c}
                </th>
              ))}
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {items.map((it) => {
              const row = cells(kind, it, libs);
              return [
                <tr
                  key={it.id}
                  data-pt-row={it.id}
                  className={it.is_active ? "" : "opacity-60"}
                >
                  {row.map((c, j) => (
                    <td
                      key={j}
                      className={cn(
                        td,
                        kind === "hotels" && j === 3 && "text-white/55",
                      )}
                    >
                      {c}
                      {j === 0 && !it.is_active ? (
                        <span className="text-white/55"> (inactive)</span>
                      ) : null}
                    </td>
                  ))}
                  <td className={cn(td, "text-right")}>
                    <button
                      type="button"
                      className={SMALL_BUTTON}
                      onClick={() => open(editing === it.id ? null : it.id)}
                      data-pt-edit={it.id}
                    >
                      {canEdit ? "Edit" : "View"}
                    </button>
                  </td>
                </tr>,
                editing === it.id ? (
                  <tr key={`${it.id}-form`}>
                    <td colSpan={cols.length + 1} className="px-0 py-1.5">
                      <div className="rounded-[12px] border border-white/10 bg-white/[.02] px-3.5 py-3">
                        {form(it)}
                      </div>
                    </td>
                  </tr>
                ) : null,
              ];
            })}
          </tbody>
        </table>
        {items.length ? null : (
          <p className="mt-2 text-white/55" data-pt-no-items>
            {q.trim() ? "Nothing matches the search." : "Nothing here yet."}
          </p>
        )}
      </div>
    </div>
  );
}

type FormState = Record<string, unknown> & { photos?: PtPhotoLink[] };

/** Fill from screenshot 会填的格子（表单上的顺序），后面是「Filled from screenshot: …」里的名字。 */
const HOTEL_FILL: [string, string][] = [
  ["name", "Name"],
  ["city_id", "City"],
  ["address", "Address"],
  ["heading", "Heading"],
  ["description", "Description"],
  ["breakfast_included", "Breakfast"],
  // 不填房价：rate_per_night / rate_note 不在这里（Annie 2026-12-14「截图不读价格，动手」：
  // 房价会变，截图上的价没用，还会盖掉 staff 写的 Rate note）。后端就算回了也不碰。
];

/** 「Kanab, UT」⇒ + New city… 预先填的城市名 / 州（没逗号 = 只有城市名）。 */
function splitCityRead(s: string): { name: string; state: string } {
  const i = s.lastIndexOf(", ");
  return i > 0
    ? { name: s.slice(0, i).slice(0, 80), state: s.slice(i + 2).slice(0, 40) }
    : { name: s.slice(0, 80), state: "" };
}

function blank(kind: ItemKind): FormState {
  const common = { is_active: true };
  if (kind === "days")
    return {
      title: "",
      body: "",
      attraction_ids: [],
      overnight_city_id: null,
      product_code: null,
      ...common,
    };
  if (kind === "attractions")
    return {
      name: "",
      heading: "",
      description: "",
      city_id: null,
      product_code: null,
      photos: [],
      ...common,
    };
  if (kind === "hotels")
    return {
      name: "",
      address: "",
      city_id: null,
      heading: "",
      description: "",
      breakfast_included: false,
      rate_per_night: "",
      rate_note: "",
      photos: [],
      ...common,
    };
  return {
    name: "",
    seats: "",
    intro: "",
    tech_lines: "",
    amenity_lines: "",
    photos: [],
    ...common,
  };
}

function fromItem(kind: ItemKind, it: AnyItem): FormState {
  const b = blank(kind);
  const out: FormState = {};
  for (const k of Object.keys(b)) {
    const v = (it as unknown as Record<string, unknown>)[k];
    out[k] = v === undefined ? b[k] : v;
  }
  if (kind === "hotels")
    out.rate_per_night = (it as PtHotel).rate_per_night ?? "";
  if (kind === "vehicles") out.seats = String((it as PtVehicle).seats ?? "");
  if (out.photos)
    out.photos = (out.photos as PtPhotoLink[]).map((p) => ({
      photo_id: p.photo_id,
      is_cover: p.is_cover,
    }));
  return out;
}

function ItemForm({
  kind,
  item,
  libs,
  canEdit,
  setLibs,
  onDirty,
  onCancel,
  onSaved,
  onUnauthorized,
}: {
  kind: ItemKind;
  item: AnyItem | null;
  libs: Libs;
  canEdit: boolean;
  setLibs: (fn: (l: Libs) => Libs) => void;
  onDirty: (d: boolean) => void;
  onCancel: () => void;
  onSaved: (it: AnyItem, isNew: boolean) => void;
  onUnauthorized: () => void;
}) {
  const initial = useMemo(
    () => (item ? fromItem(kind, item) : blank(kind)),
    [kind, item],
  );
  const [f, setF] = useState<FormState>(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Hotels「Fill from screenshot」：读的时候 Save 灰掉；填过的格子浅蓝边、按钮旁一行；城市对不上时的黄字。
  const [filling, setFilling] = useState(false);
  const [filled, setFilled] = useState<string[]>([]);
  const [filledLine, setFilledLine] = useState<string | null>(null);
  const [cityRead, setCityRead] = useState<string | null>(null);
  const changedKeys = Object.keys(initial).filter(
    (k) => JSON.stringify(f[k]) !== JSON.stringify(initial[k]),
  );
  const dirty = changedKeys.length > 0;
  useEffect(() => onDirty(dirty), [dirty, onDirty]);

  const set = (k: string, v: unknown) => {
    setErr(null);
    setF((x) => ({ ...x, [k]: v }));
  };
  const str = (k: string) => String(f[k] ?? "");
  const ro = !canEdit;
  const fieldCls = (k: string) => (filled.includes(k) ? FILLED_FIELD : FIELD);

  /** 只填有值的：文字 "" / null 不动（不清掉 staff 已经填的）；早餐只在是 / 否时动；照片、Active、房价 / Rate note 不碰。 */
  function applyFill(r: PtHotelExtract) {
    const x = r.fields as unknown as Record<string, unknown>;
    const patch: FormState = {};
    const keys: string[] = [];
    for (const [k, label] of HOTEL_FILL) {
      const v = x[k];
      const has =
        k === "breakfast_included"
          ? typeof v === "boolean"
          : k === "city_id"
            ? typeof v === "number"
            : typeof v === "string" && v.trim() !== "";
      if (!has) continue;
      patch[k] = v;
      keys.push(label);
    }
    setErr(null);
    setF((cur) => ({ ...cur, ...patch }));
    setFilled((old) => [...new Set([...old, ...Object.keys(patch)])]);
    setFilledLine(
      keys.length
        ? `Filled from screenshot: ${keys.join(", ")}. Check them, then Save.`
        : null,
    );
    const read = (r.city_read ?? "").trim();
    setCityRead(!r.city_matched && read ? read : null);
  }

  async function save() {
    if (filling) return;
    const body: Record<string, unknown> = {};
    for (const k of item ? changedKeys : Object.keys(f)) {
      let v = f[k];
      if (k === "seats") {
        const s = String(v ?? "").trim();
        if (!/^\d+$/.test(s)) {
          setErr("Seats: type a whole number, like 19.");
          return;
        }
        v = Number(s);
      }
      if (k === "rate_per_night") {
        const s = String(v ?? "")
          .trim()
          .replace(/[$,]/g, "");
        if (s && !/^\d+(\.\d{1,2})?$/.test(s)) {
          setErr("Rate per night: type a price like 189 or 189.50.");
          return;
        }
        v = s || null;
      }
      body[k] = v;
    }
    if (item && !Object.keys(body).length) return;
    setBusy(true);
    setErr(null);
    try {
      const saved = await saveLibraryItem(kind, item?.id ?? null, body);
      onSaved(saved as AnyItem, !item);
    } catch (error) {
      if (isStatus(error, 401)) onUnauthorized();
      else setErr(describeError(error));
    } finally {
      setBusy(false);
    }
  }

  const text = (
    k: string,
    label: ReactNode,
    opts: { rows?: number; max?: number; placeholder?: string } = {},
  ) => (
    <label className={cn(LABEL, "mt-2.5 first:mt-0")}>
      {label}
      {opts.rows ? (
        <textarea
          rows={opts.rows}
          className={fieldCls(k)}
          value={str(k)}
          disabled={ro}
          placeholder={opts.placeholder}
          data-pt-f={k}
          data-pt-filled={filled.includes(k) ? "" : undefined}
          onChange={(e) => set(k, e.target.value)}
        />
      ) : (
        <input
          className={fieldCls(k)}
          value={str(k)}
          maxLength={opts.max}
          disabled={ro}
          placeholder={opts.placeholder}
          data-pt-f={k}
          data-pt-filled={filled.includes(k) ? "" : undefined}
          onChange={(e) => set(k, e.target.value)}
        />
      )}
    </label>
  );

  const city = (k: string, label: ReactNode) => (
    <CityField
      label={label}
      value={(f[k] as number | null) ?? null}
      cities={libs.cities}
      disabled={ro}
      allowNone={k === "overnight_city_id"}
      filled={filled.includes(k)}
      hint={
        k === "city_id" && cityRead
          ? `Read from screenshot: ${cityRead} — not in the list yet. Choose + New city… to add it.`
          : null
      }
      suggest={k === "city_id" && cityRead ? splitCityRead(cityRead) : null}
      onChange={(v) => {
        set(k, v);
        if (k === "city_id") setCityRead(null);
      }}
      onCityAdded={(c) => setLibs((l) => ({ ...l, cities: [...l.cities, c] }))}
      onUnauthorized={onUnauthorized}
      field={k}
    />
  );

  let body: ReactNode;
  if (kind === "days") {
    const ids = (f.attraction_ids as number[]) ?? [];
    body = (
      <>
        {text("title", "Title", { max: 200 })}
        {text("body", "Body", { rows: 4 })}
        <div className="mt-3 mb-1.5 text-[11.5px] font-semibold text-white/72">
          Linked attractions{" "}
          <span className="font-normal text-white/55">
            · their photos are offered when this day is used
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5" data-pt-f="attraction_ids">
          {libs.attractions
            .filter((a) => a.is_active || ids.includes(a.id))
            .map((a) => {
              const on = ids.includes(a.id);
              return (
                <button
                  key={a.id}
                  type="button"
                  disabled={ro}
                  aria-pressed={on}
                  data-pt-attr={a.id}
                  onClick={() =>
                    set(
                      "attraction_ids",
                      on ? ids.filter((x) => x !== a.id) : [...ids, a.id],
                    )
                  }
                  className={cn(
                    "rounded-full border px-2.5 py-[3px] text-[12px]",
                    on
                      ? "border-[#7dd3fc] text-[#7dd3fc]"
                      : "border-white/[.18]",
                  )}
                >
                  {on ? "✓ " : ""}
                  {a.name}
                </button>
              );
            })}
          {libs.attractions.length ? null : (
            <span className="text-[12px] text-white/50">
              No attractions yet. Add them in the Attractions tab.
            </span>
          )}
        </div>
        <div className="mt-2.5 max-w-[320px]">
          {city(
            "overnight_city_id",
            <span>
              Overnight in{" "}
              <span className="font-normal text-white/55">
                · the quote offers hotels in this city for that night · — = no
                hotel
              </span>
            </span>,
          )}
        </div>
        <ProductField
          value={(f.product_code as string | null) ?? null}
          disabled={ro}
          onChange={(v) => set("product_code", v)}
        />
      </>
    );
  } else if (kind === "attractions") {
    body = (
      <>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
          {text("name", "Name", { max: 120 })}
          {city("city_id", "City")}
        </div>
        {text("heading", "Heading (optional)", { max: 200 })}
        {text("description", "Description", { rows: 4 })}
        <ProductField
          value={(f.product_code as string | null) ?? null}
          disabled={ro}
          onChange={(v) => set("product_code", v)}
        />
        <PhotosField
          value={f.photos ?? []}
          maxBytes={libs.maxBytes}
          disabled={ro}
          onChange={(v) => set("photos", v)}
          onUnauthorized={onUnauthorized}
        />
      </>
    );
  } else if (kind === "hotels") {
    body = (
      <>
        {canEdit ? (
          <HotelFill
            filledLine={filledLine}
            onBusy={setFilling}
            onFill={applyFill}
            onUnauthorized={onUnauthorized}
          />
        ) : null}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
          {text("name", "Name", { max: 120 })}
          {city(
            "city_id",
            <span>
              City{" "}
              <span className="font-normal text-white/55">
                · quotes offer it for nights in this city
              </span>
            </span>,
          )}
          {text("address", "Address", { max: 300 })}
        </div>
        {text("heading", "Heading", { max: 200 })}
        {text("description", "Description", { rows: 3 })}
        <label className="mt-2.5 flex items-center gap-[7px]">
          <input
            type="checkbox"
            checked={!!f.breakfast_included}
            disabled={ro}
            data-pt-f="breakfast_included"
            onChange={(e) => set("breakfast_included", e.target.checked)}
          />
          Breakfast included
        </label>
        <div
          className="mt-3 rounded-[12px] border border-dashed border-white/10 bg-white/[.02] px-3.5 py-3"
          data-pt-rate-box
        >
          <div className="mb-1.5 text-[11.5px] font-semibold text-white/72">
            Price{" "}
            <span className="font-normal text-white/55">
              · Internal, not printed on the quote
            </span>
          </div>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
            <label className={LABEL}>
              Rate per night (USD per room)
              <span className="flex items-center gap-1">
                $
                <input
                  inputMode="decimal"
                  className={cn(fieldCls("rate_per_night"), "max-w-[140px]")}
                  value={str("rate_per_night")}
                  disabled={ro}
                  data-pt-f="rate_per_night"
                  data-pt-filled={
                    filled.includes("rate_per_night") ? "" : undefined
                  }
                  onChange={(e) => set("rate_per_night", e.target.value)}
                />
              </span>
            </label>
            {text("rate_note", "Rate note", {
              max: 1000,
              placeholder: "e.g. group rate, driver room rate",
            })}
          </div>
        </div>
        <PhotosField
          value={f.photos ?? []}
          maxBytes={libs.maxBytes}
          disabled={ro}
          onChange={(v) => set("photos", v)}
          onUnauthorized={onUnauthorized}
        />
      </>
    );
  } else {
    body = (
      <>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
          {text("name", "Name", { max: 120 })}
          <label className={LABEL}>
            Seats
            <input
              type="number"
              min={1}
              max={100}
              className={FIELD}
              value={str("seats")}
              disabled={ro}
              data-pt-f="seats"
              onChange={(e) => set("seats", e.target.value)}
            />
          </label>
        </div>
        {text("intro", "Intro", { max: 2000 })}
        <div className="mt-2.5 grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-3">
          {text("tech_lines", "Technical data (one per line)", { rows: 5 })}
          {text("amenity_lines", "Interior & amenities (one per line)", {
            rows: 5,
          })}
        </div>
        <PhotosField
          value={f.photos ?? []}
          maxBytes={libs.maxBytes}
          disabled={ro}
          onChange={(v) => set("photos", v)}
          onUnauthorized={onUnauthorized}
        />
      </>
    );
  }

  return (
    <div data-pt-form={item ? item.id : "new"}>
      {body}
      <div className="mt-3 flex flex-wrap items-center gap-2.5">
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={!!f.is_active}
            disabled={ro}
            data-pt-f="is_active"
            onChange={(e) => set("is_active", e.target.checked)}
          />
          Active
        </label>
        <span className="text-[12px] text-white/55">
          Untick and Save to stop offering it in new quotes. Quotes already made
          keep it.
        </span>
        <span className="ml-auto flex flex-wrap items-center gap-2.5">
          {err ? (
            <span
              role="alert"
              className="font-semibold text-[#f87171]"
              data-pt-form-err
            >
              {err}
            </span>
          ) : dirty ? (
            <span className="font-semibold text-[#f87171]">Not saved yet</span>
          ) : null}
          {canEdit ? (
            <button
              type="button"
              className={BLUE_BUTTON}
              disabled={busy || filling || (!!item && !dirty)}
              onClick={save}
              data-pt-form-save
            >
              {busy ? "Saving…" : "Save"}
            </button>
          ) : null}
          <button
            type="button"
            className={PLAIN_BUTTON}
            onClick={onCancel}
            data-pt-form-cancel
          >
            {canEdit ? "Cancel" : "Close"}
          </button>
        </span>
      </div>
    </div>
  );
}

/** City：同一张城市列表；选「+ New city…」当场加（POST cities，直接存 ⇒ 蓝色 Add city）。 */
function CityField({
  label,
  value,
  cities,
  disabled,
  allowNone,
  filled = false,
  hint = null,
  suggest = null,
  onChange,
  onCityAdded,
  onUnauthorized,
  field,
}: {
  label: ReactNode;
  value: number | null;
  cities: PtCity[];
  disabled: boolean;
  allowNone: boolean;
  /** Fill from screenshot 填过、还没存：浅蓝边。 */
  filled?: boolean;
  /** 截图上读到、城市表里没有的城市（黄字）。 */
  hint?: string | null;
  /** 选「+ New city…」时预先填好的城市名 / 州。 */
  suggest?: { name: string; state: string } | null;
  onChange: (v: number | null) => void;
  onCityAdded: (c: PtCity) => void;
  onUnauthorized: () => void;
  field: string;
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [state, setState] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const shown = cities.filter((c) => c.is_active || c.id === value);

  async function add() {
    setBusy(true);
    setErr(null);
    try {
      const c = (await saveLibraryItem("cities", null, {
        name: name.trim(),
        state: state.trim(),
      })) as PtCity;
      onCityAdded(c);
      onChange(c.id);
      setAdding(false);
      setName("");
      setState("");
    } catch (error) {
      if (isStatus(error, 401)) onUnauthorized();
      else setErr(describeError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={LABEL}>
      <span>{label}</span>
      <SelectMenu
        tone="dark"
        aria-label="City"
        value={value == null ? "" : String(value)}
        disabled={disabled}
        searchThreshold={10}
        options={[
          ...(allowNone
            ? [{ value: "", label: "—" }]
            : value == null
              ? [{ value: "", label: "Pick a city…" }]
              : []),
          ...shown.map((c) => ({
            value: String(c.id),
            label: cityName(cities, c.id),
          })),
          ...(disabled ? [] : [{ value: "__new", label: "+ New city…" }]),
        ]}
        onChange={(v) => {
          if (v === "__new") {
            if (suggest && !name && !state) {
              setName(suggest.name);
              setState(suggest.state);
            }
            setAdding(true);
          } else onChange(v ? Number(v) : null);
        }}
        className={filled ? FILLED_FIELD : FIELD}
        data-pt-f={field}
        data-pt-filled={filled ? "" : undefined}
      />
      {hint ? (
        <span
          className="text-[12px] font-normal text-[#fcd34d]"
          data-pt-city-hint
        >
          {hint}
        </span>
      ) : null}
      {adding ? (
        <div
          className="mt-1 flex flex-wrap items-center gap-2 font-normal"
          data-pt-new-city
        >
          <input
            className={cn(FIELD, "w-[160px]!")}
            placeholder="City name"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            data-pt-city-name
          />
          <input
            className={cn(FIELD, "w-[70px]!")}
            placeholder="State"
            value={state}
            maxLength={40}
            onChange={(e) => setState(e.target.value)}
            data-pt-city-state
          />
          <button
            type="button"
            className={BLUE_SMALL_BUTTON}
            disabled={busy || !name.trim()}
            onClick={add}
            data-pt-city-add
          >
            {busy ? "Adding…" : "Add city"}
          </button>
          <button
            type="button"
            className={SMALL_BUTTON}
            onClick={() => setAdding(false)}
          >
            Cancel
          </button>
          {err ? (
            <span className="font-semibold text-[#f87171]">{err}</span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Linked product：选填，按产品码 / 名字搜（最多 30 条）；不印在报价上。 */
function ProductField({
  value,
  disabled,
  onChange,
}: {
  value: string | null;
  disabled: boolean;
  onChange: (v: string | null) => void;
}) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<PtProduct[]>([]);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (disabled) return;
    const controller = new AbortController();
    const t = setTimeout(() => {
      searchPtProducts(q.trim(), controller.signal)
        .then((p) => {
          setFound(p);
          setErr(null);
        })
        .catch((error) => {
          if (!controller.signal.aborted) setErr(describeError(error));
        });
    }, 300);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [q, disabled]);
  const label = (p: PtProduct) => `${p.product_code} · ${p.product_name}`;
  const options = [
    { value: "", label: "— None" },
    ...(value && !found.some((p) => p.product_code === value)
      ? [{ value, label: value }]
      : []),
    ...found.map((p) => ({ value: p.product_code, label: label(p) })),
  ];
  return (
    <div className={cn(LABEL, "mt-2.5 max-w-[420px]")}>
      <span>
        Linked product{" "}
        <span className="font-normal text-white/55">
          · optional · the matching product in Products, for reference · not
          printed
        </span>
      </span>
      <SelectMenu
        tone="dark"
        aria-label="Linked product"
        value={value ?? ""}
        disabled={disabled}
        options={options}
        onChange={(v) => onChange(v || null)}
        className={FIELD}
        data-pt-f="product_code"
      />
      {disabled ? null : (
        <input
          className={cn(FIELD, "mt-1")}
          placeholder="Search product code or name…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          data-pt-product-search
        />
      )}
      {err ? <span className="font-normal text-[#f87171]">{err}</span> : null}
    </div>
  );
}

const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

/** 照片：上传（JPG / PNG / WebP，上限按后端 max_bytes）、★ 封面、× 拿掉。挂上 / 拿掉要按 Save 才存。 */
function PhotosField({
  value,
  maxBytes,
  disabled,
  onChange,
  onUnauthorized,
}: {
  value: PtPhotoLink[];
  maxBytes: number;
  disabled: boolean;
  onChange: (v: PtPhotoLink[]) => void;
  onUnauthorized: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  async function upload(files: FileList | File[] | null) {
    const file = files?.[0];
    if (inputRef.current) inputRef.current.value = "";
    if (!file) return;
    setErr(null);
    if (!PHOTO_TYPES.includes(file.type)) {
      setErr("Only JPG, PNG or WebP photos can be uploaded.");
      return;
    }
    if (file.size > maxBytes) {
      setErr(
        `This photo is too large (${mb(file.size)}). The limit is ${mb(maxBytes)}.`,
      );
      return;
    }
    setBusy(true);
    try {
      const p = await uploadPhoto(file);
      if (!value.some((x) => x.photo_id === p.id))
        onChange([...value, { photo_id: p.id, is_cover: value.length === 0 }]);
    } catch (error) {
      if (isStatus(error, 401)) onUnauthorized();
      else setErr(describeError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-pt-photos-field>
      <div className="mt-3 mb-1.5 text-[11.5px] font-semibold text-white/72">
        Photos{" "}
        <span className="font-normal text-white/55">
          · JPG, PNG or WebP, up to {mb(maxBytes)} each · ★ = cover
          {disabled ? null : (
            <span className="max-sm:hidden"> · or drag a photo here</span>
          )}
        </span>
      </div>
      <FileDropZone
        dark
        disabled={disabled || busy}
        onFiles={(files) => void upload(files)}
        onReject={setErr}
      >
        <div className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-2">
          {value.map((p, i) => (
            <div
              key={p.photo_id}
              className={cn(
                "relative aspect-[4/3] overflow-hidden rounded-[8px] border-2 bg-[#334155]",
                p.is_cover ? "border-[#3b82f6]" : "border-transparent",
              )}
              data-pt-photo-link={p.photo_id}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={photoUrl(p.photo_id)}
                alt=""
                className="absolute inset-0 h-full w-full object-cover"
              />
              <button
                type="button"
                disabled={disabled}
                title={p.is_cover ? "Cover photo" : "Make this the cover"}
                aria-label={p.is_cover ? "Cover photo" : "Make this the cover"}
                data-pt-cover={p.photo_id}
                onClick={() =>
                  onChange(value.map((x, j) => ({ ...x, is_cover: j === i })))
                }
                className={cn(
                  "absolute top-1 left-1 grid h-5 w-5 place-items-center rounded-full text-[11px] font-bold",
                  p.is_cover
                    ? "bg-[#3b82f6] text-white"
                    : "bg-black/50 text-white/70",
                )}
              >
                ★
              </button>
              {disabled ? null : (
                <button
                  type="button"
                  aria-label="Remove photo"
                  data-pt-photo-remove={p.photo_id}
                  onClick={() => {
                    const rest = value.filter((_, j) => j !== i);
                    if (p.is_cover && rest[0])
                      rest[0] = { ...rest[0], is_cover: true };
                    onChange(rest);
                  }}
                  className="absolute top-1 right-1 grid h-5 w-5 place-items-center rounded-full bg-black/60 text-[12px] text-white"
                >
                  ×
                </button>
              )}
            </div>
          ))}
          {disabled ? null : (
            <label className="flex aspect-[4/3] cursor-pointer items-center justify-center rounded-[8px] border border-dashed border-white/30 text-[12px] text-white/70">
              {busy ? "Uploading…" : "+ Upload"}
              <input
                ref={inputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                disabled={busy}
                data-pt-upload
                onChange={(e) => upload(e.target.files)}
              />
            </label>
          )}
        </div>
      </FileDropZone>
      {err ? (
        <p
          className="mt-1.5 text-[12.5px] font-semibold text-[#f87171]"
          data-pt-photo-err
        >
          {err}
        </p>
      ) : null}
    </div>
  );
}

// ── Default texts ──

function TextsTab({
  canEdit,
  onDirty,
  onUnauthorized,
}: {
  canEdit: boolean;
  onDirty: (d: boolean) => void;
  onUnauthorized: () => void;
}) {
  const [terms, setTerms] = useState<PtTerm[] | null>(null);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!canEdit) return;
    const controller = new AbortController();
    fetchPtSettings(controller.signal)
      .then((r) => {
        setTerms(r.terms);
        setVals(Object.fromEntries(r.terms.map((t) => [t.key, t.value])));
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (isStatus(error, 401)) onUnauthorized();
        else setLoadErr(describeError(error));
      });
    return () => controller.abort();
  }, [canEdit, onUnauthorized]);

  const changed = (terms ?? []).filter((t) => (vals[t.key] ?? "") !== t.value);
  const dirty = changed.length > 0;
  useEffect(() => onDirty(dirty), [dirty, onDirty]);

  if (!canEdit)
    return (
      <p className="text-white/60" data-pt-texts-locked>
        Only people who can edit quotation rates can see and change the default
        texts.
      </p>
    );
  if (loadErr)
    return <p className="text-[#f87171]">Could not load: {loadErr}</p>;
  if (!terms) return <p className="text-white/60">Loading…</p>;

  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await savePtTerms(
        Object.fromEntries(changed.map((t) => [t.key, vals[t.key] ?? ""])),
      );
      setTerms(r.terms);
      setVals(Object.fromEntries(r.terms.map((t) => [t.key, t.value])));
      setMsg({ ok: true, text: "Saved" });
    } catch (error) {
      if (isStatus(error, 401)) onUnauthorized();
      else setMsg({ ok: false, text: describeError(error) });
    } finally {
      setBusy(false);
    }
  }

  const label = (t: PtTerm) =>
    t.label
      .replace(/^Private tour:\s*/i, "")
      .replace(/^./, (c) => c.toUpperCase());
  return (
    <div data-pt-texts>
      <p className="mt-0 mb-2.5 text-white/55">
        Every new quote starts with these on its pricing page. Changing them
        here does not change quotes already made.
      </p>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(320px,1fr))] gap-3 max-sm:grid-cols-1">
        {terms.map((t) =>
          t.kind === "number" ? (
            <label key={t.key} className={cn(LABEL, "max-w-[260px]")}>
              {label(t)}
              <input
                type="number"
                min={1}
                max={365}
                className={FIELD}
                value={vals[t.key] ?? ""}
                data-pt-term={t.key}
                onChange={(e) =>
                  setVals((v) => ({ ...v, [t.key]: e.target.value }))
                }
              />
            </label>
          ) : (
            <label key={t.key} className={LABEL}>
              {label(t)}
              <textarea
                rows={4}
                className={FIELD}
                value={vals[t.key] ?? ""}
                data-pt-term={t.key}
                onChange={(e) =>
                  setVals((v) => ({ ...v, [t.key]: e.target.value }))
                }
              />
            </label>
          ),
        )}
      </div>
      <div className="mt-2.5 flex items-center gap-2.5">
        <button
          type="button"
          className={BLUE_BUTTON}
          disabled={busy || !dirty}
          onClick={save}
          data-pt-texts-save
        >
          {busy ? "Saving…" : "Save"}
        </button>
        {msg ? (
          <span
            role="status"
            className={cn(
              "font-semibold",
              msg.ok ? "text-[#4ade80]" : "text-[#f87171]",
            )}
          >
            {msg.text}
          </span>
        ) : dirty ? (
          <span className="font-semibold text-[#f87171]">Not saved yet</span>
        ) : null}
      </div>
    </div>
  );
}

// ── Layouts（preview ④ Layouts：每种版式每页放什么、内容从编辑页哪里来）──

function Blk({ t, src, h }: { t: string; src: string; h: number }) {
  return (
    <div
      className="rounded-[6px] border border-dashed border-[rgba(224,184,138,.55)] px-2 py-1.5"
      style={{ minHeight: h }}
    >
      <b className="text-[11.5px] text-[#e0b88a]">{t}</b>
      <div className="text-[11px] text-white/55">← {src}</div>
    </div>
  );
}

function Page({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex w-[260px] flex-none flex-col gap-1.5 rounded-[8px] bg-[#0f0f0f] p-2.5">
      <div className="text-[11px] text-white/55">{title}</div>
      {children}
    </div>
  );
}

function LayoutsTab() {
  return (
    <div data-pt-layouts-tab>
      <p className="mt-0 text-white/55">
        A layout is how the finished quote looks: where each thing goes on each
        page. Staff fill in the client, options, prices and vehicles; Generate
        quote puts them into the layout. Layouts are built from Annie’s samples;
        staff only pick one.
      </p>
      <div className="mb-2.5 flex flex-wrap items-center gap-2.5">
        <b>Southwest Dark</b>
        <span className="text-white/55">· default · from the V23 sample</span>
      </div>
      <div className="flex gap-3 overflow-x-auto pb-1.5">
        <Page title="Page per option (01, 1B, 02…)">
          <Blk
            t="NPE header · Option code · Quote no."
            src="settings + quote"
            h={28}
          />
          <Blk
            t="Title · dates · days/nights · guests"
            src="Option title + Client & trip"
            h={30}
          />
          <div className="grid grid-cols-[2fr_1fr] gap-1">
            <Blk t="Large photo" src="Photos 1 (and 2)" h={90} />
            <div className="grid gap-1">
              <Blk t="Small" src="Photo" h={26} />
              <Blk t="Small" src="Photo" h={26} />
              <Blk t="Small" src="Photo" h={26} />
            </div>
          </div>
          <Blk
            t="DAY 01 | title + text · DAY 02 …"
            src="Option › Days"
            h={50}
          />
          <Blk t="Description block" src="Option › Description blocks" h={24} />
          <div className="grid grid-cols-2 gap-1">
            <Blk t="Package price" src="Prices table" h={40} />
            <Blk t="Inclusions" src="Option › Inclusions" h={40} />
          </div>
          <Blk t="Budget option" src="Option › Budget option" h={24} />
          <Blk
            t="Overnight stay: hotel photos + text"
            src="Option › Hotels"
            h={44}
          />
        </Page>
        <Page title="Pricing page">
          <Blk
            t="Package Pricing table"
            src="Prices table (option × hotel, one column per vehicle)"
            h={90}
          />
          <Blk t="Budget options" src="each option" h={28} />
          <Blk t="Inclusions · Not included" src="Pricing page texts" h={40} />
          <Blk t="Pricing notes · Terms" src="Pricing page texts" h={40} />
        </Page>
        <Page title="Vehicle page">
          <Blk t="Travel in Comfort & Style" src="fixed text" h={24} />
          <Blk t="Vehicle name · 2 photos" src="Vehicles › photos" h={70} />
          <Blk
            t="Technical data · Interior & amenities"
            src="Vehicles › lines"
            h={60}
          />
          <Blk t="Next vehicle…" src="each vehicle ticked" h={30} />
        </Page>
      </div>
      <div className="mt-3 rounded-[12px] border border-dashed border-white/10 px-3.5 py-3 opacity-70">
        <b>More layouts</b>{" "}
        <span className="text-white/55">
          · Each sample Annie sends becomes a layout here.
        </span>
      </div>
    </div>
  );
}
