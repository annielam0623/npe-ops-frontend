"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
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
import { HowToUse } from "@/components/ui/how-to-use";
import { PhoneMore, usePhoneInfo } from "@/components/ui/phone";
import { SelectMenu } from "@/components/ui/select-menu";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  fetchLibrary,
  fetchPhotos,
  fetchPtMeta,
  fetchPtQuote,
  generatePtQuote,
  photoUrl,
  previewPtQuote,
  ptQuotePdfUrl,
  revisePtQuote,
  savePtQuote,
} from "@/lib/pt-api";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { cn } from "@/lib/utils";
import type {
  PtAttraction,
  PtCity,
  PtDay,
  PtHotel,
  PtMeta,
  PtPhoto,
  PtQuote,
  PtQuoteOption,
  PtQuotePatch,
  PtQuoteVehicle,
  PtTexts,
  PtVehicle,
} from "@/types/pt";

import {
  ADD_SMALL_BUTTON,
  BLUE_BUTTON,
  cellKey,
  centsToDollars,
  cityName,
  dollarsToCents,
  FIELD,
  joinPhotos,
  LABEL,
  LINK,
  money,
  newKey,
  photoIdsOf,
  PLAIN_BUTTON,
  priceRows,
  printsAs,
  PT_HOME,
  PT_LIBRARY,
  ptQuoteHref,
  shortStamp,
  SMALL_BUTTON,
  splitPhotos,
  TEXT_FIELDS,
  tripDates,
  vehicleLabel,
} from "./config";

/** 素材库（编辑页挑素材用，只要在用的）。 */
export interface PtLibs {
  cities: PtCity[];
  days: PtDay[];
  attractions: PtAttraction[];
  hotels: PtHotel[];
  vehicles: PtVehicle[];
  photos: PtPhoto[];
}

interface Draft {
  client: PtQuote["client"];
  trip: {
    start_date: string;
    end_date: string;
    guests: string;
    room_basis: string;
  };
  options: PtQuoteOption[];
  vehicles: PtQuoteVehicle[];
  /** 美元文字（"630"），存的时候换成分。 */
  prices: Record<string, string>;
  texts: Omit<PtTexts, "valid_days"> & { valid_days: string };
  layout: string;
  internal_note: string;
}

type Section = keyof Draft;
const SECTIONS: Section[] = [
  "client",
  "trip",
  "options",
  "vehicles",
  "prices",
  "texts",
  "layout",
  "internal_note",
];

function toDraft(q: PtQuote, meta: PtMeta): Draft {
  const prices: Record<string, string> = {};
  for (const [k, v] of Object.entries(q.prices ?? {}))
    prices[k] = centsToDollars(v);
  const t = q.texts ?? meta.default_texts;
  return {
    client: {
      name: q.client?.name ?? "",
      phone: q.client?.phone ?? "",
      email: q.client?.email ?? "",
    },
    trip: {
      start_date: q.trip?.start_date ?? "",
      end_date: q.trip?.end_date ?? "",
      guests: q.trip?.guests == null ? "" : String(q.trip.guests),
      room_basis: q.trip?.room_basis ?? "",
    },
    options: q.options ?? [],
    vehicles: q.vehicles ?? [],
    prices,
    texts: {
      vehicles_intro: t.vehicles_intro ?? "",
      budget_summary: t.budget_summary ?? "",
      inclusions: t.inclusions ?? "",
      not_included: t.not_included ?? "",
      pricing_notes: t.pricing_notes ?? "",
      terms: t.terms ?? "",
      valid_days: t.valid_days == null ? "" : String(t.valid_days),
    },
    layout: q.layout || meta.default_layout,
    internal_note: q.internal_note ?? "",
  };
}

/** 现在的方案 / 酒店 / 车型对得上的价格格子（删掉的不留）。 */
function liveCells(d: Pick<Draft, "options" | "vehicles">): string[] {
  const out: string[] = [];
  for (const r of priceRows(d.options))
    for (const v of d.vehicles) out.push(cellKey(r.option, r.hotel, v));
  return out;
}

/** 比较用：价格只看现在对得上的格子。 */
function sectionJson(d: Draft, s: Section): string {
  if (s === "prices") {
    const o: Record<string, string> = {};
    for (const k of liveCells(d)) o[k] = (d.prices[k] ?? "").trim();
    return JSON.stringify(o);
  }
  return JSON.stringify(d[s]);
}

type BuildResult = { patch: PtQuotePatch } | { error: string };

function buildPatch(d: Draft, changed: Section[]): BuildResult {
  const patch: PtQuotePatch = {};
  for (const s of changed) {
    if (s === "trip") {
      const g = d.trip.guests.trim();
      if (g && !/^\d+$/.test(g))
        return { error: "Guests: type a whole number, like 15." };
      patch.trip = {
        start_date: d.trip.start_date || null,
        end_date: d.trip.end_date || null,
        guests: g ? Number(g) : null,
        room_basis: d.trip.room_basis,
      };
    } else if (s === "prices") {
      const prices: Record<string, number | null> = {};
      for (const r of priceRows(d.options)) {
        for (const v of d.vehicles) {
          const k = cellKey(r.option, r.hotel, v);
          const c = dollarsToCents(d.prices[k] ?? "");
          if (c === undefined)
            return {
              error: `Price table, ${r.label} × ${vehicleLabel(v)}: type a price like 630 or 630.50.`,
            };
          prices[k] = c;
        }
      }
      patch.prices = prices;
    } else if (s === "texts") {
      const vd = d.texts.valid_days.trim();
      if (vd && !/^\d+$/.test(vd))
        return { error: "Valid for (days): type a whole number, like 14." };
      patch.texts = { ...d.texts, valid_days: vd ? Number(vd) : null };
    } else if (s === "client") patch.client = d.client;
    else if (s === "options") patch.options = d.options;
    else if (s === "vehicles") patch.vehicles = d.vehicles;
    else if (s === "layout") patch.layout = d.layout;
    else if (s === "internal_note") patch.internal_note = d.internal_note;
  }
  // 方案 / 车型变了，价格格子跟着重发（后端按现在的方案 / 酒店 / 车型重排）。
  if ((patch.options || patch.vehicles) && !patch.prices) {
    const r = buildPatch(d, ["prices"]);
    if ("error" in r) return r;
    patch.prices = r.patch.prices;
  }
  return { patch };
}

/** 价格表的空格：「Option 1B – Hyatt Place × 19-seat」。 */
function emptyCells(d: Draft): string[] {
  const out: string[] = [];
  for (const r of priceRows(d.options))
    for (const v of d.vehicles)
      if (!(d.prices[cellKey(r.option, r.hotel, v)] ?? "").trim())
        out.push(`${r.label} × ${vehicleLabel(v)}`);
  return out;
}

type View =
  | { kind: "loading" }
  | { kind: "not-found" }
  | { kind: "forbidden" }
  | { kind: "error"; message: string }
  | { kind: "ready"; quote: PtQuote; meta: PtMeta; libs: PtLibs };

/**
 * 一张私人团报价（preview ② Quote editor / ③ After Generate quote）。
 * 从 Quotation 列表、从 My Workspace 任务进的是同一页（/quotation/private-tour/{id}）。
 */
export function PtQuoteEditor({ id }: { id: number }) {
  const [view, setView] = useState<View>({ kind: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  // 这一次在页面上按了 Generate quote：出「NPE-… is ready.」那句（同 TCQ）。
  const [justGenerated, setJustGenerated] = useState(false);
  const redirectingRef = useRef(false);

  const toLogin = useCallback(() => {
    if (!redirectingRef.current) {
      redirectingRef.current = true;
      window.location.href = buildLegacyLoginRedirectUrl(window.location.href);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all([
      fetchPtQuote(id, signal),
      fetchPtMeta(signal),
      fetchLibrary("cities", {}, signal),
      fetchLibrary("days", {}, signal),
      fetchLibrary("attractions", {}, signal),
      fetchLibrary("hotels", {}, signal),
      fetchLibrary("vehicles", {}, signal),
      fetchPhotos(signal),
    ])
      .then(([quote, meta, cities, days, attractions, hotels, vehicles, ph]) =>
        setView({
          kind: "ready",
          quote,
          meta,
          libs: {
            cities,
            days,
            attractions,
            hotels,
            vehicles,
            photos: ph.photos,
          },
        }),
      )
      .catch((error) => {
        if (signal.aborted) return;
        if (isStatus(error, 401)) toLogin();
        else if (isStatus(error, 404)) setView({ kind: "not-found" });
        else if (isStatus(error, 403)) setView({ kind: "forbidden" });
        else setView({ kind: "error", message: describeError(error) });
      });
    return () => controller.abort();
  }, [id, reloadKey, toLogin]);

  return (
    <main className={cn(plex.className, "text-[14px] text-[#e6edf5]")}>
      <CenteredPage className="flex flex-col gap-3.5">
        {view.kind === "loading" ? (
          <Crumb>Loading…</Crumb>
        ) : view.kind === "not-found" ? (
          <Plain>This quote does not exist (or was removed).</Plain>
        ) : view.kind === "forbidden" ? (
          <Plain>
            You do not have access to quotations. Ask an admin to tick Quotation
            for you.
          </Plain>
        ) : view.kind === "error" ? (
          <Plain>
            <p className="text-[#f87171]">Could not load: {view.message}</p>
            <button
              type="button"
              className={cn(PLAIN_BUTTON, "mt-2")}
              onClick={() => setReloadKey((k) => k + 1)}
            >
              Retry
            </button>
          </Plain>
        ) : view.quote.status === "generated" ? (
          <Issued
            quote={view.quote}
            meta={view.meta}
            justGenerated={justGenerated}
            onUnauthorized={toLogin}
          />
        ) : (
          <Editor
            key={view.quote.id}
            quote={view.quote}
            meta={view.meta}
            libs={view.libs}
            onQuote={(quote) =>
              setView((v) => (v.kind === "ready" ? { ...v, quote } : v))
            }
            onGenerated={(quote) => {
              setJustGenerated(true);
              setView((v) => (v.kind === "ready" ? { ...v, quote } : v));
            }}
            onUnauthorized={toLogin}
          />
        )}
      </CenteredPage>
    </main>
  );
}

function Crumb({ children }: { children: ReactNode }) {
  return <div className="text-[12.5px] text-white/55">{children}</div>;
}

function Plain({ children }: { children: ReactNode }) {
  return (
    <>
      <Crumb>
        <Link href={PT_HOME} className="hover:text-white">
          Quotation › Private Tour
        </Link>
      </Crumb>
      <section className="rounded-[16px] border border-white/10 bg-white/[.032] p-[18px] text-white/70">
        {children}
      </section>
    </>
  );
}

/** 深色卡片（照 TCQ）：标题 + 灰字说明（手机上收进「i」）+ 右边按钮。 */
function Card({
  title,
  note,
  aside,
  children,
  label,
}: {
  title: string;
  note?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  label?: string;
}) {
  const info = usePhoneInfo();
  return (
    <section
      aria-label={label ?? title}
      className="rounded-[16px] border border-white/10 bg-white/[.032] p-[18px] max-sm:p-3"
    >
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1.5">
        <h2 className="text-[15px] font-semibold">
          {title}
          {note ? info.button : null}
        </h2>
        {note ? (
          <span className={cn("text-[13px] text-white/62", info.hide)}>
            {note}
          </span>
        ) : null}
        {aside ? (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {aside}
          </div>
        ) : null}
      </div>
      {children}
    </section>
  );
}

const SUB = "mt-3 mb-1.5 text-[11.5px] font-semibold text-white/72";

const HOW_TO_EDIT = [
  "Fill in the client and trip at the top. They print on every page of the PDF.",
  "Add an option for each itinerary you offer. Give it a code (01, 1B, 02) and a title. Add days from the library or blank ones; you can change the text. Drag ⠿ to change the order of the options.",
  "Pick 4 or 5 photos for each option, in order: 4 print as 1 large and 3 small, 5 as 2 large and 3 small.",
  "Pick 1 or 2 hotels. Only hotels in the city where that night is spent are listed (tick Show all hotels to see the rest). Their photos and text come from the library. Add a budget option and tick what is included.",
  "Tick the vehicles to offer. Each one becomes a column in the price table and gets a section on the vehicle page.",
  "Fill every price in the table once, in USD per guest. The option pages and the pricing page both use it. The internal note is never printed.",
  "Click Save draft to keep your work; you can come back to a draft any time. If you leave with unsaved changes, you are asked first.",
  "Preview PDF shows the PDF without taking a quote number. Generate quote takes the number, locks the quote and marks the My Workspace task Quote sent. It is grey until every price is filled; the red text says which ones are empty.",
  "After that the quote is read-only: download the PDF and email it to the client. To change it, click Revise: it makes a new draft and gets a new number when you generate it.",
];

/** link：弹窗被浏览器拦了时，在提示里给一个打开预览的链接（不离开编辑页）。 */
type Msg = { ok: boolean; text: string; link?: string } | null;

function Editor({
  quote,
  meta,
  libs,
  onQuote,
  onGenerated,
  onUnauthorized,
}: {
  quote: PtQuote;
  meta: PtMeta;
  libs: PtLibs;
  onQuote: (q: PtQuote) => void;
  onGenerated: (q: PtQuote) => void;
  onUnauthorized: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => toDraft(quote, meta));
  const [saved, setSaved] = useState<Draft>(() => toDraft(quote, meta));
  const [busy, setBusy] = useState<null | "save" | "preview" | "generate">(
    null,
  );
  const [msg, setMsg] = useState<Msg>(null);
  // 方案默认：电脑上第一个展开；手机上全收起（preview ⑤）。
  const [open, setOpen] = useState<Set<string>>(
    () => new Set(quote.options[0] ? [quote.options[0].key] : []),
  );
  useEffect(() => {
    if (window.matchMedia("(max-width: 639px)").matches) setOpen(new Set());
  }, []);

  const changed = useMemo(
    () =>
      SECTIONS.filter((s) => sectionJson(draft, s) !== sectionJson(saved, s)),
    [draft, saved],
  );
  const dirty = changed.length > 0;
  useLeaveGuard(dirty, "This quote has unsaved changes. Leave without saving?");

  const empty = useMemo(() => emptyCells(draft), [draft]);
  /** 改一块：给值，或给「按最新的那一块算」的函数（同一刻连点几下不会互相盖掉）。 */
  const set = <S extends Section>(
    s: S,
    v: Draft[S] | ((cur: Draft[S]) => Draft[S]),
  ) => {
    setMsg(null);
    setDraft((d) => ({
      ...d,
      [s]: typeof v === "function" ? (v as (c: Draft[S]) => Draft[S])(d[s]) : v,
    }));
  };

  /** 有没存的改动就先存；存不了 ⇒ 显示 Save 的错误、返回 false。 */
  async function saveIfDirty(): Promise<boolean> {
    if (!dirty) return true;
    const r = buildPatch(draft, changed);
    if ("error" in r) {
      setMsg({ ok: false, text: r.error });
      return false;
    }
    try {
      const q = await savePtQuote(quote.id, r.patch);
      const next = toDraft(q, meta);
      setSaved(next);
      setDraft(next);
      onQuote(q);
      return true;
    } catch (error) {
      if (isStatus(error, 401)) onUnauthorized();
      else setMsg({ ok: false, text: describeError(error) });
      return false;
    }
  }

  async function save() {
    setBusy("save");
    setMsg(null);
    const ok = await saveIfDirty();
    if (ok) setMsg({ ok: true, text: "Saved" });
    setBusy(null);
  }

  async function preview() {
    // 先开窗口（点击当下开，浏览器才不拦），拿到 PDF 再填进去。
    const win = window.open("", "_blank");
    setBusy("preview");
    setMsg(null);
    try {
      if (!(await saveIfDirty())) {
        win?.close();
        return;
      }
      const blob = await previewPtQuote(quote.id);
      const url = URL.createObjectURL(blob);
      const head = dirty ? "Saved · preview" : "Preview";
      if (win) {
        win.location.href = url;
        setMsg({ ok: true, text: `${head} opened` });
      } else {
        setMsg({ ok: true, text: `${head} ready:`, link: url });
      }
    } catch (error) {
      win?.close();
      if (isStatus(error, 401)) onUnauthorized();
      else setMsg({ ok: false, text: describeError(error) });
    } finally {
      setBusy(null);
    }
  }

  async function generate() {
    setBusy("generate");
    setMsg(null);
    try {
      if (!(await saveIfDirty())) return;
      const q = await generatePtQuote(quote.id);
      onGenerated(q);
    } catch (error) {
      if (isStatus(error, 401)) onUnauthorized();
      else setMsg({ ok: false, text: describeError(error) });
    } finally {
      setBusy(null);
    }
  }

  const updateOption = (
    key: string,
    fn: (cur: PtQuoteOption) => PtQuoteOption,
  ) => set("options", (list) => list.map((x) => (x.key === key ? fn(x) : x)));

  function addOption() {
    const key = newKey(
      "o",
      draft.options.map((o) => o.key),
    );
    const codes = new Set(draft.options.map((o) => o.code));
    let n = draft.options.length + 1;
    while (codes.has(String(n).padStart(2, "0"))) n++;
    const o: PtQuoteOption = {
      key,
      code: String(n).padStart(2, "0"),
      title: "",
      days: [],
      blocks: [],
      hotels: [],
      hero_photo_ids: [],
      small_photo_ids: [],
      hotel_note: "",
      budget_option: "",
      inclusions: [],
    };
    set("options", [...draft.options, o]);
    setOpen((s) => new Set(s).add(key));
  }

  const dragFrom = useRef<number | null>(null);
  function dropOn(i: number) {
    const from = dragFrom.current;
    dragFrom.current = null;
    if (from == null || from === i) return;
    const list = [...draft.options];
    const [moved] = list.splice(from, 1);
    list.splice(i, 0, moved);
    set("options", list);
  }

  const libVehicles = libs.vehicles;
  const extraVehicles = draft.vehicles.filter(
    (v) => !libVehicles.some((lv) => lv.id === v.library_id),
  );
  function toggleVehicle(lv: PtVehicle) {
    const has = draft.vehicles.find((v) => v.library_id === lv.id);
    if (has) {
      set("vehicles", (list) => list.filter((v) => v.library_id !== lv.id));
      return;
    }
    if (draft.vehicles.length >= 6) {
      setMsg({ ok: false, text: "Pick at most 6 vehicles." });
      return;
    }
    const lines = (s: string) =>
      (s || "")
        .split("\n")
        .map((x) => x.trim())
        .filter(Boolean);
    set("vehicles", (list) => [
      ...list.filter((v) => v.library_id !== lv.id),
      {
        key: newKey(
          "v",
          list.map((v) => v.key),
        ),
        library_id: lv.id,
        name: lv.name,
        seats: lv.seats,
        intro: lv.intro,
        tech_lines: lines(lv.tech_lines),
        amenity_lines: lines(lv.amenity_lines),
        photo_ids: photoIdsOf(lv.photos),
      },
    ]);
  }

  const rows = priceRows(draft.options);
  const title = draft.client.name.trim() || "New quote";
  const prints = printsAs({
    start_date: draft.trip.start_date || null,
    end_date: draft.trip.end_date || null,
    guests: /^\d+$/.test(draft.trip.guests) ? Number(draft.trip.guests) : null,
    room_basis: draft.trip.room_basis,
  });

  return (
    <>
      <Crumb>
        <Link href={PT_HOME} className="hover:text-white">
          Quotation › Private Tour
        </Link>{" "}
        › <b className="text-white">Draft · {title}</b> &nbsp;·&nbsp;{" "}
        <Link
          href={`/workspace/${quote.item_id}`}
          className={LINK}
          data-pt-task
        >
          My Workspace task {quote.item_no}
        </Link>
      </Crumb>

      <div className="max-sm:hidden">
        <HowToUse dark title="How to use" items={HOW_TO_EDIT} />
      </div>

      <Card title="1 Client & trip" note="Prints on every page">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3 max-sm:grid-cols-2 max-sm:gap-2">
          <label className={LABEL}>
            Client name
            <input
              className={FIELD}
              value={draft.client.name}
              maxLength={200}
              data-pt="client-name"
              onChange={(e) =>
                set("client", { ...draft.client, name: e.target.value })
              }
            />
          </label>
          <label className={LABEL}>
            Phone
            <input
              type="tel"
              className={FIELD}
              value={draft.client.phone}
              maxLength={50}
              onChange={(e) =>
                set("client", { ...draft.client, phone: e.target.value })
              }
            />
          </label>
          <label className={LABEL}>
            Email
            <input
              type="email"
              className={FIELD}
              value={draft.client.email}
              maxLength={200}
              onChange={(e) =>
                set("client", { ...draft.client, email: e.target.value })
              }
            />
          </label>
          <label className={LABEL}>
            Travel from
            <input
              type="date"
              className={FIELD}
              value={draft.trip.start_date}
              data-pt="start"
              onChange={(e) =>
                set("trip", { ...draft.trip, start_date: e.target.value })
              }
            />
          </label>
          <label className={LABEL}>
            Travel to
            <input
              type="date"
              className={FIELD}
              value={draft.trip.end_date}
              data-pt="end"
              onChange={(e) =>
                set("trip", { ...draft.trip, end_date: e.target.value })
              }
            />
          </label>
          <label className={LABEL}>
            Guests
            <input
              type="number"
              min={1}
              className={FIELD}
              value={draft.trip.guests}
              data-pt="guests"
              onChange={(e) =>
                set("trip", { ...draft.trip, guests: e.target.value })
              }
            />
          </label>
          <label className={LABEL}>
            Room basis
            <input
              className={FIELD}
              value={draft.trip.room_basis}
              maxLength={200}
              placeholder="Individual hotel rooms"
              onChange={(e) =>
                set("trip", { ...draft.trip, room_basis: e.target.value })
              }
            />
          </label>
        </div>
        {prints ? (
          <p className="mt-2 text-[12px] text-white/55" data-pt-prints>
            Prints as: {prints}
          </p>
        ) : null}
      </Card>

      <Card
        title="2 Options"
        note="One page each in the PDF · drag ⠿ to reorder"
        aside={
          <button
            type="button"
            className={ADD_SMALL_BUTTON}
            onClick={addOption}
            disabled={draft.options.length >= 10}
            data-pt-add-option
          >
            + Add option
          </button>
        }
      >
        {draft.options.length ? null : (
          <p className="text-white/55">No options yet. Click + Add option.</p>
        )}
        {draft.options.map((o, i) => (
          <OptionCard
            key={o.key}
            option={o}
            libs={libs}
            meta={meta}
            open={open.has(o.key)}
            onToggle={() =>
              setOpen((s) => {
                const n = new Set(s);
                if (n.has(o.key)) n.delete(o.key);
                else n.add(o.key);
                return n;
              })
            }
            onChange={(fn) => updateOption(o.key, fn)}
            onRemove={() =>
              set(
                "options",
                draft.options.filter((_, j) => j !== i),
              )
            }
            onDragStart={() => (dragFrom.current = i)}
            onDrop={() => dropOn(i)}
          />
        ))}
      </Card>

      <Card
        title="3 Vehicles"
        note="Each one becomes a price column and gets a section on the vehicle page"
      >
        <div className="flex flex-wrap gap-1.5" data-pt-vehicles>
          {libVehicles.map((lv) => {
            const on = draft.vehicles.some((v) => v.library_id === lv.id);
            return (
              <label key={lv.id} className={chip(on)}>
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => toggleVehicle(lv)}
                  data-pt-vehicle={lv.id}
                />
                {lv.name}
              </label>
            );
          })}
          {extraVehicles.map((v) => (
            <label key={v.key} className={chip(true)}>
              <input
                type="checkbox"
                checked
                onChange={() =>
                  set(
                    "vehicles",
                    draft.vehicles.filter((x) => x !== v),
                  )
                }
              />
              {v.name}
              <span className="text-white/50">· no longer in the library</span>
            </label>
          ))}
          {!libVehicles.length && !extraVehicles.length ? (
            <span className="text-white/55">
              No vehicles in the library yet. Add them in{" "}
              <Link href={`${PT_LIBRARY}?tab=vehicles`} className={LINK}>
                Library › Vehicles
              </Link>
              .
            </span>
          ) : null}
        </div>
      </Card>

      <Card
        title="4 Prices"
        note="USD per guest · one row per option and hotel, one column per vehicle · fill each once: the option pages and the pricing page both use it"
      >
        {rows.length && draft.vehicles.length ? (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse" data-pt-prices>
              <thead>
                <tr>
                  <th className="px-2 py-1.5 text-left text-[11.5px] font-semibold text-white/62">
                    Option &amp; hotel
                  </th>
                  {draft.vehicles.map((v) => (
                    <th
                      key={v.key}
                      className="px-2 py-1.5 text-right text-[11.5px] font-semibold text-white/62"
                    >
                      {vehicleLabel(v)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.option.key}|${r.hotel?.key ?? "-"}`}>
                    <td className="border-t border-white/[.07] px-2 py-[5px] whitespace-nowrap">
                      {r.label}
                    </td>
                    {draft.vehicles.map((v) => {
                      const k = cellKey(r.option, r.hotel, v);
                      const val = draft.prices[k] ?? "";
                      return (
                        <td
                          key={k}
                          className="border-t border-white/[.07] px-2 py-[5px]"
                        >
                          <div className="flex items-center justify-end gap-1">
                            $
                            <input
                              inputMode="decimal"
                              className={cn(
                                FIELD,
                                "w-[110px]! text-right max-sm:w-[84px]!",
                                !val.trim() && "border-[#f87171]!",
                              )}
                              value={val}
                              data-pt-cell={k}
                              aria-label={`${r.label} ${vehicleLabel(v)}`}
                              onChange={(e) => {
                                const value = e.target.value;
                                set("prices", (cur) => ({
                                  ...cur,
                                  [k]: value,
                                }));
                              }}
                            />
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-white/55">
            Add an option and tick a vehicle; the price table appears here.
          </p>
        )}
        {empty.length ? (
          <p
            className="mt-2.5 font-semibold text-[#f87171]"
            data-pt-empty-cells
          >
            Fill every price before you generate the quote. Empty:{" "}
            {empty.join("; ")}.
          </p>
        ) : null}
        <label className={cn(LABEL, "mt-3")}>
          Internal note (not printed)
          <textarea
            className={cn(FIELD, "min-h-[70px]")}
            value={draft.internal_note}
            placeholder="How the prices were worked out, cost notes…"
            data-pt="note"
            onChange={(e) => set("internal_note", e.target.value)}
          />
        </label>
      </Card>

      <Card
        title="5 Pricing page texts"
        note="Start from the defaults in Library › Default texts; change them for this quote only"
      >
        <div className="grid grid-cols-[repeat(auto-fit,minmax(320px,1fr))] gap-3 max-sm:grid-cols-1">
          {TEXT_FIELDS.map((f) => (
            <label key={f.key} className={LABEL}>
              <span>
                {f.label}{" "}
                <span className="font-normal text-white/55">
                  ·{" "}
                  <button
                    type="button"
                    className="text-[#7dd3fc] hover:text-white"
                    data-pt-reset={f.key}
                    onClick={(e) => {
                      e.preventDefault();
                      set("texts", {
                        ...draft.texts,
                        [f.key]: String(meta.default_texts[f.key] ?? ""),
                      });
                    }}
                  >
                    Reset to default
                  </button>
                </span>
              </span>
              <textarea
                rows={4}
                className={FIELD}
                value={String(draft.texts[f.key] ?? "")}
                data-pt-text={f.key}
                onChange={(e) =>
                  set("texts", { ...draft.texts, [f.key]: e.target.value })
                }
              />
            </label>
          ))}
        </div>
        <label className={cn(LABEL, "mt-3 max-w-[220px]")}>
          Valid for (days)
          <input
            type="number"
            min={1}
            max={365}
            className={FIELD}
            value={draft.texts.valid_days}
            placeholder={String(meta.default_texts.valid_days ?? 14)}
            data-pt="valid-days"
            onChange={(e) =>
              set("texts", { ...draft.texts, valid_days: e.target.value })
            }
          />
        </label>
      </Card>

      <Card
        title="6 Layout"
        note="How the finished quote looks: where each thing goes. Your content fills it in."
      >
        <div className="flex flex-wrap items-start gap-3.5" data-pt-layouts>
          {meta.layouts.map((l) => {
            const on = draft.layout === l.key;
            return (
              <label
                key={l.key}
                className={cn(
                  "flex max-w-[360px] items-start gap-2.5 rounded-[12px] p-2.5",
                  on ? "border-2 border-[#3b82f6]" : "border border-white/15",
                )}
              >
                <input
                  type="radio"
                  name="pt-layout"
                  className="mt-[3px]"
                  checked={on}
                  onChange={() => set("layout", l.key)}
                  data-pt-layout={l.key}
                />
                <span>
                  <b>{l.name}</b>
                  {l.key === meta.default_layout ? (
                    <span className="text-white/55"> · default</span>
                  ) : null}
                  {l.key === "southwest_dark" ? (
                    <>
                      <br />
                      <span className="text-[12px] text-white/55">
                        Dark pages, bronze headings. One page per option
                        (photos, days, price, inclusions, budget option,
                        overnight stay), then the pricing page and the vehicle
                        page.
                      </span>
                    </>
                  ) : null}
                  <br />
                  <Link
                    href={`${PT_LIBRARY}?tab=layouts`}
                    className="text-[12px] text-[#7dd3fc] hover:text-white"
                  >
                    See the layout →
                  </Link>
                </span>
              </label>
            );
          })}
          <label className="flex max-w-[360px] items-start gap-2.5 rounded-[12px] border border-dashed border-white/20 p-2.5 opacity-60">
            <input
              type="radio"
              name="pt-layout"
              disabled
              className="mt-[3px]"
            />
            <span>
              <b>More layouts</b>
              <br />
              <span className="text-[12px] text-white/55">
                From Annie’s samples (coming).
              </span>
            </span>
          </label>
        </div>
      </Card>

      <div
        className="sticky bottom-0 z-[4] flex flex-wrap items-center gap-2.5 border-t border-white/10 bg-[rgba(6,16,28,.96)] py-2.5"
        data-pt-foot
      >
        <button
          type="button"
          className={BLUE_BUTTON}
          disabled={busy !== null}
          onClick={save}
          data-pt-save
        >
          {busy === "save" ? "Saving…" : "Save draft"}
        </button>
        <PhoneMore up label="More quote actions">
          <button
            type="button"
            className={PLAIN_BUTTON}
            disabled={busy !== null}
            onClick={preview}
            data-pt-preview
          >
            {busy === "preview" ? "Making the PDF…" : "Preview PDF"}
          </button>
        </PhoneMore>
        <button
          type="button"
          className={BLUE_BUTTON}
          disabled={busy !== null || empty.length > 0}
          title={empty.length ? "Fill every price first" : undefined}
          onClick={generate}
          data-pt-generate
        >
          {busy === "generate" ? "Generating…" : "Generate quote"}
        </button>
        <span role="status" data-pt-msg className="text-[13px]">
          {msg ? (
            <span
              className={cn(
                "font-semibold",
                msg.ok ? "text-[#4ade80]" : "text-[#f87171]",
              )}
            >
              {msg.text}
              {msg.link ? (
                <>
                  {" "}
                  <a
                    href={msg.link}
                    target="_blank"
                    rel="noreferrer"
                    className={LINK}
                    data-pt-preview-link
                  >
                    Open the preview
                  </a>
                </>
              ) : null}
            </span>
          ) : dirty ? (
            <span className="font-semibold text-[#f87171]">
              Not saved yet: {changed.length}{" "}
              {changed.length === 1 ? "change" : "changes"}
            </span>
          ) : null}
        </span>
      </div>
      <div className="sm:hidden">
        <HowToUse dark title="How to use" items={HOW_TO_EDIT} />
      </div>
    </>
  );
}

function chip(on: boolean) {
  return cn(
    "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-[3px] text-[12px]",
    on ? "border-[#7dd3fc] text-[#7dd3fc]" : "border-white/[.18]",
  );
}

/** 一个方案（preview ② 的 .opt）：收起时一行，展开后 Days / Photos / Description blocks / Hotels / Budget / Inclusions。 */
function OptionCard({
  option: o,
  libs,
  meta,
  open,
  onToggle,
  onChange,
  onRemove,
  onDragStart,
  onDrop,
}: {
  option: PtQuoteOption;
  libs: PtLibs;
  meta: PtMeta;
  open: boolean;
  onToggle: () => void;
  /** 给「按最新的方案算」的函数（同一刻连点几下不会互相盖掉）。 */
  onChange: (fn: (cur: PtQuoteOption) => PtQuoteOption) => void;
  onRemove: () => void;
  onDragStart: () => void;
  onDrop: () => void;
}) {
  const [pickDay, setPickDay] = useState("");
  const [pickBlock, setPickBlock] = useState("");
  const [allPhotos, setAllPhotos] = useState(false);
  const [allHotels, setAllHotels] = useState(false);
  const [newIncl, setNewIncl] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const patch = (
    p:
      Partial<PtQuoteOption> | ((cur: PtQuoteOption) => Partial<PtQuoteOption>),
  ) =>
    onChange((cur) => ({ ...cur, ...(typeof p === "function" ? p(cur) : p) }));

  const head = (
    <div
      className="flex flex-wrap items-center gap-2"
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDrop}
    >
      <span
        draggable
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = "move";
          onDragStart();
        }}
        title="Drag to reorder"
        className="cursor-grab text-[16px] text-white/40 select-none"
        data-pt-grip
      >
        ⠿
      </span>
      <input
        className={cn(FIELD, "w-16! text-center font-bold!")}
        value={o.code}
        maxLength={10}
        aria-label="Code"
        data-pt-opt-code
        onChange={(e) => patch({ code: e.target.value })}
      />
      <input
        className={cn(FIELD, "min-w-[180px] flex-1")}
        value={o.title}
        maxLength={200}
        aria-label="Title"
        placeholder="Title"
        data-pt-opt-title
        onChange={(e) => patch({ title: e.target.value })}
      />
      {open ? null : (
        <span className="text-[12px] text-white/55">
          {o.days.length} {o.days.length === 1 ? "day" : "days"}
          {o.hotels.length
            ? ` · ${o.hotels.map((h) => h.name).join(" / ")}`
            : ""}
        </span>
      )}
      <button
        type="button"
        className={SMALL_BUTTON}
        onClick={onToggle}
        data-pt-opt-toggle
      >
        {open ? "Close ▾" : "Edit ▸"}
      </button>
      <button
        type="button"
        className={SMALL_BUTTON}
        onClick={onRemove}
        data-pt-opt-remove
      >
        Remove
      </button>
    </div>
  );

  if (!open) {
    return (
      <div
        className="mb-3 rounded-[12px] border border-white/10 bg-white/[.02] px-3.5 py-3"
        data-pt-option={o.key}
      >
        {head}
      </div>
    );
  }

  const libDay = (id: number | null) => libs.days.find((d) => d.id === id);
  // 照片候选：这个方案每天关联的景点 + 描述块景点的照片；Show all photos = 全部。
  const attractionIds = new Set<number>();
  for (const d of o.days)
    for (const a of libDay(d.library_id)?.attraction_ids ?? [])
      attractionIds.add(a);
  for (const b of o.blocks) if (b.library_id) attractionIds.add(b.library_id);
  const photoName = new Map<number, string>();
  const candidates: number[] = [];
  for (const a of libs.attractions) {
    if (!attractionIds.has(a.id)) continue;
    for (const p of photoIdsOf(a.photos)) {
      if (!photoName.has(p)) {
        photoName.set(p, a.name);
        candidates.push(p);
      }
    }
  }
  for (const p of libs.photos)
    if (!photoName.has(p.id) && p.caption) photoName.set(p.id, p.caption);
  const picked = joinPhotos(o);
  const shown = allPhotos
    ? [...new Set([...candidates, ...libs.photos.map((p) => p.id), ...picked])]
    : [...new Set([...candidates, ...picked])];
  function togglePhoto(id: number) {
    patch((cur) => {
      const was = joinPhotos(cur);
      const now = was.includes(id)
        ? was.filter((x) => x !== id)
        : was.length < 5
          ? [...was, id]
          : was;
      const { hero, small } = splitPhotos(now);
      return { hero_photo_ids: hero, small_photo_ids: small };
    });
  }
  const n = picked.length;

  // 过夜：哪天住哪个城市（最后一天一般不住）。
  const nights = o.days
    .map((d, i) => ({ day: i + 1, city: d.overnight_city_id }))
    .filter((x) => x.city != null) as { day: number; city: number }[];
  function toggleHotel(h: PtHotel) {
    const has = o.hotels.find((x) => x.library_id === h.id);
    setNote(null);
    if (has) {
      patch((cur) => ({
        hotels: cur.hotels.filter((x) => x.library_id !== h.id),
      }));
      return;
    }
    if (o.hotels.length >= 2) {
      setNote("Pick at most 2 hotels for one option.");
      return;
    }
    patch((cur) => ({
      hotels:
        cur.hotels.some((x) => x.library_id === h.id) || cur.hotels.length >= 2
          ? cur.hotels
          : [
              ...cur.hotels,
              {
                key: newKey(
                  "h",
                  cur.hotels.map((x) => x.key),
                ),
                library_id: h.id,
                name: h.name,
                heading: h.heading,
                description: h.description,
                breakfast_included: h.breakfast_included,
                photo_ids: photoIdsOf(h.photos),
              },
            ],
    }));
  }
  const hotelChip = (h: PtHotel, withCity: boolean) => {
    const on = o.hotels.some((x) => x.library_id === h.id);
    return (
      <button
        key={h.id}
        type="button"
        className={chip(on)}
        onClick={() => toggleHotel(h)}
        data-pt-hotel={h.id}
        aria-pressed={on}
      >
        {on ? "✓ " : ""}
        {h.name}
        {withCity ? (
          <span className="text-white/50">
            {" "}
            · {cityName(libs.cities, h.city_id)}
          </span>
        ) : null}
      </button>
    );
  };
  const orphanHotels = o.hotels.filter(
    (x) => !libs.hotels.some((h) => h.id === x.library_id),
  );

  const inclusionChoices = [
    ...meta.option_inclusions,
    ...o.inclusions.filter((x) => !meta.option_inclusions.includes(x)),
  ];
  function toggleIncl(t: string) {
    patch((cur) => {
      const next = cur.inclusions.includes(t)
        ? cur.inclusions.filter((x) => x !== t)
        : [...cur.inclusions, t];
      const order = [
        ...meta.option_inclusions,
        ...next.filter((x) => !meta.option_inclusions.includes(x)),
      ];
      return { inclusions: order.filter((x) => next.includes(x)) };
    });
  }

  return (
    <div
      className="mb-3 rounded-[12px] border border-white/10 bg-white/[.02] px-3.5 py-3"
      data-pt-option={o.key}
    >
      {head}

      <div className={SUB}>Days</div>
      {o.days.map((d, i) => {
        const src = libDay(d.library_id);
        const edited = src && (src.title !== d.title || src.body !== d.body);
        return (
          <div
            key={i}
            className="my-2.5 border-l-2 border-[rgba(181,135,92,.7)] py-1 pl-3"
            data-pt-day={i}
          >
            <div className="flex items-center gap-2 text-[11px] text-[#e0b88a]">
              {d.library_id
                ? `From: Itinerary day · ${src?.title ?? "(no longer in the library)"}${edited ? " (edited)" : ""}`
                : "Blank day"}
              <button
                type="button"
                className="ml-auto text-white/55 hover:text-white"
                onClick={() =>
                  patch({ days: o.days.filter((_, j) => j !== i) })
                }
              >
                Remove day
              </button>
            </div>
            <input
              className={cn(FIELD, "my-1 font-semibold!")}
              value={d.title}
              maxLength={200}
              placeholder="DAY 01 | Title"
              aria-label={`Day ${i + 1} title`}
              onChange={(e) =>
                patch({
                  days: o.days.map((x, j) =>
                    j === i ? { ...x, title: e.target.value } : x,
                  ),
                })
              }
            />
            <textarea
              rows={2}
              className={FIELD}
              value={d.body}
              aria-label={`Day ${i + 1} text`}
              onChange={(e) =>
                patch({
                  days: o.days.map((x, j) =>
                    j === i ? { ...x, body: e.target.value } : x,
                  ),
                })
              }
            />
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12px] text-white/55">
              Overnight in
              <SelectMenu
                tone="dark"
                aria-label={`Day ${i + 1} overnight in`}
                value={
                  d.overnight_city_id == null ? "" : String(d.overnight_city_id)
                }
                options={[
                  { value: "", label: "— (no hotel)" },
                  ...libs.cities.map((c) => ({
                    value: String(c.id),
                    label: cityName(libs.cities, c.id),
                  })),
                ]}
                onChange={(v) =>
                  patch({
                    days: o.days.map((x, j) =>
                      j === i
                        ? { ...x, overnight_city_id: v ? Number(v) : null }
                        : x,
                    ),
                  })
                }
                className={cn(FIELD, "w-auto! px-1.5! py-[3px]!")}
                data-pt-overnight={i}
              />
              <span>· comes with the itinerary day, can change</span>
            </div>
          </div>
        );
      })}
      <div className="flex flex-wrap items-center gap-2">
        <SelectMenu
          tone="dark"
          aria-label="Pick an itinerary day"
          value={pickDay}
          searchThreshold={8}
          options={[
            { value: "", label: "Pick an itinerary day…" },
            ...libs.days.map((d) => ({ value: String(d.id), label: d.title })),
          ]}
          onChange={setPickDay}
          className={cn(FIELD, "w-auto!")}
          data-pt-pick-day
        />
        <button
          type="button"
          className={ADD_SMALL_BUTTON}
          disabled={!pickDay || o.days.length >= 30}
          data-pt-add-day
          onClick={() => {
            const d = libDay(Number(pickDay));
            if (!d) return;
            patch({
              days: [
                ...o.days,
                {
                  library_id: d.id,
                  title: d.title,
                  body: d.body,
                  overnight_city_id: d.overnight_city_id,
                },
              ],
            });
            setPickDay("");
          }}
        >
          + Add day
        </button>
        <button
          type="button"
          className={ADD_SMALL_BUTTON}
          disabled={o.days.length >= 30}
          data-pt-add-blank-day
          onClick={() =>
            patch({
              days: [
                ...o.days,
                {
                  library_id: null,
                  title: "",
                  body: "",
                  overnight_city_id: null,
                },
              ],
            })
          }
        >
          + Add blank day
        </button>
      </div>

      <div className={SUB}>
        Photos{" "}
        <span className="font-normal text-white/55">
          · pick 4 or 5 in order: 4 = 1 large + 3 small, 5 = 2 large + 3 small ·
          from this option&apos;s attractions
        </span>
      </div>
      {shown.length ? (
        <div
          className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-2"
          data-pt-photos
        >
          {shown.map((id) => {
            const k = picked.indexOf(id);
            return (
              <button
                key={id}
                type="button"
                onClick={() => togglePhoto(id)}
                data-pt-photo={id}
                aria-pressed={k >= 0}
                className={cn(
                  "relative flex aspect-[4/3] items-end overflow-hidden rounded-[8px] border-2 bg-[#334155] p-1.5 text-left text-[11px] text-white [text-shadow:0_1px_2px_#000]",
                  k >= 0 ? "border-[#3b82f6]" : "border-transparent",
                )}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photoUrl(id)}
                  alt=""
                  loading="lazy"
                  className="absolute inset-0 h-full w-full object-cover"
                />
                {k >= 0 ? (
                  <span className="absolute top-1 right-1 grid h-5 w-5 place-items-center rounded-full bg-[#3b82f6] text-[11px] font-bold">
                    {k + 1}
                  </span>
                ) : null}
                <span className="relative">{photoName.get(id) ?? ""}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <p className="text-[12px] text-white/55">
          No photos yet: add days whose attractions have photos, or tick Show
          all photos.
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-4 text-[12px] text-white/62">
        <div
          className="grid h-[70px] w-[120px] grid-cols-[2fr_1fr] grid-rows-3 gap-0.5"
          aria-hidden
        >
          {n >= 5 ? (
            <>
              <div className="row-span-2 rounded-[2px] bg-[#334155]" />
              <div className="row-span-2 rounded-[2px] bg-[#334155]" />
            </>
          ) : (
            <>
              <div className="row-span-3 rounded-[2px] bg-[#334155]" />
              <div className="rounded-[2px] bg-[#334155]" />
              <div className="rounded-[2px] bg-[#334155]" />
              <div className="rounded-[2px] bg-[#334155]" />
            </>
          )}
        </div>
        <span data-pt-photo-count>
          {n} picked →{" "}
          {n === 5
            ? "2 large + 3 small"
            : n === 4
              ? "1 large + 3 small"
              : "pick 4 or 5"}
        </span>
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={allPhotos}
            onChange={(e) => setAllPhotos(e.target.checked)}
            data-pt-all-photos
          />
          Show all photos
        </label>
      </div>

      <div className={SUB}>
        Description blocks{" "}
        <span className="font-normal text-white/55">
          · optional, e.g. El Tovar on Option 02
        </span>
      </div>
      {o.blocks.map((b, i) => (
        <div
          key={i}
          className="my-2 border-l-2 border-white/15 pl-3"
          data-pt-block={i}
        >
          <div className="flex gap-2">
            <input
              className={cn(FIELD, "font-semibold!")}
              value={b.heading}
              maxLength={200}
              aria-label="Block heading"
              onChange={(e) =>
                patch({
                  blocks: o.blocks.map((x, j) =>
                    j === i ? { ...x, heading: e.target.value } : x,
                  ),
                })
              }
            />
            <button
              type="button"
              className={SMALL_BUTTON}
              onClick={() =>
                patch({ blocks: o.blocks.filter((_, j) => j !== i) })
              }
            >
              Remove
            </button>
          </div>
          <textarea
            rows={2}
            className={cn(FIELD, "mt-1")}
            value={b.body}
            aria-label="Block text"
            onChange={(e) =>
              patch({
                blocks: o.blocks.map((x, j) =>
                  j === i ? { ...x, body: e.target.value } : x,
                ),
              })
            }
          />
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <SelectMenu
          tone="dark"
          aria-label="Pick an attraction"
          value={pickBlock}
          searchThreshold={8}
          options={[
            { value: "", label: "Pick an attraction…" },
            ...libs.attractions.map((a) => ({
              value: String(a.id),
              label: a.name,
            })),
          ]}
          onChange={setPickBlock}
          className={cn(FIELD, "w-auto!")}
          data-pt-pick-block
        />
        <button
          type="button"
          className={ADD_SMALL_BUTTON}
          disabled={!pickBlock || o.blocks.length >= 10}
          data-pt-add-block
          onClick={() => {
            const a = libs.attractions.find((x) => x.id === Number(pickBlock));
            if (!a) return;
            patch({
              blocks: [
                ...o.blocks,
                {
                  library_id: a.id,
                  heading: a.heading || a.name,
                  body: a.description,
                  after_day: null,
                },
              ],
            });
            setPickBlock("");
          }}
        >
          + Add description
        </button>
      </div>

      <div className={SUB}>
        Hotels{" "}
        <span className="font-normal text-white/55">
          · 1 or 2 · photos and text come from the library
        </span>
      </div>
      <div data-pt-hotels>
        {allHotels || !nights.length ? (
          <>
            <div className="mb-1.5 text-[12px] text-white/55">
              {nights.length
                ? "Showing all hotels"
                : "No day has an overnight city yet — showing all hotels"}{" "}
              ·{" "}
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={allHotels}
                  disabled={!nights.length}
                  onChange={(e) => setAllHotels(e.target.checked)}
                  data-pt-all-hotels
                />
                Show all hotels
              </label>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {libs.hotels.map((h) => hotelChip(h, true))}
            </div>
          </>
        ) : (
          nights.map((nt, i) => (
            <div key={nt.day} className="mb-2">
              <div className="mb-1.5 text-[12px] text-white/55">
                Night {i + 1} · {cityName(libs.cities, nt.city)} (where Day{" "}
                {String(nt.day).padStart(2, "0")} ends) — showing hotels in{" "}
                {cityName(libs.cities, nt.city)}
                {i === 0 ? (
                  <>
                    {" "}
                    ·{" "}
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={allHotels}
                        onChange={(e) => setAllHotels(e.target.checked)}
                        data-pt-all-hotels
                      />
                      Show all hotels
                    </label>
                  </>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {libs.hotels
                  .filter((h) => h.city_id === nt.city)
                  .map((h) => hotelChip(h, false))}
                {libs.hotels.some((h) => h.city_id === nt.city) ? null : (
                  <span className="text-[12px] text-white/50">
                    No hotel in this city yet.
                  </span>
                )}
              </div>
            </div>
          ))
        )}
        {orphanHotels.length ? (
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {orphanHotels.map((h) => (
              <button
                key={h.key}
                type="button"
                className={chip(true)}
                onClick={() =>
                  patch({ hotels: o.hotels.filter((x) => x !== h) })
                }
              >
                ✓ {h.name}{" "}
                <span className="text-white/50">
                  · no longer in the library
                </span>
              </button>
            ))}
          </div>
        ) : null}
        {note ? (
          <p className="mt-1 text-[12.5px] font-semibold text-[#f87171]">
            {note}
          </p>
        ) : null}
        <p className="mt-1.5 text-[12px] text-white/55">
          No hotel in that city yet? Add it in{" "}
          <Link href={`${PT_LIBRARY}?tab=hotels`} className={LINK}>
            Library › Hotels
          </Link>{" "}
          and pick its City.
        </p>
      </div>

      <label className={cn(LABEL, "mt-3")}>
        Budget option
        <textarea
          rows={2}
          className={FIELD}
          value={o.budget_option}
          maxLength={2000}
          data-pt-budget
          onChange={(e) => patch({ budget_option: e.target.value })}
        />
      </label>

      <div className={SUB}>Package inclusions</div>
      <div data-pt-inclusions>
        {inclusionChoices.map((t) => (
          <label
            key={t}
            className="my-[3px] flex items-center gap-[7px] text-[13px]"
          >
            <input
              type="checkbox"
              checked={o.inclusions.includes(t)}
              onChange={() => toggleIncl(t)}
            />
            {t}
          </label>
        ))}
      </div>
      <div className="mt-1.5 flex gap-2">
        <input
          className={FIELD}
          value={newIncl}
          maxLength={300}
          placeholder="Another inclusion…"
          data-pt-new-incl
          onChange={(e) => setNewIncl(e.target.value)}
        />
        <button
          type="button"
          className={ADD_SMALL_BUTTON}
          disabled={!newIncl.trim()}
          data-pt-add-incl
          onClick={() => {
            const t = newIncl.trim();
            if (!o.inclusions.includes(t))
              patch({ inclusions: [...o.inclusions, t] });
            setNewIncl("");
          }}
        >
          + Add
        </button>
      </div>
    </div>
  );
}

/** Generate 之后（preview ③）：只读、下载 PDF、Revise。 */
function Issued({
  quote,
  meta,
  justGenerated: just,
  onUnauthorized,
}: {
  quote: PtQuote;
  meta: PtMeta;
  justGenerated: boolean;
  onUnauthorized: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const validDays =
    quote.texts?.valid_days ?? meta.default_texts.valid_days ?? 14;
  const rows = priceRows(quote.options);

  async function revise() {
    setBusy(true);
    setErr(null);
    try {
      const q = await revisePtQuote(quote.id);
      router.push(ptQuoteHref(q.id));
    } catch (error) {
      if (isStatus(error, 401)) onUnauthorized();
      else setErr(describeError(error));
      setBusy(false);
    }
  }

  const ro =
    "rounded-[8px] border border-dashed border-white/15 bg-white/[.02] px-2.5 py-2 text-white/85";
  return (
    <>
      <Crumb>
        <Link href={PT_HOME} className="hover:text-white">
          Quotation › Private Tour
        </Link>{" "}
        ›{" "}
        <b className="text-white">
          {quote.quote_no} · {quote.client?.name || "—"}
        </b>{" "}
        &nbsp;·&nbsp;{" "}
        <Link
          href={`/workspace/${quote.item_id}`}
          className={LINK}
          data-pt-task
        >
          My Workspace task {quote.item_no}
        </Link>
      </Crumb>
      <div
        className="rounded-[12px] border border-[rgba(74,222,128,.35)] bg-[rgba(74,222,128,.08)] px-4 py-3"
        data-pt-banner
      >
        {just ? (
          <span className="font-semibold text-[#4ade80]">
            {quote.quote_no} is ready. Download the PDF and email it to the
            client.{" "}
          </span>
        ) : null}
        <span className="text-white/55">
          Generated {shortStamp(quote.generated_at)}
          {quote.generated_by_name ? ` by ${quote.generated_by_name}` : ""} ·
          read-only
        </span>
      </div>
      <Card
        title={quote.quote_no ?? ""}
        note={`Quote sent · valid ${validDays} days`}
        aside={
          <>
            <a
              href={ptQuotePdfUrl(quote.id)}
              className={BLUE_BUTTON}
              data-pt-download
            >
              ⬇ Download PDF
            </a>
            <button
              type="button"
              className={PLAIN_BUTTON}
              disabled={busy}
              onClick={revise}
              data-pt-revise
            >
              {busy ? "Revising…" : "Revise"}
            </button>
          </>
        }
      >
        {err ? (
          <p className="mb-2 font-semibold text-[#f87171]">{err}</p>
        ) : null}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
          <div>
            <div className={SUB}>Client</div>
            <div className={ro}>
              {[quote.client?.name, quote.client?.phone, quote.client?.email]
                .filter(Boolean)
                .join(" · ") || "—"}
            </div>
          </div>
          <div>
            <div className={SUB}>Trip</div>
            <div className={ro}>
              {[
                tripDates(quote.trip?.start_date, quote.trip?.end_date),
                quote.trip?.guests ? `${quote.trip.guests} guests` : "",
                quote.trip?.room_basis,
              ]
                .filter(Boolean)
                .join(" · ")}
            </div>
          </div>
        </div>
        <div className={SUB}>Options</div>
        <div className={ro} data-pt-ro-options>
          {quote.options.map((o) => `${o.code} ${o.title}`).join(" · ") || "—"}
        </div>
        <div className={SUB}>Prices (USD per guest)</div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse" data-pt-ro-prices>
            <thead>
              <tr>
                <th className="px-2 py-1.5 text-left text-[11.5px] font-semibold text-white/62">
                  Option &amp; hotel
                </th>
                {quote.vehicles.map((v) => (
                  <th
                    key={v.key}
                    className="px-2 py-1.5 text-right text-[11.5px] font-semibold text-white/62"
                  >
                    {vehicleLabel(v)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.option.key}|${r.hotel?.key ?? "-"}`}>
                  <td className="border-t border-white/[.07] px-2 py-[5px]">
                    {r.label}
                  </td>
                  {quote.vehicles.map((v) => {
                    const c = quote.prices[cellKey(r.option, r.hotel, v)];
                    return (
                      <td
                        key={v.key}
                        className="border-t border-white/[.07] px-2 py-[5px] text-right font-bold text-[#e0b88a]"
                      >
                        {c == null ? "—" : money(c)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2.5 text-[12px] text-white/55">
          Everything above is frozen as it was when the quote was generated.
          Changing the library later does not change this quote. Revise makes a
          new draft from it.
        </p>
      </Card>
      <HowToUse dark title="How to use" items={HOW_TO_EDIT} />
    </>
  );
}
