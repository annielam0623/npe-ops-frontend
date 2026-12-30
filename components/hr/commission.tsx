"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { ActionLogPanel } from "@/components/action-log/action-log-panel";
import { HowToUse } from "@/components/ui/how-to-use";
import { PhoneMore } from "@/components/ui/phone";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  commissionCsvUrl,
  deleteCommissionEntry,
  fetchCommissionActionLog,
  fetchCommissionEntries,
  fetchCommissionOptions,
  fetchSupplierCheck,
  lookupCommissionOrder,
  saveCommissionEntries,
  setCommissionPaid,
  type CommissionEntry,
  type CommissionEntryInput,
  type CommissionLookupDay,
  type CommissionOptions,
  type SupplierCheck,
  type SupplierConf,
  type SupplierLine,
} from "@/lib/commission-api";
import { laToday } from "@/lib/la-date";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { cn } from "@/lib/utils";

import { CommissionAddons, fmtUs } from "./commission-addons";
import { AlreadyLoggedDialog } from "./commission-already-logged";
import { CommissionHistory } from "./commission-history";
import {
  CHECK_BITS,
  checkCounts,
  draftChanged,
  draftOf,
  EMPTY_DRAFT,
  fromCents,
  groupByTour,
  groupTotals,
  inputOf,
  isWholeWeek,
  keepConfsTogether,
  NO_TOUR,
  paxError,
  personTotals,
  shiftWeek,
  tourOf,
  weekOf,
  weekRangeOf,
  type RowDraft,
} from "./commission-model";
import { SupplierFiles } from "./commission-supplier";
import {
  HR_CARD_CLASS,
  HR_CARD_HEADER_CLASS,
  HR_CARD_TITLE_CLASS,
  HR_EMPTY_CLASS,
} from "./legacy-ui";
import {
  ADD_BTN,
  CHG,
  LINK,
  money,
  NUM,
  SAVE_BTN,
  ST_DIM,
  ST_GREEN,
  ST_RED,
  TABLE,
  TD,
  TH,
  WHITE_BTN,
  YELLOW_BOX,
} from "./payroll-ui";

/**
 * Settings › Human Resource › Guide & Driver Commission（Annie 2026-12-24 起；2026-12-26「Q1 选 A，Commission 动手」）。
 * 样子、文字照 preview v2.7（https://claude.ai/artifact/NDTPGHWAgZUjQSCC9LA9vv）；接口：后端 G480（app/routers/guide_commission.py）。
 *
 * 数据从哪来、到哪去：
 * - 行：导游 / 司机页按 Helicopter 等键存的（From: Guide），或这里「+ Add a missed sale」补的（From: Office，输单号带出
 *   Main manifest 的日期 / 客人 + Dispatch 那台车的导游 / 司机）。到：这张表、Totals by person、CSV、销售报表 Add-ons。
 * - Add-ons 表（团 / 键上的字 / 产品 / 每人费率 / 生效日期）：到导游页的键、Product 下拉、算 Commission、分团统计。
 * - Supplier files（v2.7）：员工 / Admin 传 supplier 的表或照片 ⇒ 后端读 ⇒ 每行 Supplier check、红字「导游没报」行。
 *   G480（preview g480-papillon，Annie 2026-12-30「动手」）：Papillon 单子的 Order = 导游填的 conf #；同号同日的订单人数加起来再比，
 *   Supplier paid 一列显示这个号的金额（只写一次）。只显示，不改佣金、Paid、Supplier Pay NPE?。
 *
 * 规矩：先选后存（淡黄 = 没存，一个蓝 Save changes）；离开 / 换周 / 换页签先问；Saved 绿 / 后端原话红字。
 * 金额键只有 Admin（settings.hr.commission.manage）才有，「有键才出」。Q1 A：Paid 的行员工只读（Locked），Admin 能改、能改回 Pending。
 * 西峡 / 南峡分开（Annie 12-26）：表、合计、Totals by person 都按行的 add-on 所在的团分段，不出两边加在一起的总数。
 */

type Load =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "forbidden" }
  | {
      kind: "ready";
      can_manage: boolean;
      rows: CommissionEntry[];
    };

interface NewRow {
  key: number;
  draft: RowDraft;
  lookup:
    | null
    | { state: "loading" }
    | { state: "none"; order: string }
    | { state: "pick"; days: CommissionLookupDay[] }
    | { state: "error"; message: string };
  /** 从 supplier 表「+ Add as missed sale」来的：那一行就不再显示红字。 */
  fromLine?: number | string;
}

type SaveState = null | "saving" | "saved" | { error: string };

const SOURCE: Record<string, string> = {
  guide: "Guide",
  office: "Office",
  import: "Import",
};

const INPUT =
  "rounded-md border border-[#cbd2dc] bg-white px-2 py-[4px] text-[12.5px] text-[#1a1a1a]";
const GROUP_ROW =
  "border border-[#cfd4dc] bg-[#e8eef5] px-3.5 py-2 text-[12.5px] font-bold text-[#1a1a1a]";
const AMBER = "text-[12px] font-semibold text-[#b45309]";

function dayLabel(ymd: string | null): string {
  if (!ymd) return "";
  const [y, m, d] = ymd.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    weekday: "short",
    timeZone: "UTC",
  });
  return `${fmtUs(ymd)} (${dow})`;
}

function stamp(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-US", {
    timeZone: "America/Los_Angeles",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function rangeTitle(r: { from: string; to: string }): string {
  const f = new Date(`${r.from}T12:00:00Z`);
  const t = new Date(`${r.to}T12:00:00Z`);
  const md = (d: Date) =>
    d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const span =
    r.from.slice(0, 7) === r.to.slice(0, 7)
      ? `${md(f)}–${t.getUTCDate()}, ${t.getUTCFullYear()}`
      : `${md(f)} – ${md(t)}, ${t.getUTCFullYear()}`;
  return isWholeWeek(r) ? `Week ${weekOf(r.from)} · ${span}` : span;
}

export function Commission({
  onUnauthorized,
  onDirtyChange,
}: {
  onUnauthorized: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [range, setRange] = useState(() => weekRangeOf(laToday()));
  const [person, setPerson] = useState("");
  const [status, setStatus] = useState("");
  const [tourFilter, setTourFilter] = useState("");
  const [options, setOptions] = useState<CommissionOptions | null>(null);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const rangeRef = useRef(range);
  rangeRef.current = range;

  const [drafts, setDrafts] = useState<Record<number, RowDraft>>({});
  const [payDrafts, setPayDrafts] = useState<Record<number, string>>({});
  const [paidDrafts, setPaidDrafts] = useState<Record<number, boolean>>({});
  const [deletes, setDeletes] = useState<Set<number>>(new Set());
  const [newRows, setNewRows] = useState<NewRow[]>([]);
  const [nextKey, setNextKey] = useState(1);
  const [rowMsgs, setRowMsgs] = useState<
    Record<string, { error?: string; warnings?: string[] }>
  >({});
  const [save, setSave] = useState<SaveState>(null);
  /** 新加的行存好后就收起，它们的提醒（同单已有一行、没有价…）放在 Saved 下面，下次存或换周才拿掉。 */
  const [newRowWarnings, setNewRowWarnings] = useState<string[]>([]);
  /** 加红字行之前先问：这几行里有没有同一单。 */
  const [maybeLogged, setMaybeLogged] = useState<{
    line: SupplierLine;
    rows: CommissionEntry[];
  } | null>(null);
  const [checkingLine, setCheckingLine] = useState(false);
  const [addonsDirty, setAddonsDirty] = useState(false);
  const [logVersion, setLogVersion] = useState(0);
  const [history, setHistory] = useState<CommissionEntry | null>(null);

  const [supplierOn, setSupplierOn] = useState(false);
  const [check, setCheck] = useState<SupplierCheck | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  /** 后端给了 confs（G480）才有 Supplier paid 一列；记住它，换周时表头不跳。 */
  const [paidOn, setPaidOn] = useState(false);
  const [checkKey, setCheckKey] = useState(0);
  const [diffOnly, setDiffOnly] = useState(false);

  // ── 读 ──
  useEffect(() => {
    const c = new AbortController();
    fetchCommissionOptions(c.signal)
      .then((o) => {
        setOptions(o);
        setOptionsError(null);
      })
      .catch((e) => {
        if (c.signal.aborted) return;
        if (isStatus(e, 401)) onUnauthorized();
        else if (isStatus(e, 403)) setLoad({ kind: "forbidden" });
        else setOptionsError(describeError(e));
      });
    return () => c.abort();
  }, [onUnauthorized, reloadKey]);

  useEffect(() => {
    const c = new AbortController();
    setLoad({ kind: "loading" });
    fetchCommissionEntries(range, { person, status, tour: tourFilter }, c.signal)
      .then((r) =>
        setLoad({ kind: "ready", can_manage: r.can_manage, rows: r.rows }),
      )
      .catch((e) => {
        if (c.signal.aborted) return;
        if (isStatus(e, 401)) onUnauthorized();
        else if (isStatus(e, 403)) setLoad({ kind: "forbidden" });
        else setLoad({ kind: "error", message: describeError(e) });
      });
    return () => c.abort();
  }, [range, person, status, tourFilter, reloadKey, onUnauthorized]);

  // 换周 ⇒ 上一周的对比先拿掉，不套到新的行上
  useEffect(() => {
    setCheck(null);
    setCheckError(null);
  }, [range]);

  useEffect(() => {
    if (!supplierOn) {
      setCheck(null);
      return;
    }
    const c = new AbortController();
    fetchSupplierCheck(range, c.signal)
      .then((r) => {
        setCheck(r);
        setCheckError(null);
        setPaidOn(!!r.confs);
      })
      .catch((e) => {
        if (c.signal.aborted) return;
        if (isStatus(e, 401)) onUnauthorized();
        else {
          setCheck(null);
          setCheckError(describeError(e));
        }
      });
    return () => c.abort();
  }, [supplierOn, range, checkKey, reloadKey, onUnauthorized]);

  const onSupplierAvailable = useCallback((ok: boolean) => setSupplierOn(ok), []);
  const onSupplierChanged = useCallback(() => setCheckKey((k) => k + 1), []);

  const ready = load.kind === "ready" ? load : null;
  const manage = ready?.can_manage ?? false;
  const rows = useMemo(() => ready?.rows ?? [], [ready]);
  const addons = useMemo(() => options?.addons ?? [], [options]);
  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);

  // ── 没存的改动 ──
  const editedIds = Object.keys(drafts)
    .map(Number)
    .filter((id) => byId.has(id) && draftChanged(drafts[id], draftOf(byId.get(id)!)));
  const payIds = Object.keys(payDrafts)
    .map(Number)
    .filter((id) => byId.has(id) && payDrafts[id] !== (byId.get(id)!.supplier_pay ?? ""));
  const paidIds = Object.keys(paidDrafts)
    .map(Number)
    .filter((id) => byId.has(id) && paidDrafts[id] !== (byId.get(id)!.status === "paid"));
  const entriesDirty =
    editedIds.length + payIds.length + paidIds.length + deletes.size + newRows.length >
    0;
  const dirty = entriesDirty || addonsDirty;
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);
  useLeaveGuard(dirty, "You have changes that are not saved. Leave without saving?");

  const unsavedText = (() => {
    const parts: string[] = [];
    if (newRows.length)
      parts.push(`${newRows.length} new ${newRows.length === 1 ? "row" : "rows"}`);
    const ch = new Set([...editedIds, ...payIds, ...paidIds]).size;
    if (ch) parts.push(`${ch} ${ch === 1 ? "change" : "changes"}`);
    if (deletes.size)
      parts.push(`${deletes.size} ${deletes.size === 1 ? "delete" : "deletes"}`);
    return parts.length ? `${parts.join(", ")} not saved` : "";
  })();

  function clearDrafts() {
    setDrafts({});
    setPayDrafts({});
    setPaidDrafts({});
    setDeletes(new Set());
    setNewRows([]);
    setRowMsgs({});
    setNewRowWarnings([]);
  }

  /** 换周 / 换筛选：有没存的改动先问（同离开页面）。 */
  function guarded(fn: () => void) {
    if (
      entriesDirty &&
      !window.confirm("You have changes that are not saved. Leave without saving?")
    )
      return;
    clearDrafts();
    setSave(null);
    fn();
  }

  // ── 补漏报 ──
  function addNew(draft: RowDraft = EMPTY_DRAFT, fromLine?: number | string) {
    setNewRows((cur) => [{ key: nextKey, draft, lookup: null, fromLine }, ...cur]);
    setNextKey((k) => k + 1);
    setSave(null);
  }
  /** 红字行（单子上有、没人报）⇒ 新的一行。 */
  function addFromLine(l: SupplierLine) {
    addNew(
      {
        ...EMPTY_DRAFT,
        supplier_conf: l.supplier_conf,
        lead_guest_name: l.lead_guest_name,
        service_date: l.service_date ?? "",
        pax: l.pax == null ? "" : String(l.pax),
        addon_id: l.addon_id == null ? "" : String(l.addon_id),
      },
      l.line_id,
    );
  }
  /**
   * 点「+ Add as missed sale」：同一天、同一个产品还有 No conf. # / Not on supplier sheet 的行 ⇒ 先问是不是同一单。
   * Check conf. # 的行不算：单子上对应的那一行已经认给它了，不会再出红字。
   * 已经要删的、号已经在改的行不列。页面在筛选时，藏起来的行也要查，所以不带筛选再拉一次。
   */
  async function askThenAdd(l: SupplierLine) {
    let all = rows;
    if (person || status || tourFilter) {
      setCheckingLine(true);
      try {
        all = (await fetchCommissionEntries(range, { person: "", status: "", tour: "" })).rows;
      } catch (e) {
        if (isStatus(e, 401)) return onUnauthorized();
        setSave({ error: `Couldn’t check for rows already logged, so nothing was added. ${describeError(e)}` });
        return;
      } finally {
        setCheckingLine(false);
      }
      if (rangeRef.current !== range) return; // 等的时候换了周
    }
    const maybe = all.filter((r) => {
      const res = check?.by_entry[String(r.id)]?.result;
      return (
        (res === "no_conf" || res === "not_on_sheet") &&
        r.service_date === l.service_date &&
        (l.addon_id == null || r.addon_id === l.addon_id) &&
        !deletes.has(r.id) &&
        (!drafts[r.id] || drafts[r.id].supplier_conf.trim() === r.supplier_conf)
      );
    });
    if (maybe.length) setMaybeLogged({ line: l, rows: maybe });
    else addFromLine(l);
  }
  function patchNew(key: number, patch: Partial<NewRow>) {
    setNewRows((cur) => cur.map((n) => (n.key === key ? { ...n, ...patch } : n)));
  }
  function fillFromDay(key: number, day: CommissionLookupDay) {
    setNewRows((cur) =>
      cur.map((n) => {
        if (n.key !== key) return n;
        const d = n.draft;
        const pv = (p: CommissionLookupDay["guide"]) =>
          p ? (p.hr_id != null ? `hr:${p.hr_id}` : `name:${p.name}`) : "";
        return {
          ...n,
          lookup: null,
          draft: {
            ...d,
            order_number: day.order_number || d.order_number,
            lead_guest_name: d.lead_guest_name || day.lead_guest_name,
            service_date: day.service_date,
            guide: d.guide || pv(day.guide),
            driver: d.driver || pv(day.driver),
          },
        };
      }),
    );
  }
  async function lookup(key: number, order: string) {
    const o = order.trim();
    if (!o) return;
    patchNew(key, { lookup: { state: "loading" } });
    try {
      const r = await lookupCommissionOrder(o);
      if (!r.found) patchNew(key, { lookup: { state: "none", order: o } });
      else if (r.days.length === 1) fillFromDay(key, r.days[0]);
      else {
        // supplier 表带来的日期对得上其中一天 ⇒ 直接用那一天
        const n = newRows.find((x) => x.key === key);
        const hit = n?.draft.service_date
          ? r.days.find((d) => d.service_date === n.draft.service_date)
          : undefined;
        if (hit) fillFromDay(key, hit);
        else patchNew(key, { lookup: { state: "pick", days: r.days } });
      }
    } catch (e) {
      if (isStatus(e, 401)) return onUnauthorized();
      patchNew(key, { lookup: { state: "error", message: describeError(e) } });
    }
  }

  // ── 存 ──
  async function doSave() {
    // 页面先挡人数
    const bad: Record<string, { error: string }> = {};
    for (const id of editedIds) {
      const m = paxError(drafts[id].pax);
      if (m) bad[`e:${id}`] = { error: m };
    }
    for (const n of newRows) {
      const m = paxError(n.draft.pax);
      if (m) bad[`n:${n.key}`] = { error: m };
    }
    if (Object.keys(bad).length) {
      setRowMsgs(bad);
      setSave({ error: "Fix the rows in red, then click Save changes." });
      return;
    }
    setSave("saving");
    setNewRowWarnings([]);
    const msgs: Record<string, { error?: string; warnings?: string[] }> = {};
    const payload: CommissionEntryInput[] = [];
    const keys: string[] = [];
    for (const id of new Set([...editedIds, ...payIds])) {
      if (deletes.has(id)) continue;
      const e = byId.get(id)!;
      const input: CommissionEntryInput = drafts[id]
        ? inputOf(drafts[id], draftOf(e))
        : {};
      if (payIds.includes(id)) input.supplier_pay = payDrafts[id];
      if (!Object.keys(input).length) continue;
      payload.push({ id, ...input });
      keys.push(`e:${id}`);
    }
    for (const n of newRows) {
      payload.push(inputOf(n.draft));
      keys.push(`n:${n.key}`);
    }
    const okKeys = new Set<string>();
    let failed = false;
    try {
      if (payload.length) {
        const { results } = await saveCommissionEntries(payload);
        for (const r of results) {
          const k = keys[r.index];
          if (r.ok) {
            okKeys.add(k);
            if (r.warnings?.length) msgs[k] = { warnings: r.warnings };
          } else {
            failed = true;
            msgs[k] = { error: r.error ?? "Not saved." };
          }
        }
      }
      for (const id of deletes) {
        try {
          await deleteCommissionEntry(id);
          okKeys.add(`d:${id}`);
        } catch (e) {
          if (isStatus(e, 401)) throw e;
          failed = true;
          msgs[`e:${id}`] = { error: describeError(e) };
        }
      }
      for (const paid of [true, false]) {
        const ids = paidIds.filter((id) => paidDrafts[id] === paid && !deletes.has(id));
        if (!ids.length) continue;
        try {
          await setCommissionPaid(ids, paid);
          ids.forEach((id) => okKeys.add(`p:${id}`));
        } catch (e) {
          if (isStatus(e, 401)) throw e;
          failed = true;
          msgs[`p:${paid}`] = { error: describeError(e) };
        }
      }
    } catch (e) {
      if (isStatus(e, 401)) return onUnauthorized();
      setSave({ error: describeError(e) });
      return;
    }
    // 存好的草稿拿掉，没存上的留着（淡黄 + 红字）
    setDrafts((cur) => {
      const next = { ...cur };
      for (const id of Object.keys(next).map(Number))
        if (okKeys.has(`e:${id}`) || !editedIds.includes(id)) delete next[id];
      return next;
    });
    setPayDrafts((cur) => {
      const next = { ...cur };
      for (const id of Object.keys(next).map(Number))
        if (okKeys.has(`e:${id}`) || !payIds.includes(id)) delete next[id];
      return next;
    });
    setPaidDrafts((cur) => {
      const next = { ...cur };
      for (const id of Object.keys(next).map(Number))
        if (okKeys.has(`p:${id}`) || !paidIds.includes(id)) delete next[id];
      return next;
    });
    setDeletes((cur) => new Set([...cur].filter((id) => !okKeys.has(`d:${id}`))));
    setNewRows((cur) => cur.filter((n) => !okKeys.has(`n:${n.key}`)));
    setRowMsgs(msgs);
    setNewRowWarnings(
      newRows.flatMap((n) => (okKeys.has(`n:${n.key}`) ? (msgs[`n:${n.key}`]?.warnings ?? []) : [])),
    );
    const paidErr = msgs["p:true"]?.error ?? msgs["p:false"]?.error;
    setSave(
      failed
        ? { error: paidErr ?? "Some rows were not saved. See the red text on those rows." }
        : "saved",
    );
    setLogVersion((v) => v + 1);
    setReloadKey((k) => k + 1);
  }

  // ── 分团 ──
  // 选了一个团：后端只回那个团的行（tour=<manifest id> / none）
  const tourName =
    tourFilter === "none"
      ? NO_TOUR
      : addons.find((a) => String(a.manifest_id) === tourFilter)?.tour ?? "";
  const visibleRows = rows.filter((r) => {
    if (diffOnly && check) {
      const res = check.by_entry[String(r.id)]?.result;
      if (res === "matched") return false;
    }
    return true;
  });
  const usedLines = new Set(newRows.map((n) => n.fromLine).filter(Boolean));
  // 选了「This is the sale」（或自己把号填进某一行）还没存 ⇒ 那一条红字也先收起，免得又加一次
  const sameConf = (a: string, b: string) =>
    a.replace(/\s/g, "").toUpperCase() === b.replace(/\s/g, "").toUpperCase();
  const notLogged = (check?.not_logged ?? []).filter(
    (l) =>
      !usedLines.has(l.line_id) &&
      !editedIds.some(
        (id) =>
          !!l.supplier_conf &&
          drafts[id].service_date === l.service_date &&
          !sameConf(byId.get(id)!.supplier_conf, l.supplier_conf) &&
          sameConf(drafts[id].supplier_conf, l.supplier_conf),
      ),
  );
  const lineTour = (l: SupplierLine) => tourOf(l, addons);
  const groups = groupByTour(keepConfsTogether(visibleRows, check), addons);
  const newByTour = (t: string) =>
    newRows.filter((n) =>
      (n.draft.addon_id ? tourOf({ addon_id: Number(n.draft.addon_id) }, addons) : NO_TOUR) === t,
    );
  const linesByTour = (t: string) =>
    notLogged.filter(
      (l) => lineTour(l) === t && (!tourName || lineTour(l) === tourName),
    );
  // 只有新行 / 红字行、没有已存行的团也要出一段
  const tours = [...groups.map((g) => g.tour)];
  for (const t of [
    ...newRows.map((n) =>
      n.draft.addon_id ? tourOf({ addon_id: Number(n.draft.addon_id) }, addons) : NO_TOUR,
    ),
    ...notLogged.map(lineTour),
  ])
    if (!tours.includes(t) && (!tourName || t === tourName || t === NO_TOUR)) tours.push(t);
  const allTours = addons
    .map((a) => ({ id: String(a.manifest_id), name: a.tour }))
    .filter((t, i, a) => a.findIndex((x) => x.id === t.id) === i);

  // ── 一格 ──
  const personOptions = (role: "guide" | "driver", current: string) => {
    const list = role === "guide" ? options?.guides ?? [] : options?.drivers ?? [];
    const opts = list.map((p) => ({ value: `hr:${p.hr_id}`, label: p.name }));
    if (current && !opts.some((o) => o.value === current))
      opts.unshift({
        value: current,
        label: current.startsWith("name:")
          ? `${current.slice(5)} (Not in HR)`
          : current,
      });
    return opts;
  };
  const addonOptions = (current: string) =>
    addons.filter((a) => a.active || String(a.id) === current);

  function fieldInput(
    k: keyof RowDraft,
    d: RowDraft,
    set: (patch: Partial<RowDraft>) => void,
    extra?: { onOrderBlur?: (v: string) => void },
  ) {
    switch (k) {
      case "pax":
        return (
          <input
            className={cn(INPUT, "w-[56px] text-right")}
            inputMode="numeric"
            value={d.pax}
            aria-label="# of pax"
            onChange={(e) => set({ pax: e.target.value })}
          />
        );
      case "service_date":
        return (
          <input
            type="date"
            className={INPUT}
            value={d.service_date}
            aria-label="Service date"
            onChange={(e) => set({ service_date: e.target.value })}
          />
        );
      case "addon_id":
        return (
          <select
            className={cn(INPUT, "max-w-[260px]")}
            value={d.addon_id}
            aria-label="Product name"
            onChange={(e) => set({ addon_id: e.target.value })}
          >
            <option value="">Pick an add-on</option>
            {addonOptions(d.addon_id).map((a) => (
              <option key={a.id} value={a.id}>
                {a.tour} · {a.label} · {a.product_name}
              </option>
            ))}
          </select>
        );
      case "guide":
      case "driver":
        return (
          <select
            className={cn(INPUT, "max-w-[150px]")}
            value={d[k]}
            aria-label={k === "guide" ? "Tour guide" : "Bus driver"}
            onChange={(e) => set({ [k]: e.target.value })}
          >
            <option value="">—</option>
            {personOptions(k, d[k]).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        );
      default:
        return (
          <input
            className={cn(
              INPUT,
              k === "lead_guest_name" ? "w-[130px]" : "w-[100px]",
            )}
            value={d[k]}
            maxLength={k === "lead_guest_name" ? 200 : k === "order_number" ? 60 : 100}
            aria-label={
              k === "order_number"
                ? "Order #"
                : k === "supplier_conf"
                  ? "Supplier Conf."
                  : "Lead guest name"
            }
            onChange={(e) => set({ [k]: e.target.value })}
            onBlur={k === "order_number" ? (e) => extra?.onOrderBlur?.(e.target.value) : undefined}
            onKeyDown={
              k === "order_number"
                ? (e) => {
                    if (e.key === "Enter") extra?.onOrderBlur?.(e.currentTarget.value);
                  }
                : undefined
            }
          />
        );
    }
  }

  /** Supplier check 一格（preview g480-papillon 的结果表）。每种结果各自一段，要改哪种只动那一段。 */
  function checkCell(r: CommissionEntry) {
    if (!supplierOn) return null;
    if (!check) return <span className={ST_DIM}>{checkError ? "—" : "Loading…"}</span>;
    const c = check.by_entry[String(r.id)];
    if (!c) return <span className={ST_DIM}>—</span>;
    const flag = (label: string, ...notes: ReactNode[]) => (
      <span className="block">
        <span className={AMBER}>{label}</span>
        {notes.map((n, i) => (
          <span key={i} className="block text-[11.5px] text-[#4b5563]">
            {n}
          </span>
        ))}
      </span>
    );
    switch (c.result) {
      case "none":
        return <span className={ST_DIM}>No supplier file yet</span>;
      case "matched":
        return <span className="text-[12px] font-semibold text-[#1e6b43]">✓ Matched</span>;
      case "pax_differs": {
        // 同号的几张订单加起来比；没有 conf（按客人名对上的 / 旧后端）⇒ 只比这一行
        const conf = confOf(r);
        const logged = conf ? conf.logged_pax : r.pax;
        const sheet = conf ? conf.supplier_pax : c.supplier_pax;
        const more = logged != null && sheet != null ? sheet - logged : 0;
        return flag(
          "Pax differs",
          `Guides: ${logged ?? "?"} pax · Supplier: ${sheet ?? "?"} pax`,
          ...(more > 0
            ? [`${more} more on the supplier sheet. An order may be missing.`]
            : more < 0
              ? [`${-more} fewer on the supplier sheet. Check the # of pax.`]
              : []),
        );
      }
      case "check_pax":
        return flag("Check pax", "The # of pax on the supplier sheet can’t be read.");
      case "check_conf":
        return flag(
          "Check conf. #",
          <>
            Supplier sheet: <b>{c.sheet_conf ?? "?"}</b>
          </>,
        );
      case "check_date":
        return flag(
          "Check date",
          c.sheet_date
            ? `Supplier sheet: ${fmtUs(c.sheet_date)}`
            : "The date on the supplier sheet can’t be read.",
        );
      case "check_item":
        return flag("Check product", "This conf. # is on the Papillon statement.");
      case "no_conf":
        return flag("No conf. #");
      case "not_on_sheet":
        return flag("Not on supplier sheet");
      default:
        return <span className={ST_DIM}>Can’t show this result. Reload the page.</span>;
    }
  }

  function confOf(r: CommissionEntry): SupplierConf | undefined {
    const key = check?.by_entry[String(r.id)]?.conf_key;
    return key ? check?.confs?.find((c) => c.key === key) : undefined;
  }
  const paidText = (c: SupplierConf | undefined) =>
    !c || c.amount == null ? (
      <span className={ST_DIM}>—</span>
    ) : (
      <>
        {money(c.amount)}
        {c.orders > 1 ? (
          <span className="block text-[11.5px] text-[#4b5563]">for {c.orders} orders</span>
        ) : null}
      </>
    );

  const showPaid = supplierOn && paidOn;
  // 表头：12 列 + Supplier check + Supplier paid + Admin 的 4 列（Supplier Pay、Due Guide、Due Driver、Commission）
  const cols = 12 + (supplierOn ? 1 : 0) + (showPaid ? 1 : 0) + (manage ? 4 : 0);

  // ── 画 ──
  if (load.kind === "forbidden")
    return (
      <div className={HR_CARD_CLASS}>
        <p className={HR_EMPTY_CLASS}>You don&apos;t have access to Commission.</p>
      </div>
    );

  const header = (
    <div className={HR_CARD_HEADER_CLASS}>
      <span className={HR_CARD_TITLE_CLASS}>Commission entries</span>
      <span className="flex flex-wrap items-center gap-2 text-[12.5px]">
        <button
          type="button"
          aria-label="Previous week"
          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-[#cbd2dc] bg-white"
          onClick={() => guarded(() => setRange((r) => shiftWeek(r, -1)))}
        >
          ‹
        </button>
        <b data-commission-range>{rangeTitle(range)}</b>
        <button
          type="button"
          aria-label="Next week"
          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-[#cbd2dc] bg-white"
          onClick={() => guarded(() => setRange((r) => shiftWeek(r, 1)))}
        >
          ›
        </button>
        <span className="flex flex-wrap items-center gap-1 max-sm:hidden">
          <span className="text-[12px] text-[#4b5563]">or</span>
          <input
            type="date"
            className={INPUT}
            value={range.from}
            aria-label="From"
            onChange={(e) => {
              const v = e.target.value;
              if (v) guarded(() => setRange((r) => ({ from: v, to: v > r.to ? v : r.to })));
            }}
          />
          –
          <input
            type="date"
            className={INPUT}
            value={range.to}
            aria-label="To"
            onChange={(e) => {
              const v = e.target.value;
              if (v) guarded(() => setRange((r) => ({ from: v < r.from ? v : r.from, to: v })));
            }}
          />
        </span>
        <PhoneMore label="Filters">
          <select
            className={INPUT}
            value={person}
            aria-label="Guide or driver"
            onChange={(e) => {
              const v = e.target.value;
              guarded(() => setPerson(v));
            }}
          >
            <option value="">All guides &amp; drivers</option>
            {[...(options?.guides ?? []), ...(options?.drivers ?? [])]
              .filter((p, i, a) => a.findIndex((x) => x.hr_id === p.hr_id) === i)
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((p) => (
                <option key={p.hr_id} value={`hr:${p.hr_id}`}>
                  {p.name}
                </option>
              ))}
          </select>
          <select
            className={INPUT}
            value={tourFilter}
            aria-label="Tour"
            onChange={(e) => {
              const v = e.target.value;
              guarded(() => setTourFilter(v));
            }}
          >
            <option value="">All tours</option>
            {allTours.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <select
            className={INPUT}
            value={status}
            aria-label="Status"
            onChange={(e) => {
              const v = e.target.value;
              guarded(() => setStatus(v));
            }}
          >
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="paid">Paid</option>
            <option value="blank">Incomplete</option>
          </select>
          {manage ? (
            <a
              className={cn(WHITE_BTN, "no-underline")}
              href={commissionCsvUrl(range, { person, status, tour: tourFilter })}
            >
              ↓ Export CSV
            </a>
          ) : null}
        </PhoneMore>
      </span>
    </div>
  );

  function groupHeader(tour: string) {
    // 合计按这个团的全部行算（Differences only 藏起来的行也算）
    const groupRows = rows.filter((r) => tourOf(r, addons) === tour);
    const t = groupTotals(groupRows);
    const cc = checkCounts(groupRows, check);
    const notLoggedHere = linesByTour(tour).length;
    const bits: ReactNode[] = [
      `${t.rows} ${t.rows === 1 ? "row" : "rows"}`,
      `${t.pax} pax`,
    ];
    if (manage)
      bits.push(
        `${money(fromCents(t.commission))} commission`,
        `${money(fromCents(t.paid))} paid`,
        `${money(fromCents(t.pending))} pending`,
      );
    if (supplierOn && check) {
      const parts: ReactNode[] = [];
      for (const { key, text } of CHECK_BITS) {
        const n = cc.get(key);
        if (n)
          parts.push(
            <span key={key} className={key === "matched" ? "text-[#1e6b43]" : "text-[#b45309]"}>
              {n} {text}
            </span>,
          );
      }
      if (notLoggedHere)
        parts.push(
          <span key="l" className="text-[#b3261e]">
            {notLoggedHere} not logged by guide
          </span>,
        );
      if (parts.length)
        bits.push(
          <span key="sc">
            Supplier check:{" "}
            {parts.map((p, i) => (
              <Fragment key={i}>
                {i ? " · " : ""}
                {p}
              </Fragment>
            ))}
          </span>,
        );
    }
    return (
      <span>
        {tour}{" "}
        <span className="font-normal text-[#374151]">
          {bits.map((b, i) => (
            <Fragment key={i}>
              {" · "}
              {b}
            </Fragment>
          ))}
        </span>
      </span>
    );
  }

  const msgLine = (k: string) => {
    const m = rowMsgs[k];
    if (!m) return null;
    return (
      <>
        {m.error ? <span className={cn(ST_RED, "block")}>{m.error}</span> : null}
        {m.warnings?.map((w) => (
          <span key={w} className="block text-[12px] text-[#78350f]">
            {w}
          </span>
        ))}
      </>
    );
  };

  /** 一个团里：每个 conf # 的第一行出金额格、盖住下面同号的几行；同号的第二行起不出格子。 */
  function paidSpans(g: CommissionEntry[]): Map<number, number> {
    const out = new Map<number, number>();
    let first: CommissionEntry | null = null;
    for (const r of g) {
      const same = first && confOf(r) && confOf(first)?.key === confOf(r)?.key;
      if (same && first) {
        out.set(first.id, (out.get(first.id) ?? 1) + 1);
        out.set(r.id, 0);
      } else {
        out.set(r.id, 1);
        first = r;
      }
    }
    return out;
  }

  function entryRow(r: CommissionEntry, span: number) {
    const editing = drafts[r.id];
    const d = editing ?? draftOf(r);
    const locked = r.locked ?? (r.status === "paid" && !manage);
    const del = deletes.has(r.id);
    const changed =
      editedIds.includes(r.id) || payIds.includes(r.id) || paidIds.includes(r.id) || del;
    const set = (patch: Partial<RowDraft>) =>
      setDrafts((cur) => ({ ...cur, [r.id]: { ...(cur[r.id] ?? draftOf(r)), ...patch } }));
    const show = (k: keyof RowDraft, text: ReactNode) =>
      editing ? fieldInput(k, d, set) : text;
    const paidNow = paidDrafts[r.id] ?? r.status === "paid";
    const sub = (t: string) => <span className="block text-[10.5px] text-[#6b7280]">{t}</span>;
    return (
      <tr
        key={r.id}
        data-entry-row={r.id}
        className={cn(changed && CHG, del && "line-through opacity-60")}
      >
        {manage ? (
          <td className={TD}>
            <select
              className={INPUT}
              value={payDrafts[r.id] ?? r.supplier_pay ?? ""}
              aria-label="Supplier Pay NPE?"
              disabled={del}
              onChange={(e) => {
                setPayDrafts((cur) => ({ ...cur, [r.id]: e.target.value }));
                setSave(null);
              }}
            >
              {(options?.supplier_pay ?? []).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label || " "}
                </option>
              ))}
            </select>
          </td>
        ) : null}
        <td className={TD}>
          {SOURCE[r.source] ?? r.source}
          {r.source === "guide" && r.updated_by && r.updated_by !== r.created_by
            ? sub(`edited by ${r.updated_by}`)
            : sub(`${r.created_by} · ${stamp(r.created_at)}`)}
        </td>
        <td className={TD}>{show("order_number", r.order_number)}</td>
        <td className={TD}>{show("supplier_conf", r.supplier_conf)}</td>
        <td className={TD}>{show("lead_guest_name", r.lead_guest_name)}</td>
        <td className={cn(TD, "whitespace-nowrap")}>
          {show("service_date", dayLabel(r.service_date))}
        </td>
        <td className={cn(TD, NUM)}>
          {show("pax", r.pax ?? "")}
          {editing && r.pax != null && d.pax.trim() !== String(r.pax) ? sub(`was ${r.pax}`) : null}
        </td>
        <td className={TD}>
          {show("addon_id", r.product_name)}
          {manage && !editing && r.rate ? sub(`${money(r.rate)} / pax`) : null}
          {r.no_rate && !editing ? <span className={cn(AMBER, "block")}>No rate</span> : null}
        </td>
        <td className={cn(TD, NUM)}>{d.service_date ? weekOf(d.service_date) : ""}</td>
        <td className={TD}>
          {show("guide", r.guide ? r.guide.name : "")}
          {!editing && r.guide && !r.guide.in_hr ? sub("Not in HR") : null}
        </td>
        {manage ? <td className={cn(TD, NUM)}>{r.due_guide ? money(r.due_guide) : ""}</td> : null}
        <td className={TD}>
          {show("driver", r.driver ? r.driver.name : "")}
          {!editing && r.driver && !r.driver.in_hr ? sub("Not in HR") : null}
        </td>
        {manage ? <td className={cn(TD, NUM)}>{r.due_driver ? money(r.due_driver) : ""}</td> : null}
        {manage ? <td className={cn(TD, NUM)}>{r.commission ? money(r.commission) : ""}</td> : null}
        {supplierOn ? <td className={cn(TD, "min-w-[170px]")}>{checkCell(r)}</td> : null}
        {showPaid && span > 0 ? (
          <td
            className={cn(TD, "bg-[#f5f3ee] whitespace-nowrap")}
            rowSpan={span > 1 ? span : undefined}
            data-supplier-paid
          >
            {paidText(confOf(r))}
          </td>
        ) : null}
        <td className={TD}>
          {manage && r.status !== "" ? (
            <select
              className={cn(INPUT, paidNow ? "text-[#1e6b43]" : "text-[#b45309]", "font-semibold")}
              value={paidNow ? "paid" : "pending"}
              aria-label="Status"
              disabled={del}
              onChange={(e) => {
                setPaidDrafts((cur) => ({ ...cur, [r.id]: e.target.value === "paid" }));
                setSave(null);
              }}
            >
              <option value="pending">Pending</option>
              <option value="paid">Paid</option>
            </select>
          ) : r.status === "paid" ? (
            <span className="text-[12.5px] font-semibold text-[#1e6b43]">Paid</span>
          ) : r.status === "pending" ? (
            <span className="text-[12.5px] font-semibold text-[#b45309]">Pending</span>
          ) : (
            <span className={ST_DIM}>Incomplete</span>
          )}
        </td>
        <td className={cn(TD, "whitespace-nowrap")}>
          {locked ? (
            <span className="text-[11px] text-[#6b7280]">Locked</span>
          ) : del ? (
            <button
              type="button"
              className={LINK}
              onClick={() =>
                setDeletes((cur) => new Set([...cur].filter((x) => x !== r.id)))
              }
            >
              Undo delete
            </button>
          ) : editing ? (
            <button
              type="button"
              className={LINK}
              onClick={() =>
                setDrafts((cur) => {
                  const next = { ...cur };
                  delete next[r.id];
                  return next;
                })
              }
            >
              Cancel
            </button>
          ) : (
            <>
              <button type="button" className={LINK} onClick={() => set({})}>
                Edit
              </button>
              {" · "}
              <button
                type="button"
                className={LINK}
                onClick={() => {
                  setDeletes((cur) => new Set([...cur, r.id]));
                  setSave(null);
                }}
              >
                Delete
              </button>
            </>
          )}
          {" · "}
          <button type="button" className={LINK} onClick={() => setHistory(r)}>
            History
          </button>
          {msgLine(`e:${r.id}`)}
        </td>
      </tr>
    );
  }

  function newRow(n: NewRow) {
    const set = (patch: Partial<RowDraft>) =>
      patchNew(n.key, { draft: { ...n.draft, ...patch } });
    const f = (k: keyof RowDraft) =>
      fieldInput(k, n.draft, set, { onOrderBlur: (v) => void lookup(n.key, v) });
    return (
      <Fragment key={`n-${n.key}`}>
        <tr className={CHG} data-new-row>
          {manage ? <td className={TD} /> : null}
          <td className={TD}>Office</td>
          <td className={TD}>{f("order_number")}</td>
          <td className={TD}>{f("supplier_conf")}</td>
          <td className={TD}>{f("lead_guest_name")}</td>
          <td className={TD}>{f("service_date")}</td>
          <td className={cn(TD, NUM)}>{f("pax")}</td>
          <td className={TD}>{f("addon_id")}</td>
          <td className={cn(TD, NUM, "bg-[#fdecb5]")}>
            {n.draft.service_date ? weekOf(n.draft.service_date) : ""}
          </td>
          <td className={TD}>{f("guide")}</td>
          {manage ? <td className={TD} /> : null}
          <td className={TD}>{f("driver")}</td>
          {manage ? <td className={TD} /> : null}
          {manage ? <td className={TD} /> : null}
          {supplierOn ? <td className={cn(TD, ST_DIM)}>Checks after save</td> : null}
          {showPaid ? <td className={TD} /> : null}
          <td className={TD} />
          <td className={TD}>
            <button
              type="button"
              className={LINK}
              onClick={() => setNewRows((cur) => cur.filter((x) => x.key !== n.key))}
            >
              Remove
            </button>
            {msgLine(`n:${n.key}`)}
          </td>
        </tr>
        {n.lookup && n.lookup.state !== "loading" ? (
          <tr>
            <td className={TD} colSpan={cols}>
              {n.lookup.state === "none" ? (
                <span className={YELLOW_BOX}>
                  {n.lookup.order} is not on Main Manifest. Fill in the other
                  cells by hand.
                </span>
              ) : n.lookup.state === "error" ? (
                <span className={ST_RED}>{n.lookup.message}</span>
              ) : (
                <span className={YELLOW_BOX}>
                  This order has more than one tour date. Pick one:
                  {n.lookup.days.map((day) => (
                    <button
                      key={`${day.service_date}-${day.tour}`}
                      type="button"
                      className={WHITE_BTN}
                      onClick={() => fillFromDay(n.key, day)}
                    >
                      {dayLabel(day.service_date)} · {day.tour}
                    </button>
                  ))}
                </span>
              )}
            </td>
          </tr>
        ) : null}
      </Fragment>
    );
  }

  function lineRow(l: SupplierLine) {
    return (
      <tr key={`l-${l.line_id}`} data-not-logged={l.line_id}>
        {manage ? <td className={TD} /> : null}
        <td className={TD}>
          <span className="text-[12.5px] font-semibold text-[#b3261e]">Supplier sheet</span>
          <span className="block max-w-[180px] truncate text-[10.5px] text-[#6b7280]">
            {l.file_name}
          </span>
        </td>
        <td className={cn(TD, ST_DIM)}>—</td>
        <td className={TD}>{l.supplier_conf}</td>
        <td className={TD}>{l.lead_guest_name}</td>
        <td className={cn(TD, "whitespace-nowrap")}>{dayLabel(l.service_date)}</td>
        <td className={cn(TD, NUM)}>{l.pax ?? ""}</td>
        <td className={TD}>{l.product_name}</td>
        <td className={cn(TD, NUM)}>{l.service_date ? weekOf(l.service_date) : ""}</td>
        <td className={cn(TD, ST_DIM)}>—</td>
        {manage ? <td className={TD} /> : null}
        <td className={cn(TD, ST_DIM)}>—</td>
        {manage ? <td className={TD} /> : null}
        {manage ? <td className={TD} /> : null}
        {supplierOn ? (
          <td className={TD}>
            <span className="text-[12px] font-semibold text-[#b3261e]">Not logged by guide</span>
          </td>
        ) : null}
        {showPaid ? (
          <td className={cn(TD, "whitespace-nowrap")}>{l.amount ? money(l.amount) : "—"}</td>
        ) : null}
        <td className={cn(TD, ST_DIM)}>—</td>
        <td className={TD}>
          <button
            type="button"
            className={cn(ADD_BTN, "px-2 py-[3px] text-[11.5px]")}
            disabled={checkingLine}
            onClick={() => void askThenAdd(l)}
          >
            + Add as missed sale
          </button>
        </td>
      </tr>
    );
  }

  // 手机：一单一张卡（< 640px）；改的时候卡里出同一组输入框
  function phoneCard(r: CommissionEntry, span: number) {
    const conf = confOf(r);
    const editing = drafts[r.id];
    const d = editing ?? draftOf(r);
    const set = (patch: Partial<RowDraft>) =>
      setDrafts((cur) => ({ ...cur, [r.id]: { ...(cur[r.id] ?? draftOf(r)), ...patch } }));
    const locked = r.locked ?? (r.status === "paid" && !manage);
    return (
      <div
        key={r.id}
        className={cn(
          "border-t border-[#e5e7eb] py-2 text-[12.5px] first:border-t-0",
          (editing || deletes.has(r.id)) && CHG,
        )}
      >
        <div className="flex items-baseline justify-between gap-2">
          <b>{r.order_number || "—"}</b>
          <span
            className={cn(
              "font-semibold",
              r.status === "paid" ? "text-[#1e6b43]" : r.status === "pending" ? "text-[#b45309]" : "text-[#4b5563]",
            )}
          >
            {r.status_label || "Incomplete"}
          </span>
        </div>
        {editing ? (
          <div className="mt-1 grid grid-cols-2 gap-1.5">
            {(
              ["supplier_conf", "lead_guest_name", "service_date", "pax", "addon_id", "guide", "driver"] as const
            ).map((k) => (
              <label key={k} className="flex flex-col text-[11px] text-[#4b5563]">
                {
                  {
                    supplier_conf: "Supplier Conf.",
                    lead_guest_name: "Lead guest",
                    service_date: "Service date",
                    pax: "# of pax",
                    addon_id: "Product",
                    guide: "Tour guide",
                    driver: "Bus driver",
                  }[k]
                }
                {fieldInput(k, d, set)}
              </label>
            ))}
          </div>
        ) : (
          <>
            <div>
              {r.lead_guest_name} · {dayLabel(r.service_date)} · {r.pax ?? "?"} pax
            </div>
            <div className="text-[12px] text-[#4b5563]">
              {r.product_name} · From {SOURCE[r.source] ?? r.source}
            </div>
            <div className="text-[12px] text-[#4b5563]">
              {r.guide ? `Guide ${r.guide.name}${manage && r.due_guide ? ` ${money(r.due_guide)}` : ""}` : ""}
              {r.guide && r.driver ? " · " : ""}
              {r.driver ? `Driver ${r.driver.name}${manage && r.due_driver ? ` ${money(r.due_driver)}` : ""}` : ""}
            </div>
            {supplierOn ? <div>{checkCell(r)}</div> : null}
            {showPaid && conf?.amount != null ? (
              span > 0 ? (
                <div>
                  Supplier paid: <b>{money(conf.amount)}</b>
                  {conf.orders > 1 ? ` for ${conf.orders} orders` : ""}
                </div>
              ) : (
                <div className="text-[#4b5563]">Supplier paid: with the order above</div>
              )
            ) : null}
          </>
        )}
        <div className="mt-1 flex items-center justify-between gap-2">
          <b>{manage && r.commission ? money(r.commission) : ""}</b>
          <span className="flex gap-2">
            {locked ? (
              <span className="text-[11px] text-[#6b7280]">Locked</span>
            ) : editing ? (
              <button
                type="button"
                className={LINK}
                onClick={() =>
                  setDrafts((cur) => {
                    const next = { ...cur };
                    delete next[r.id];
                    return next;
                  })
                }
              >
                Cancel
              </button>
            ) : (
              <button type="button" className={LINK} onClick={() => set({})}>
                Edit
              </button>
            )}
            <button type="button" className={LINK} onClick={() => setHistory(r)}>
              History
            </button>
          </span>
        </div>
        {msgLine(`e:${r.id}`)}
      </div>
    );
  }

  const showTable = ready && (rows.length > 0 || newRows.length > 0 || notLogged.length > 0);

  return (
    <div data-commission>
      <div className={HR_CARD_CLASS}>
        {header}
        {supplierOn && check?.notice ? (
          <p
            role="alert"
            className="mx-4 mt-3 rounded-lg border border-[#f0b4b0] bg-[#fdeceb] px-3 py-2.5 text-[12.5px] font-semibold text-[#8f1d16]"
            data-supplier-notice
          >
            {check.notice}
          </p>
        ) : null}
        <SupplierFiles
          range={range}
          addons={addons}
          onUnauthorized={onUnauthorized}
          onAvailable={onSupplierAvailable}
          onChanged={onSupplierChanged}
        />
        <div className="px-4 py-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="flex flex-wrap items-center gap-2">
              <button type="button" className={ADD_BTN} onClick={() => addNew()} disabled={!ready}>
                + Add a missed sale
              </button>
              <button
                type="button"
                className={SAVE_BTN}
                disabled={!entriesDirty || save === "saving"}
                onClick={() => void doSave()}
                data-commission-save
              >
                {save === "saving" ? "Saving…" : "Save changes"}
              </button>
              {save === "saved" && !entriesDirty ? (
                <span className={ST_GREEN}>Saved</span>
              ) : unsavedText ? (
                <span className={ST_DIM}>{unsavedText}</span>
              ) : null}
            </span>
            {supplierOn && check ? (
              <span className="flex items-center gap-1.5 text-[12px] text-[#4b5563]">
                Show
                <select
                  className={INPUT}
                  value={diffOnly ? "diff" : "all"}
                  aria-label="Show rows"
                  onChange={(e) => setDiffOnly(e.target.value === "diff")}
                >
                  <option value="all">All rows</option>
                  <option value="diff">Differences only</option>
                </select>
              </span>
            ) : null}
          </div>
          {newRowWarnings.map((w) => (
            <p key={w} className="mb-2 text-[12px] text-[#78350f]" data-new-row-warning>
              {w}
            </p>
          ))}
          {save && typeof save === "object" ? (
            <p className={cn(ST_RED, "mb-2")}>{save.error}</p>
          ) : null}
          {supplierOn && checkError ? (
            <p className={cn(ST_RED, "mb-2")} data-supplier-check-error>
              Supplier check didn’t load. {checkError}{" "}
              <button type="button" className={LINK} onClick={onSupplierChanged}>
                Retry
              </button>
            </p>
          ) : null}
          {optionsError ? <p className={cn(ST_RED, "mb-2")}>{optionsError}</p> : null}

          {load.kind === "loading" ? (
            <p className={HR_EMPTY_CLASS}>Loading…</p>
          ) : load.kind === "error" ? (
            <p className={cn(ST_RED, "py-4")}>
              {load.message}{" "}
              <button type="button" className={LINK} onClick={() => setReloadKey((k) => k + 1)}>
                Retry
              </button>
            </p>
          ) : !showTable ? (
            <p className={HR_EMPTY_CLASS}>No commission rows in this range.</p>
          ) : (
            <>
              <div className="overflow-x-auto max-sm:hidden">
                <table className={TABLE} data-commission-table>
                  <thead>
                    <tr>
                      {manage ? <th className={TH}>Supplier Pay NPE?</th> : null}
                      <th className={TH}>From</th>
                      <th className={TH}>Order # (CHD#)</th>
                      <th className={TH}>Supplier Conf.</th>
                      <th className={TH}>Lead Guest Name</th>
                      <th className={TH}>Service Date</th>
                      <th className={TH}># of Pax</th>
                      <th className={TH}>Product Name</th>
                      <th className={TH}>Week #</th>
                      <th className={TH}>Tour Guide</th>
                      {manage ? <th className={TH}>Due Guide</th> : null}
                      <th className={TH}>Bus Driver</th>
                      {manage ? <th className={TH}>Due Driver</th> : null}
                      {manage ? <th className={TH}>Commission</th> : null}
                      {supplierOn ? <th className={TH}>Supplier check</th> : null}
                      {showPaid ? <th className={TH}>Supplier paid</th> : null}
                      <th className={TH}>Status</th>
                      <th className={TH} />
                    </tr>
                  </thead>
                  <tbody>
                    {tours.map((tour) => {
                      const g = groups.find((x) => x.tour === tour)?.rows ?? [];
                      const spans = paidSpans(g);
                      return (
                        <Fragment key={tour}>
                          <tr data-tour-group={tour}>
                            <td className={GROUP_ROW} colSpan={cols}>
                              {groupHeader(tour)}
                            </td>
                          </tr>
                          {newByTour(tour).map(newRow)}
                          {g.map((r) => entryRow(r, spans.get(r.id) ?? 1))}
                          {linesByTour(tour).map(lineRow)}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="sm:hidden">
                {newRows.length ? (
                  <p className="mb-2 text-[12px] text-[#4b5563]">
                    New rows can be filled in on a computer, or saved here after you type them in.
                  </p>
                ) : null}
                {tours.map((tour) => {
                  const g = groups.find((x) => x.tour === tour)?.rows ?? [];
                  const spans = paidSpans(g);
                  return (
                    <div key={tour} className="mb-3">
                      <div className="rounded-md bg-[#e8eef5] px-2 py-1.5 text-[12.5px] font-bold">
                        {groupHeader(tour)}
                      </div>
                      {newByTour(tour).map((n) => (
                        <div key={n.key} className={cn(CHG, "mt-1 grid grid-cols-2 gap-1.5 p-2")}>
                          {(
                            ["order_number", "supplier_conf", "lead_guest_name", "service_date", "pax", "addon_id", "guide", "driver"] as const
                          ).map((k) => (
                            <label key={k} className="flex flex-col text-[11px] text-[#4b5563]">
                              {
                                {
                                  order_number: "Order #",
                                  supplier_conf: "Supplier Conf.",
                                  lead_guest_name: "Lead guest",
                                  service_date: "Service date",
                                  pax: "# of pax",
                                  addon_id: "Product",
                                  guide: "Tour guide",
                                  driver: "Bus driver",
                                }[k]
                              }
                              {fieldInput(
                                k,
                                n.draft,
                                (patch) => patchNew(n.key, { draft: { ...n.draft, ...patch } }),
                                { onOrderBlur: (v) => void lookup(n.key, v) },
                              )}
                            </label>
                          ))}
                          <button
                            type="button"
                            className={LINK}
                            onClick={() => setNewRows((cur) => cur.filter((x) => x.key !== n.key))}
                          >
                            Remove
                          </button>
                          <span className="col-span-2">{msgLine(`n:${n.key}`)}</span>
                        </div>
                      ))}
                      {g.map((r) => phoneCard(r, spans.get(r.id) ?? 1))}
                      {linesByTour(tour).map((l) => (
                        <div key={l.line_id} className="border-t border-[#e5e7eb] py-2 text-[12.5px]">
                          <span className="font-semibold text-[#b3261e]">Not logged by guide</span>
                          <div>
                            {l.lead_guest_name ? `${l.lead_guest_name} · ` : ""}
                            {dayLabel(l.service_date)} · {l.pax ?? "?"} pax
                          </div>
                          <div className="text-[12px] text-[#4b5563]">
                            {l.product_name} · {l.supplier_conf}
                          </div>
                          {showPaid && l.amount ? (
                            <div>
                              Supplier paid: <b>{money(l.amount)}</b>
                            </div>
                          ) : null}
                          <button
                            type="button"
                            className={cn(ADD_BTN, "mt-1 px-2 py-[3px] text-[11.5px]")}
                            disabled={checkingLine}
                            onClick={() => void askThenAdd(l)}
                          >
                            + Add as missed sale
                          </button>
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            </>
          )}
          <p className="mt-2 text-[11.5px] text-[#4b5563] max-sm:hidden">
            Most rows come from the guide page. Click Edit to fix a row, or + Add
            a missed sale for one the guide did not log: type the order # and
            press Tab, and the guest, date, guide and driver fill in.
            {supplierOn
              ? " Upload the supplier’s sheets or photos above: each line is matched to a row by Supplier Conf. #, and the Supplier check column shows the result. A sale on the supplier sheet that no guide logged shows as a red row with + Add as missed sale."
              : ""}{" "}
            Nothing is saved until you click Save changes.
          </p>
        </div>
      </div>

      {manage && ready ? (
        <div className={HR_CARD_CLASS} data-commission-totals>
          <div className={HR_CARD_HEADER_CLASS}>
            <span className={HR_CARD_TITLE_CLASS}>Totals by person · {rangeTitle(range)}</span>
            <span className="text-[12px] text-[#4b5563]">
              Each tour is counted separately
            </span>
          </div>
          <div className="grid gap-4 px-4 py-3 lg:grid-cols-2">
            {groupByTour(rows, addons).map(({ tour, rows: gr }) => {
              const t = groupTotals(gr);
              return (
                <div key={tour} data-totals-tour={tour}>
                  <div className="mb-1 text-[12.5px] font-bold">
                    {tour}{" "}
                    <span className="font-normal text-[#4b5563]">
                      · {t.rows} {t.rows === 1 ? "row" : "rows"} · {money(fromCents(t.commission))} ·{" "}
                      {money(fromCents(t.paid))} paid · {money(fromCents(t.pending))} pending
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className={TABLE}>
                      <thead>
                        <tr>
                          <th className={TH}>Name</th>
                          <th className={TH}>As</th>
                          <th className={TH}># of rows</th>
                          <th className={TH}># of pax</th>
                          <th className={TH}>Due</th>
                          <th className={TH}>Paid</th>
                          <th className={TH}>Pending</th>
                        </tr>
                      </thead>
                      <tbody>
                        {personTotals(gr).map((p) => (
                          <tr key={p.key}>
                            <td className={TD}>
                              {p.key.startsWith("hr:") ? (
                                <button
                                  type="button"
                                  className="cursor-pointer border-0 bg-transparent p-0 font-bold text-[#1a1a1a] underline-offset-2 hover:underline"
                                  onClick={() => guarded(() => setPerson(p.key))}
                                >
                                  {p.name}
                                </button>
                              ) : (
                                <b>{p.name}</b>
                              )}
                              {!p.in_hr ? (
                                <span className="ml-1.5 text-[11.5px] text-[#4b5563]">Not in HR</span>
                              ) : null}
                            </td>
                            <td className={TD}>{p.as}</td>
                            <td className={cn(TD, NUM)}>{p.rows}</td>
                            <td className={cn(TD, NUM)}>{p.pax}</td>
                            <td className={cn(TD, NUM)}>{money(fromCents(p.due))}</td>
                            <td className={cn(TD, NUM)}>{p.paid ? money(fromCents(p.paid)) : "—"}</td>
                            <td className={cn(TD, NUM, p.pending ? "font-semibold text-[#b45309]" : "")}>
                              {p.pending ? money(fromCents(p.pending)) : "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}
            {rows.length === 0 ? (
              <p className={HR_EMPTY_CLASS}>No rows in this range.</p>
            ) : null}
          </div>
          <p className="px-4 pb-3 text-[11.5px] text-[#4b5563]">
            Click a name to show only that person’s rows above.
          </p>
        </div>
      ) : null}

      {manage && options ? (
        <CommissionAddons
          options={options}
          onUnauthorized={onUnauthorized}
          onDirtyChange={setAddonsDirty}
          onSaved={() => {
            setReloadKey((k) => k + 1);
            setLogVersion((v) => v + 1);
          }}
        />
      ) : null}

      {manage ? (
        <ActionLogPanel
          refreshKey={logVersion}
          onUnauthorized={onUnauthorized}
          load={(before, signal) => fetchCommissionActionLog(before, signal)}
        />
      ) : null}

      <HowToUse
        title="How to use — Guide & Driver Commission"
        items={[
          "Guides log add-on sales (Helicopter, Air tour, Walking Tour and so on) on the guide page: they type the # of pax and the airline confirmation # and click Save. Each sale shows here as a row marked From: Guide, with the order #, guest, service date, guide and driver filled in. Guides can change or delete their own rows on the tour day.",
          "Each tour is shown and counted on its own (for example Grand Canyon West and Grand Canyon South). Pick a tour at the top to see only that one.",
          "To fix a row, click Edit. For a sale the guide did not log, click + Add a missed sale, type the order # and press Tab: the guest, date, guide and driver fill in. If the order has more than one tour date, pick the date. Then click Save changes. Nothing is saved until you click it. Click History to see every change.",
          "Supplier files (above the table) keeps the supplier’s sheets and photos for the week you are looking at. Click Upload supplier files or drop files in the box (up to 10 MB each). Papillon statements (PDF or photo) are saved, then read, which can take about a minute; other files are saved only. The conf # a guide types is the Order number on the Papillon statement. Orders that share a conf # on the same day are added up, then compared with the statement. Supplier paid shows what Papillon paid for that conf #, once for all its orders. Click the number of lines next to a file to see what was read. Yellow cells were hard to read: compare them with the original, fix them or click Correct as read, then click Save.",
          "Supplier check results: Matched = the same # of pax. Pax differs = the totals are not the same, so an order may be missing. Check conf. # = the conf # looks like one on the statement but a 0/O or 1/I is different. Check date = the conf # is on the statement with another date. Check pax = the # of pax on the statement could not be read. Check product = the conf # is on the Papillon statement, but the row has another product. No conf. # = the guide did not type one. Not on supplier sheet = the statement does not have it. Not logged by guide = it is on the statement but no guide logged it: click + Add as missed sale. Before you add a sale from the statement, the page shows rows on the same date that have no conf. # or one that isn’t on the statement. If one of them is the same sale, click This is the sale: its conf. # is filled in, and no second row is added. The check never changes a row, its status or Supplier Pay NPE?.",
          "Week # starts on Monday, and January 1 is always in week 1. Use ‹ › to move by week, or type a date range. Pick a name to see only that person’s rows.",
          "A paid row is locked for staff. Admins can still change it or set it back to Pending.",
          "For admins: Commission = the add-on’s rate per guest × # of pax. With a guide and a driver, each gets half; with only one of them, that person gets all of it. Set Supplier Pay NPE? when the supplier has paid (Yes, Debited or N/A), and change Status to Paid when the commission is paid, then click Save changes. Totals by person adds up the rows shown, for each tour. Export CSV downloads the rows shown.",
          "For admins: Add-ons sets the buttons guides see. Each line is a tour, the text on the button, the product, the commission per pax and the date it starts. Click + Add an add-on to add a button, or New rate to change a rate, then click Save add-ons. Rows with an earlier service date keep the old rate. Commission is paid separately from payroll.",
        ]}
      />

      {maybeLogged ? (
        <AlreadyLoggedDialog
          line={maybeLogged.line}
          rows={maybeLogged.rows}
          dayText={dayLabel(maybeLogged.line.service_date)}
          checkCell={checkCell}
          blocked={(r) =>
            (r.locked ?? (r.status === "paid" && !manage))
              ? "Paid. Ask an admin to change it."
              : !byId.has(r.id)
                ? "Set the filters to All to change it."
                : !maybeLogged.line.supplier_conf
                  ? "The statement’s conf. # can’t be read. Fix it in the file first."
                  : null
          }
          onPick={(r) => {
            const conf = maybeLogged.line.supplier_conf;
            setDrafts((cur) => ({
              ...cur,
              [r.id]: { ...(cur[r.id] ?? draftOf(r)), supplier_conf: conf },
            }));
            setSave(null);
            setMaybeLogged(null);
          }}
          onAddNew={() => {
            addFromLine(maybeLogged.line);
            setMaybeLogged(null);
          }}
          onClose={() => setMaybeLogged(null)}
        />
      ) : null}

      {history ? (
        <CommissionHistory
          entryId={history.id}
          title={`${history.order_number || "(no order #)"} ${history.product_name}`.trim()}
          onClose={() => setHistory(null)}
          onUnauthorized={onUnauthorized}
        />
      ) : null}
    </div>
  );
}
