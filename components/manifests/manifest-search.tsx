"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { describeError, isStatus } from "@/lib/api-errors";
import { nameMatches } from "@/lib/guest-name";
import {
  fetchManifestSearchIndex,
  type ManifestSearchEntry,
} from "@/lib/manifests-api";
import { cn } from "@/lib/utils";

/** 下拉里最多列几条（再多就让 staff 多打几个字）。 */
const MAX_RESULTS = 20;

const DAY_FORMAT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

/** "2026-10-14" → "Oct 14"（按 UTC 解析，不会偏一天）；读不出时写 this day。 */
export function dayLabel(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  return m
    ? DAY_FORMAT.format(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])))
    : "this day";
}

/**
 * 能搜的字段（Annie 2026-12-15「订单号，名字，电话，Agent Reference，Agent Name，cfm#」+ 原来就有的邮箱）。
 * 顺序 = 一行好几项都对上时报哪一项。Cfm # 两个号各自比（staff 填的、Rezdy 自带的），哪个对上都算。
 */
export const SEARCH_KEYS = [
  "order_number",
  "guest_name",
  "phone",
  "email",
  "agent_name",
  "reseller_reference",
  "staff_cfm",
  "rezdy_cfm",
] as const;
export type SearchKey = (typeof SEARCH_KEYS)[number];

/** 下拉里「对上了哪一项」的英文名（同 Main manifest 的列名）。 */
export const SEARCH_KEY_LABEL: Record<SearchKey, string> = {
  order_number: "Order #",
  guest_name: "Guest",
  phone: "Phone",
  email: "Email",
  agent_name: "Agent",
  reseller_reference: "Agent reference",
  staff_cfm: "Cfm #",
  rezdy_cfm: "Cfm # (Rezdy)",
};

/** 整理好的搜索词：小写去空格；`digits` 只在这个词像电话（只有数字和 + ( ) - . 空格）且有 3 位以上数字时才有。 */
export interface SearchNeedle {
  text: string;
  digits: string;
}

/** 少于 2 个字不搜（同以前）。 */
export function searchNeedle(query: string): SearchNeedle | null {
  const text = query.trim().toLowerCase();
  if (text.length < 2) return null;
  const digits = /^[\d\s()+.-]+$/.test(text) ? text.replace(/\D/g, "") : "";
  return { text, digits: digits.length >= 3 ? digits : "" };
}

/**
 * 一个字段对不对得上：不分大小写、包含就算；电话只比数字（打 3 位以上数字、而且整个词像电话才比，
 * 不然搜单号 CHD1001 会把电话里带 1001 的也筛出来）。
 */
export function fieldMatches(
  key: SearchKey,
  value: string,
  needle: SearchNeedle,
): boolean {
  if (!value) return false;
  if (key === "phone")
    return !!needle.digits && value.replace(/\D/g, "").includes(needle.digits);
  // 名字（后端 B0 起「Last / First」）：「john smith」也能对上「Smith / John」。
  if (key === "guest_name") return nameMatches(value, needle.text);
  return value.toLowerCase().includes(needle.text);
}

/** 这一行对上了哪一项（按 SEARCH_KEYS 的顺序，第一个对上的）；都没对上 = null。 */
export function hitOf(
  get: (key: SearchKey) => string,
  needle: SearchNeedle,
): SearchKey | null {
  for (const key of SEARCH_KEYS)
    if (fieldMatches(key, get(key), needle)) return key;
  return null;
}

export interface SearchHit {
  entry: ManifestSearchEntry;
  key: SearchKey;
}

/** 这一天对得上的全部订单行；单号开头对上的排最前。 */
export function matchEntries(
  entries: readonly ManifestSearchEntry[],
  needle: SearchNeedle,
): SearchHit[] {
  const hits: SearchHit[] = [];
  for (const entry of entries) {
    const key = hitOf((k) => entry[k], needle);
    if (key) hits.push({ entry, key });
  }
  const rank = (h: SearchHit) =>
    h.entry.order_number.toLowerCase().startsWith(needle.text) ? 0 : 1;
  return hits.sort((a, b) => rank(a) - rank(b));
}

export type IndexState =
  | { kind: "idle" }
  | { kind: "loading" }
  /** stale = 页面重拉了（例如发完一批），正在后台重拉；重拉期间照旧用这份，不让只靠电话 / 邮箱 / Agent 对上的行闪一下消失。 */
  | { kind: "ready"; entries: ManifestSearchEntry[]; stale?: boolean }
  | { kind: "error"; message: string };

/**
 * 这一天的搜索索引（Tours + Tickets 全部胶囊；Admin fee、隐藏行不在里头）。
 * `wanted` 第一次变 true（打了 2 个字以上）才拉，每颗胶囊一次请求；换日期或页面重拉（`version` 变了）后作废，还在搜就重拉。
 */
export function useManifestSearchIndex(
  date: string,
  version: number,
  wanted: boolean,
  onUnauthorized: () => void,
): IndexState {
  const [index, setIndex] = useState<IndexState>({ kind: "idle" });
  /** 正在拉的索引：只在换日期 / 重拉 / 离开页面时取消（不能跟着 index 状态变化取消，否则刚发出去就被自己取消）。 */
  const requestRef = useRef<AbortController | null>(null);

  // 换日期：旧索引作废。
  useEffect(() => {
    requestRef.current?.abort();
    requestRef.current = null;
    setIndex({ kind: "idle" });
  }, [date]);
  // 页面重拉（version 变了）：有索引就标成 stale、后台重拉，重拉期间照旧用；没有就作废。
  useEffect(() => {
    requestRef.current?.abort();
    requestRef.current = null;
    setIndex((cur) =>
      cur.kind === "ready" ? { ...cur, stale: true } : { kind: "idle" },
    );
  }, [version]);
  useEffect(() => () => requestRef.current?.abort(), []);

  const stale = index.kind === "ready" && !!index.stale;
  useEffect(() => {
    if (!wanted || !date) return;
    if (index.kind !== "idle" && !(stale && !requestRef.current)) return;
    const controller = new AbortController();
    requestRef.current = controller;
    if (index.kind === "idle") setIndex({ kind: "loading" });
    fetchManifestSearchIndex(date, controller.signal)
      .then((entries) => {
        if (controller.signal.aborted) return;
        requestRef.current = null;
        setIndex({ kind: "ready", entries });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        requestRef.current = null;
        if (isStatus(error, 401)) onUnauthorized();
        else setIndex({ kind: "error", message: describeError(error) });
      });
    // version 也在依赖里：重拉（stale）还没回来又来一次重载，上面那个 effect 会取消它、但 index 还是 stale 不变；
    // 跟着 version 重跑，这里看到 requestRef 空了就再起一次，不会一直停在旧索引上。
  }, [wanted, date, version, index.kind, stale, onUnauthorized]);

  return index;
}

/**
 * Manifests 页的搜索框（Annie 2026-12-15「动手」，preview Lb5RxaSZws57qxn56EmHow）：放在选择条里。
 * 搜索词由页面管（页面拿它筛当前表格）；这里只管框和下拉——下拉只列**别的标签 / 胶囊**里对上的单
 * （当前胶囊的已经直接筛在表格里），点一条或 Enter 跳过去。
 */
export function ManifestSearch({
  date,
  query,
  onQuery,
  index,
  elsewhere,
  hereCount,
  onJump,
  inputClassName,
  className,
}: {
  date: string;
  query: string;
  onQuery: (query: string) => void;
  index: IndexState;
  /** 别的标签 / 胶囊里对上的（已排好）。 */
  elsewhere: readonly SearchHit[];
  /** 当前胶囊表格里对上的行数（有的话「没对上」不写在下拉里）。 */
  hereCount: number;
  onJump: (entry: ManifestSearchEntry) => void;
  inputClassName: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const day = dayLabel(date);

  // 点框外面收起。
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!boxRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const results = elsewhere.slice(0, MAX_RESULTS);
  const searching = !!searchNeedle(query);
  // 下拉只在当前胶囊没有对上的时候出（preview 3b：按单号 / Cfm # 搜，单子多半在别的胶囊）。
  // 当前胶囊有对上的 ⇒ 表格已经筛好，别处的列在选择条下面那一行（Also on），不再盖住表格（preview 3a）。
  const showList = open && searching && hereCount === 0;

  function pick(entry: ManifestSearchEntry) {
    setOpen(false);
    onJump(entry);
  }

  return (
    <div ref={boxRef} className={cn("relative", className)}>
      <input
        type="search"
        role="combobox"
        aria-expanded={showList}
        aria-controls="manifest-search-results"
        aria-label="Search this day's orders"
        placeholder="Search order #, name, phone, agent, cfm #…"
        // 框只有 280px，写不下日期和全部字段：鼠标停上去看全部（preview 3e）。
        title={`Search ${day} in Tours and Tickets: order #, guest name, phone, email, agent, agent reference, cfm # (ours or Rezdy)`}
        value={query}
        onChange={(e) => {
          onQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          if (!results.length) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((i) => (i + 1) % results.length);
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => (i - 1 + results.length) % results.length);
          } else if (e.key === "Enter") {
            e.preventDefault();
            pick(results[Math.min(active, results.length - 1)].entry);
          }
        }}
        className={inputClassName}
      />
      {showList ? (
        <div
          id="manifest-search-results"
          role="listbox"
          aria-label="Search results"
          className="absolute top-full left-0 z-30 mt-1 max-h-[360px] w-[380px] max-w-[calc(100vw-24px)] overflow-y-auto rounded-[10px] border border-white/10 bg-[#0b1626] py-1 text-[13px] shadow-[0_8px_24px_rgba(0,0,0,.45)]"
        >
          {index.kind === "loading" || index.kind === "idle" ? (
            <p className="px-3 py-2 text-[#94a3b8] night:text-white/45">
              Searching this day…
            </p>
          ) : index.kind === "error" ? (
            <p role="alert" className="px-3 py-2 text-[#fca5a5]">
              Could not search: {index.message}
            </p>
          ) : results.length === 0 ? (
            <p className="px-3 py-2 text-[#94a3b8] night:text-white/45">
              No order on {day} matches. Check the date or the spelling.
            </p>
          ) : (
            <>
              <p className="px-3 pt-1 pb-0.5 text-[11px] text-[#94a3b8] night:text-white/45">
                Also on {day}
              </p>
              {results.map(({ entry: e, key }, i) => (
                <button
                  key={e.row_key}
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  data-result={e.row_key}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(e)}
                  className={cn(
                    "block w-full px-3 py-1.5 text-left",
                    i === active ? "bg-white/[.08]" : "hover:bg-white/[.06]",
                  )}
                >
                  <span className="font-semibold text-[#f8fafc]">
                    {e.order_number}
                  </span>
                  <span className="text-[#cbd5e1]">
                    {e.guest_name ? ` · ${e.guest_name}` : ""}
                    {e.pax !== null ? ` · ${e.pax} pax` : ""}
                  </span>
                  <span className="block text-[11px] text-[#94a3b8] night:text-white/45">
                    {e.tabLabel} › {e.pillLabel || "—"}
                    {key !== "order_number" && key !== "guest_name" ? (
                      <span data-result-hit={key}>
                        {` · ${SEARCH_KEY_LABEL[key]}: ${e[key]}`}
                      </span>
                    ) : null}
                  </span>
                </button>
              ))}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** 在一段字里把对上的部分标黄（不分大小写）；电话按数字对上时整格标黄（格式化过的号码里数字不连着）。 */
export function markText(
  text: string,
  key: SearchKey,
  needle: SearchNeedle,
): ReactNode {
  if (!fieldMatches(key, text, needle)) return text;
  if (key === "phone")
    return (
      <mark data-search-mark className={MARK_CLASS}>
        {text}
      </mark>
    );
  const at = text.toLowerCase().indexOf(needle.text);
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark data-search-mark className={MARK_CLASS}>
        {text.slice(at, at + needle.text.length)}
      </mark>
      {text.slice(at + needle.text.length)}
    </>
  );
}

/** 标黄的字：亮黄底深字（打印也带颜色）。 */
const MARK_CLASS =
  "rounded-[2px] bg-[#fde047] px-px text-[#111] [-webkit-print-color-adjust:exact] [print-color-adjust:exact]";
