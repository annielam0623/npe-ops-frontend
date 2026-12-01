"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { describeError, isStatus } from "@/lib/api-errors";
import {
  type DriverGuidePages,
  fetchDriverGuidePages,
  type HiddenByPage,
  type PhonePage,
  type PhonePageItem,
  saveDriverGuidePages,
} from "@/lib/driver-guide-pages-api";
import { cn } from "@/lib/utils";
import { SelectMenu } from "@/components/ui/select-menu";

import { CardFooter, CardShell, type SaveState } from "./studio-cards";

/**
 * Content Studio › Driver & Guide › Phone Pages（Annie 2026-11-26 Q1 B / Q2 B / Q3 A / Q4 A，12-01 动手；
 * preview v3 https://claude.ai/artifact/VNRUkpatMq8Nfx1G5Q69mV ）。
 * 选团、选手机页，勾掉不想在手机上出现的字，按 Save 才存（全站先选后存）；改过的团都暂存着，Save 一次把改过的团都存了。
 * 能关哪几样由后端给（pages[].items）；一直在的（人数、relay ✓/✗、没读的客人短信）只是灰字列出来，不能关（Q3 A）。
 * 「Driver with a guide on board」只看数字（G209 driver_tour_view），没有可设的，只出一句说明。
 */

/** 第三个按钮：车上另有导游的司机（不是后端的页，没有设置）。 */
const DRIVER_ONLY = "driver_only";

/** 每种页一直在、不能关的（照 preview v3 / Annie Q3 A）；只在后端 items 没带 locked 项时用。 */
const ALWAYS: Record<string, string[]> = {
  guide: ["Pax", "Relay ✓ On board / ✗ No show"],
  driver_guide: ["Pax", "Unread guest text"],
};

/** 按钮上的字（preview v3）；后端多给的页用它的 label。 */
const PAGE_BUTTON: Record<string, string> = {
  guide: "Guide page",
  driver_guide: "Driver & Guide",
};

/**
 * 一种页要画的行：后端在 items 里给了 locked 项（58 12-01：按手机卡顺序、一直显示的带 locked: true）⇒ 完全照后端顺序；
 * 没给 ⇒ 可关的项照后端顺序，一直在的（ALWAYS）灰行接在后面。
 */
function rows(page: PhonePage): PhonePageItem[] {
  if (page.items.some((i) => i.locked)) return page.items;
  return [
    ...page.items,
    ...(ALWAYS[page.key] ?? []).map((label) => ({
      key: `always-${label}`,
      label,
      locked: true,
    })),
  ];
}

export const PHONE_PAGES_UNSAVED =
  "You have Phone Pages changes you haven't saved. Leave without saving them?";

type LoadState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; data: DriverGuidePages };

const norm = (h: HiddenByPage | undefined, pages: string[]): HiddenByPage =>
  Object.fromEntries(pages.map((p) => [p, [...(h?.[p] ?? [])].sort()]));
const same = (a: HiddenByPage, b: HiddenByPage) =>
  JSON.stringify(a) === JSON.stringify(b);

const SAVED_TIME = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/Los_Angeles",
});

export interface PhonePages {
  state: LoadState;
  tourId: number | null;
  setTourId: (id: number) => void;
  page: string;
  setPage: (p: string) => void;
  /** 当前团当前页关掉的（草稿）。 */
  hidden: (tourId: number, page: string) => string[];
  toggle: (item: string, show: boolean) => void;
  dirtyTours: number[];
  saveState: SaveState;
  savedAt: string | null;
  error: string | null;
  save: () => Promise<void>;
  cancel: () => void;
  reload: () => void;
}

export function usePhonePages(
  enabled: boolean,
  onUnauthorized: () => void,
): PhonePages {
  const [state, setState] = useState<LoadState>({ kind: "idle" });
  const [reloadKey, setReloadKey] = useState(0);
  const [saved, setSaved] = useState<Record<number, HiddenByPage>>({});
  const [draft, setDraft] = useState<Record<number, HiddenByPage>>({});
  const [tourId, setTourId] = useState<number | null>(null);
  const [page, setPage] = useState("guide");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const unauthRef = useRef(onUnauthorized);
  unauthRef.current = onUnauthorized;

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setState({ kind: "loading" });
    (async () => {
      try {
        const data = await fetchDriverGuidePages(controller.signal);
        if (controller.signal.aborted) return;
        const keys = data.pages.map((p) => p.key);
        const s = Object.fromEntries(
          data.tours.map((t) => [t.id, norm(t.hidden, keys)]),
        );
        setSaved(s);
        setDraft(s);
        setTourId((id) =>
          id != null && data.tours.some((t) => t.id === id)
            ? id
            : (data.tours[0]?.id ?? null),
        );
        setPage((p) =>
          p === DRIVER_ONLY || keys.includes(p) ? p : (keys[0] ?? DRIVER_ONLY),
        );
        setState({ kind: "ready", data });
      } catch (e) {
        if (controller.signal.aborted) return;
        if (isStatus(e, 401)) unauthRef.current();
        else setState({ kind: "error", message: describeError(e) });
      }
    })();
    return () => controller.abort();
  }, [enabled, reloadKey]);

  const dirtyTours = useMemo(
    () =>
      Object.keys(draft)
        .map(Number)
        .filter((id) => saved[id] && !same(draft[id], saved[id])),
    [draft, saved],
  );

  const hidden = useCallback(
    (id: number, p: string) => draft[id]?.[p] ?? [],
    [draft],
  );

  const toggle = (item: string, show: boolean) => {
    if (tourId == null || page === DRIVER_ONLY) return;
    setError(null);
    setDraft((d) => {
      const cur = d[tourId]?.[page] ?? [];
      const next = show
        ? cur.filter((k) => k !== item)
        : [...new Set([...cur, item])].sort();
      return { ...d, [tourId]: { ...d[tourId], [page]: next } };
    });
  };

  const save = async () => {
    if (!dirtyTours.length || state.kind !== "ready") return;
    setError(null);
    setSaveState("saving");
    const keys = state.data.pages.map((p) => p.key);
    const failed: string[] = [];
    // 一个团一个 PUT，依次存；一个失败继续存其余的，红字写明哪个团没存上（同 Content Studio 其他保存）。
    for (const id of dirtyTours) {
      try {
        const after = await saveDriverGuidePages(id, draft[id]);
        const n = norm(after, keys);
        setSaved((s) => ({ ...s, [id]: n }));
        setDraft((d) => ({ ...d, [id]: n }));
      } catch (e) {
        if (isStatus(e, 401)) {
          unauthRef.current();
          return;
        }
        const name = state.data.tours.find((t) => t.id === id)?.name ?? id;
        failed.push(`${name}: ${describeError(e)}`);
      }
    }
    if (failed.length) {
      setSaveState("error");
      setError(`Not saved — ${failed.join(" · ")}`);
    } else {
      setSaveState("saved");
      setSavedAt(SAVED_TIME.format(new Date()));
    }
  };

  return {
    state,
    tourId,
    setTourId,
    page,
    setPage,
    hidden,
    toggle,
    dirtyTours,
    saveState,
    savedAt,
    error,
    save,
    cancel: () => {
      setDraft(saved);
      setError(null);
    },
    reload: () => setReloadKey((k) => k + 1),
  };
}

const NOTE = "text-[11px] leading-[1.6] text-[#5b6472] night:text-white/55";

/** 左边：选团、选页、勾。 */
export function PhonePagesPanel({ pp }: { pp: PhonePages }) {
  if (pp.state.kind === "loading" || pp.state.kind === "idle")
    return (
      <div className="py-5 text-[13px] text-[#888] night:text-white/55">
        Loading…
      </div>
    );
  if (pp.state.kind === "error")
    return (
      <div data-phone-pages-error className="py-3 text-[12px]">
        <p className="text-[#fca5a5]">
          Could not load the phone page settings: {pp.state.message}
        </p>
        <button
          type="button"
          onClick={pp.reload}
          className="mt-2 cursor-pointer rounded-[6px] border border-white/20 px-3 py-1 text-[12px] text-white/80 hover:text-white"
        >
          Retry
        </button>
      </div>
    );
  const { data } = pp.state;
  const pageDef = data.pages.find((p) => p.key === pp.page);
  const off = pp.tourId != null ? pp.hidden(pp.tourId, pp.page) : [];
  const nDirty = pp.dirtyTours.length;
  const buttons = [
    ...data.pages.map((p) => ({
      key: p.key,
      label: PAGE_BUTTON[p.key] ?? p.label,
    })),
    { key: DRIVER_ONLY, label: "Driver with a guide on board" },
  ];

  return (
    <div data-phone-pages>
      <CardShell label="Phone Pages" ariaLabel="Phone Pages">
        <div className="flex flex-col gap-2.5">
          <p className={NOTE}>
            Choose a tour and a page, untick what you don&apos;t want on it,
            then press Save. It applies to that tour every day. Buttons always
            stay. Relay pickups always show everything.
          </p>
          {data.tours.length ? (
            <div className="flex min-w-0 items-center gap-2 text-[12px]">
              <span
                id="phone-pages-tour-label"
                className="text-[#5b6472] night:text-white/55"
              >
                Tour
              </span>
              <SelectMenu
                aria-labelledby="phone-pages-tour-label"
                data-phone-pages-tour
                value={pp.tourId != null ? String(pp.tourId) : ""}
                onChange={(v) => pp.setTourId(Number(v))}
                searchThreshold={12}
                options={data.tours.map((t) => ({
                  value: String(t.id),
                  label:
                    t.name +
                    (pp.dirtyTours.includes(t.id) ? " • not saved" : ""),
                }))}
                className="max-w-full min-w-0 rounded-[6px] border border-[#cbd5e1] bg-paper px-2 py-1 text-[13px] text-[#1a1a1a] night:border-white/15 night:bg-white/[.04] night:text-white/90"
              />
            </div>
          ) : (
            <p className={NOTE} data-phone-pages-no-tours>
              No bus tours to set up yet.
            </p>
          )}
          <div className="flex flex-wrap gap-1" role="group" aria-label="Page">
            {buttons.map((b) => (
              <button
                key={b.key}
                type="button"
                data-phone-page={b.key}
                aria-pressed={pp.page === b.key}
                onClick={() => pp.setPage(b.key)}
                className={cn(
                  "cursor-pointer rounded-[5px] border px-2.5 py-1 text-[12px]",
                  pp.page === b.key
                    ? "border-[#1e293b] bg-[#1e293b] text-white night:border-white/70 night:bg-white/80 night:text-[#0b1724]"
                    : "border-[#cbd5e1] bg-paper text-[#1a1a1a] night:border-white/15 night:bg-white/[.04] night:text-white/80",
                )}
              >
                {b.label}
              </button>
            ))}
          </div>

          {pp.page === DRIVER_ONLY ? (
            <div
              data-phone-pages-fixed
              className="rounded-[6px] border border-[#e2e8f0] bg-[#f8fafc] px-2.5 py-2 text-[12px] text-[#5b6472] night:border-white/10 night:bg-white/[.03] night:text-white/60"
            >
              Drivers with a separate guide on board see numbers only (no guest
              list). Nothing to set here.
            </div>
          ) : pageDef && pp.tourId != null ? (
            <div data-phone-pages-items>
              {rows(pageDef).map((it) => {
                const id = `pp-${pp.page}-${it.key}`;
                return it.locked ? (
                  <label
                    key={it.key}
                    data-phone-item={it.key}
                    data-phone-item-fixed
                    className="flex items-center gap-2 border-b border-dashed border-[#e2e8f0] py-1.5 text-[13px] night:border-white/10"
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4"
                      checked
                      disabled
                    />
                    {it.label}
                    <span className="ml-auto text-[11px] text-[#5b6472] night:text-white/45">
                      always shown
                    </span>
                  </label>
                ) : (
                  <label
                    key={it.key}
                    htmlFor={id}
                    data-phone-item={it.key}
                    className="flex cursor-pointer items-center gap-2 border-b border-dashed border-[#e2e8f0] py-1.5 text-[13px] night:border-white/10"
                  >
                    <input
                      id={id}
                      type="checkbox"
                      className="h-4 w-4"
                      checked={!off.includes(it.key)}
                      onChange={(e) => pp.toggle(it.key, e.target.checked)}
                    />
                    {it.label}
                  </label>
                );
              })}
              <p className={cn(NOTE, "mt-2")}>
                Ticked = shown on the phone. Call / WhatsApp / Text, Boarded /
                No show and ✎ Change always stay. With Name off, guests are
                listed by order number; with Lunch off, tap ✎ Change to see that
                guest&apos;s lunch.
              </p>
            </div>
          ) : null}

          <CardFooter
            dirty={nDirty > 0}
            state={pp.saveState}
            savedAt={pp.savedAt}
            meta={
              nDirty ? (
                <span
                  data-phone-pages-dirty
                  className="font-semibold text-[#b45309] night:text-amber-300"
                >
                  Not saved yet
                  {nDirty > 1 ? ` (${nDirty} tours changed)` : ""}
                </span>
              ) : null
            }
            extraError={pp.error}
            onCancel={pp.cancel}
            onSave={() => void pp.save()}
          />
        </div>
      </CardShell>
    </div>
  );
}

// ── 右边：手机样稿（示例客人；跟着草稿变，没存的也看得到）──

const SAMPLE_GUESTS = [
  {
    name: "Maria Lopez",
    pax: 3,
    order: "R-48213 · GCW",
    lunch: "2 B 1 V",
    ticket: "Adult x3",
    relay: "✓ On board",
  },
  {
    name: "Ken Tanaka",
    pax: 2,
    order: "R-48227",
    lunch: "1 T 1 V",
    ticket: "Adult x2",
    relay: "",
  },
];

const CHIP =
  "rounded-[4px] border border-[#475569] px-1.5 py-0.5 text-[10px] text-[#cbd5e1]";

export function PhonePagesPreview({ pp }: { pp: PhonePages }) {
  const title =
    pp.page === "guide"
      ? "Guide page"
      : pp.page === "driver_guide"
        ? "Driver & Guide (driver link)"
        : "Driver with a guide on board";
  const off = new Set(
    pp.tourId != null && pp.page !== DRIVER_ONLY
      ? pp.hidden(pp.tourId, pp.page)
      : [],
  );
  const dg = pp.page === "driver_guide";
  return (
    <div className="px-6 py-5" data-phone-pages-preview>
      <h2 className="mb-3 text-[13px] font-semibold text-white">Preview</h2>
      <div className="mx-auto flex max-w-[340px] flex-col gap-2 rounded-[22px] border border-white/[.12] bg-[#0b1622] px-2.5 py-3">
        <div className="text-center text-[11px] text-[#94a3b8]">
          {title} · sample
        </div>
        {pp.page === DRIVER_ONLY ? (
          <div className="grid grid-cols-2 gap-1.5" data-phone-sample-numbers>
            {[
              [38, "pax on bus"],
              [12, "board at TI"],
              [26, "relay to TI"],
              [1, "no show"],
            ].map(([n, l]) => (
              <div
                key={l}
                className="rounded-[8px] bg-[#13263b] p-2 text-[11px] text-[#94a3b8]"
              >
                <b className="block text-[20px] text-[#e5edf6]">{n}</b>
                {l}
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5 rounded-[10px] bg-[#13263b] p-2">
            <div className="flex justify-between text-[12px] text-[#e5edf6]">
              <span>
                <b className="text-[#fde68a]">7:05</b> Excalibur
              </span>
              <span>5 pax</span>
            </div>
            {SAMPLE_GUESTS.map((g) => (
              <div
                key={g.order}
                data-phone-sample-guest
                className="flex flex-col gap-1 rounded-[8px] bg-[#0f1f33] p-[7px]"
              >
                <div className="flex justify-between text-[13px] font-semibold text-[#e5edf6]">
                  <span data-sample-name>
                    {off.has("name")
                      ? off.has("order")
                        ? "Guest"
                        : g.order.split(" ")[0]
                      : g.name}
                  </span>
                  <span>{g.pax} pax</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#94a3b8]">
                  {pp.page === "guide" && g.relay ? (
                    <span className="text-[#86efac]">{g.relay}</span>
                  ) : null}
                  {off.has("lunch") ? null : (
                    <span
                      data-sample-lunch
                      className="rounded-[9px] bg-[#334155] px-1.5 text-[#e2e8f0]"
                    >
                      {g.lunch}
                    </span>
                  )}
                  <span className="rounded-[4px] border border-[#475569] px-1 text-[10px] text-[#cbd5e1]">
                    ✎ Change
                  </span>
                  {off.has("order") ? null : (
                    <span data-sample-order>{g.order}</span>
                  )}
                  {dg && !off.has("ticket") ? (
                    <span data-sample-ticket>{g.ticket}</span>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-1">
                  <span className={CHIP}>Call</span>
                  <span className={CHIP}>WhatsApp</span>
                  {dg ? <span className={CHIP}>Text</span> : null}
                  <span className={CHIP}>Boarded</span>
                  <span className={CHIP}>No show</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
