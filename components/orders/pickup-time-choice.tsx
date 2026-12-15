"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { TimePicker } from "@/components/schedule/time-picker";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  fetchPickupTimeChoices,
  savePickupTimeChoice,
} from "@/lib/manifests-api";
import { formatClock } from "@/lib/schedule-time";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { cn } from "@/lib/utils";
import type {
  PickupTimeChoice,
  PickupTimeChoices,
  PickupTimeItem,
} from "@/types";

/**
 * G446 三选一（Annie 2026-12-14「三选一动手」，preview https://claude.ai/artifact/RE22HFcSjV5T8art2FvuFP
 * 版本 1797276299-52ad）：订单页「Pickup time」卡片。
 *
 * 数据从哪来：GET /api/manifests/pickup-time?date&order_number（后端 370f8aba pickup_ours.order_checks，
 * 只从 Main Manifest 取；Rezdy 时间 vs Settings › Pickup Locations 的 Tour pickup times / Shuttle 站点时间）。
 * 到哪去：PUT 存选择（pickup_time_choices + action_log）⇒ 后端同步 Dispatch 名单；之后 Main Manifest 行、
 * 所有发送（Manifests / 上传 / Morning Relay / 自动发送）都用选的时间，客人照旧早 15 分钟。
 *
 * - 只出对不上的产品（status choose / chosen）；全都对得上或不用比 ⇒ 整张卡不出。
 * - 先选后存：选了不立刻存，按蓝色 Save choice 才存；有没存的选择离开页面要问。
 * - 成功绿字、失败红字（后端 detail 原话）。
 */

const GUEST_LEAD_MINUTES = 15;

/** "9:40 AM" ⇒ "09:40"；读不出 ⇒ ""。 */
export function clockToHhmm(clock: string): string {
  const m = /^\s*(\d{1,2}):(\d{2})\s*([AaPp])[Mm]\s*$/.exec(clock || "");
  if (!m) return "";
  let h = Number(m[1]) % 12;
  if (m[3].toLowerCase() === "p") h += 12;
  return `${String(h).padStart(2, "0")}:${m[2]}`;
}

/** "HH:MM" 车到时间 ⇒ 告诉客人的 "9:25 AM"（早 15 分钟，跨午夜照样往前推）。 */
export function guestClock(hhmm: string): string {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) return "";
  const x =
    (Number(m[1]) * 60 + Number(m[2]) - GUEST_LEAD_MINUTES + 1440) % 1440;
  return formatClock(
    `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`,
  );
}

const CHOICE_LABEL: Record<PickupTimeChoice, string> = {
  rezdy: "Rezdy time",
  ours: "Our time",
  manual: "Typed time",
};

type Draft = { choice: PickupTimeChoice; manual: string };

type LoadState =
  | { kind: "loading" }
  | { kind: "hidden" }
  | { kind: "error"; message: string }
  | { kind: "ready"; byDate: Record<string, PickupTimeChoices> };

/** 一段：哪一天、哪个产品。 */
export type DayItem = { date: string; item: PickupTimeItem };

/** "2026-11-17" → "Tue, Nov 17, 2026"（同订单页 Day of tour 卡的写法）。 */
function ymdLong(ymd: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd;
  return new Date(`${ymd}T12:00:00`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/**
 * G446 后续 (B)：同一单同一天、同一产品后端可能回两行（Main Manifest 上分了两行）⇒ 按 (日期, product_code) 只留一段；
 * 选择本来就按 (order_number, product_code) 存，两行是同一个选择。重复里有还没选的 ⇒ 留没选的那条（不能把要选的藏掉）。
 */
export function dedupeDayItems(list: DayItem[]): DayItem[] {
  const out: DayItem[] = [];
  const at = new Map<string, number>();
  for (const x of list) {
    const k = `${x.date}|${x.item.product_code}`;
    const i = at.get(k);
    if (i === undefined) {
      at.set(k, out.length);
      out.push(x);
    } else if (out[i].item.status !== "choose" && x.item.status === "choose")
      out[i] = x;
  }
  return out;
}

/**
 * 卡片外面要知道的：还有没选的（发送键灰掉）。
 * dates = 这张单要查的团期（G446 后续 (A)：Main manifest 上这单的每一天，网址 tour_date 那天排最前）；空 ⇒ 不出。
 * 后端一次只查一天 ⇒ 每天查一次 GET pickup-time；任何一天还没选 ⇒ needs。
 */
export function PickupTimeChoiceCard({
  orderNumber,
  dates,
  hotel,
  onNeedsChoice,
  onUnauthorized,
}: {
  orderNumber: string;
  dates: string[];
  /** 订单的接客酒店（说明句里用）；没有 ⇒ 不写酒店名。 */
  hotel: string;
  onNeedsChoice: (needs: boolean) => void;
  onUnauthorized: () => void;
}) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const unauthorizedRef = useRef(onUnauthorized);
  unauthorizedRef.current = onUnauthorized;
  const datesKey = dates.join(",");
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    const days = datesKey ? datesKey.split(",") : [];
    if (!days.length) {
      setState({ kind: "hidden" });
      return;
    }
    const controller = new AbortController();
    (async () => {
      try {
        const all = await Promise.all(
          days.map((d) =>
            fetchPickupTimeChoices(d, orderNumber, controller.signal),
          ),
        );
        if (controller.signal.aborted) return;
        const byDate: Record<string, PickupTimeChoices> = {};
        days.forEach((d, i) => {
          byDate[d] = all[i];
        });
        setState({ kind: "ready", byDate });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (isStatus(error, 401)) unauthorizedRef.current();
        // 旧后端（404）/ 没有 manifests.view（403）⇒ 不出卡片，页面照旧。
        else if (isStatus(error, 404) || isStatus(error, 403))
          setState({ kind: "hidden" });
        else setState({ kind: "error", message: describeError(error) });
      }
    })();
    return () => controller.abort();
  }, [datesKey, orderNumber, reloadKey]);

  const items: DayItem[] =
    state.kind === "ready"
      ? dedupeDayItems(
          (datesKey ? datesKey.split(",") : []).flatMap((d) =>
            (state.byDate[d]?.items ?? [])
              .filter((i) => i.status === "choose" || i.status === "chosen")
              .map((item) => ({ date: d, item })),
          ),
        )
      : [];
  const needs = items.some((x) => x.item.status === "choose");
  useEffect(() => {
    onNeedsChoice(needs);
  }, [needs, onNeedsChoice]);

  /**
   * 后端审 CR-1：选择按 (order_number, product_code) 只存一份、不分日期 ⇒ 存完这一天，别的天有同一产品的也变了。
   * 先放这一天 PUT 回来的，再把含同一产品的其他天重取一遍，页面跟后端一致（发送键马上跟着变）。重取失败 ⇒ 不动那天（刷新页面会对）。
   */
  const afterSave = useCallback(
    (date: string, code: string, data: PickupTimeChoices) => {
      const cur = stateRef.current;
      const others =
        cur.kind === "ready"
          ? Object.keys(cur.byDate).filter(
              (d) =>
                d !== date &&
                cur.byDate[d].items.some((i) => i.product_code === code),
            )
          : [];
      setState((s) =>
        s.kind === "ready"
          ? { kind: "ready", byDate: { ...s.byDate, [date]: data } }
          : s,
      );
      for (const d of others)
        void fetchPickupTimeChoices(d, orderNumber).then(
          (fresh) =>
            setState((s) =>
              s.kind === "ready"
                ? { kind: "ready", byDate: { ...s.byDate, [d]: fresh } }
                : s,
            ),
          (error) => {
            if (isStatus(error, 401)) unauthorizedRef.current();
          },
        );
    },
    [orderNumber],
  );

  const [dirtyKeys, setDirtyKeys] = useState<Set<string>>(new Set());
  const onDirty = useCallback((key: string, dirty: boolean) => {
    setDirtyKeys((s) => {
      if (s.has(key) === dirty) return s;
      const n = new Set(s);
      if (dirty) n.add(key);
      else n.delete(key);
      return n;
    });
  }, []);
  useLeaveGuard(
    dirtyKeys.size > 0,
    "Your pickup time choice is not saved. Leave without saving?",
  );

  if (state.kind === "hidden" || state.kind === "loading") return null;
  if (state.kind === "error")
    return (
      <section aria-label="Pickup time" data-pickup-choice className={CARD}>
        <h3 className={TITLE}>Pickup time</h3>
        <p
          role="alert"
          className="text-[12.5px] text-[#A32D2D] night:text-red-300"
        >
          Could not check the pickup time: {state.message}{" "}
          <button
            type="button"
            onClick={() => {
              setState({ kind: "loading" });
              setReloadKey((k) => k + 1);
            }}
            className="cursor-pointer underline"
          >
            Retry
          </button>
        </p>
      </section>
    );
  if (!items.length) return null;

  // 只有一天要选 ⇒ 跟以前一模一样（标题不写日期）；几天都有 ⇒ 每段标题写是哪天；产品名照以前，卡里不止一段就写。
  const manyDays = new Set(items.map((x) => x.date)).size > 1;
  return (
    <section aria-label="Pickup time" data-pickup-choice className={CARD}>
      {items.map(({ date, item }, i) => (
        <ChoiceItem
          key={`${date}|${item.product_code}`}
          item={item}
          showProduct={items.length > 1}
          dayLabel={manyDays ? ymdLong(date) : ""}
          first={i === 0}
          hotel={hotel}
          date={date}
          orderNumber={orderNumber}
          onSaved={(data) => afterSave(date, item.product_code, data)}
          onDirty={onDirty}
          onUnauthorized={onUnauthorized}
        />
      ))}
    </section>
  );
}

const CARD =
  "mt-3 mb-3 rounded-[10px] border-[0.5px] border-black/10 bg-paper px-4 py-3.5 text-[#1a1a1a] night:border-white/10 night:bg-white/[.04] night:text-white/90";
const TITLE =
  "mb-2 flex flex-wrap items-center gap-2 text-[11px] font-semibold tracking-[0.6px] text-[#1d4ed8] uppercase night:text-[#93c5fd]";

function draftOf(item: PickupTimeItem): Draft | null {
  if (item.status !== "chosen" || !item.choice) return null;
  return { choice: item.choice, manual: clockToHhmm(item.manual) };
}

function ChoiceItem({
  item,
  showProduct,
  dayLabel,
  first,
  hotel,
  date,
  orderNumber,
  onSaved,
  onDirty,
  onUnauthorized,
}: {
  item: PickupTimeItem;
  showProduct: boolean;
  /** 几天都要选时，这一段是哪天（"Tue, Nov 17, 2026"）；只有一天 ⇒ ""。 */
  dayLabel: string;
  first: boolean;
  hotel: string;
  date: string;
  orderNumber: string;
  onSaved: (data: PickupTimeChoices) => void;
  onDirty: (code: string, dirty: boolean) => void;
  onUnauthorized: () => void;
}) {
  const stored = draftOf(item);
  const [draft, setDraft] = useState<Draft | null>(stored);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);
  const storedKey = stored ? `${stored.choice}|${stored.manual}` : "";
  // 后端回来的值变了（存好 / 重拉）⇒ 选择跟着回到存着的那个。
  useEffect(() => {
    setDraft(draftOf(item));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storedKey]);

  const draftKey = draft
    ? `${draft.choice}|${draft.choice === "manual" ? draft.manual : ""}`
    : "";
  const storedCmp = stored
    ? `${stored.choice}|${stored.choice === "manual" ? stored.manual : ""}`
    : "";
  const dirty = !!draft && draftKey !== storedCmp;
  const dirtyKey = `${date}|${item.product_code}`;
  useEffect(() => {
    onDirty(dirtyKey, dirty);
  }, [dirty, dirtyKey, onDirty]);
  useEffect(() => () => onDirty(dirtyKey, false), [dirtyKey, onDirty]);

  const canSave =
    dirty &&
    !saving &&
    !!draft &&
    (draft.choice !== "manual" || /^\d{2}:\d{2}$/.test(draft.manual));

  function pick(choice: PickupTimeChoice) {
    setDraft((d) => ({ choice, manual: d?.manual ?? "" }));
    setResult(null);
  }

  async function save() {
    if (!canSave || !draft) return;
    setSaving(true);
    setResult(null);
    try {
      const data = await savePickupTimeChoice({
        date,
        order_number: orderNumber,
        product_code: item.product_code,
        choice: draft.choice,
        ...(draft.choice === "manual" ? { manual_time: draft.manual } : {}),
      });
      const fresh = data.items.find(
        (i) => i.product_code === item.product_code,
      );
      setResult({
        tone: "ok",
        text: fresh?.effective
          ? `✓ Saved: ${CHOICE_LABEL[draft.choice]} ${fresh.effective} (guest ${fresh.guest_effective})`
          : "✓ Saved",
      });
      onSaved(data);
    } catch (error) {
      if (isStatus(error, 401)) onUnauthorized();
      else setResult({ tone: "error", text: describeError(error) });
    } finally {
      setSaving(false);
    }
  }

  const chosen = item.status === "chosen";
  const rezdyHhmm = clockToHhmm(item.rezdy);
  const options: {
    value: PickupTimeChoice;
    label: string;
    time: React.ReactNode;
    guest: string;
    disabled?: boolean;
  }[] = [
    {
      value: "rezdy",
      label: "Rezdy time",
      time: item.rezdy || "No time",
      guest: item.guest_rezdy
        ? `Guest is told ${item.guest_rezdy}`
        : "Rezdy has no pickup time",
      disabled: !rezdyHhmm,
    },
    {
      value: "ours",
      label: "Our time",
      time: item.ours || "—",
      guest: item.guest_ours ? `Guest is told ${item.guest_ours}` : "",
    },
    {
      value: "manual",
      label: "Type a time",
      time: (
        <TimePicker
          tone="light"
          allowEmpty
          ariaLabel="Type the time the bus gets to the hotel"
          value={draft?.manual ?? ""}
          className="w-[110px]"
          onChange={(v) => {
            setDraft({ choice: "manual", manual: v });
            setResult(null);
          }}
        />
      ),
      guest:
        draft?.manual && guestClock(draft.manual)
          ? `Guest is told ${guestClock(draft.manual)}`
          : "Guest is told —",
    },
  ];

  return (
    <div
      data-pickup-choice-item={item.product_code}
      data-pickup-choice-date={date}
      data-status={item.status}
      className={cn(
        !first &&
          "mt-4 border-t-[0.5px] border-black/10 pt-3.5 night:border-white/10",
      )}
    >
      <h3 className={TITLE}>
        Pickup time
        {dayLabel ? (
          <span
            data-pickup-choice-day
            className="font-semibold tracking-normal text-[#1a1a1a] normal-case night:text-white/85"
          >
            · {dayLabel}
          </span>
        ) : null}
        {showProduct ? (
          <span className="font-normal tracking-normal text-[#6b6b6b] normal-case night:text-white/55">
            · {item.product_label || item.product_code}
          </span>
        ) : null}
        <span
          data-pickup-choice-state={item.status}
          className={cn(
            "rounded-[4px] px-1.5 py-px text-[11px] font-semibold tracking-normal normal-case",
            chosen
              ? "bg-[#dcfce7] text-[#166534] night:bg-emerald-400/15 night:text-emerald-300"
              : "bg-[#fde2e2] text-[#A32D2D] night:bg-red-400/15 night:text-red-300",
          )}
        >
          {chosen ? "Chosen" : "Needs a choice"}
        </span>
      </h3>
      <p className="text-[12.5px]">
        Rezdy and Pickup Locations disagree
        {hotel ? (
          <>
            {" "}
            for <b>{hotel}</b>
          </>
        ) : null}
        . Pick the time the bus gets to the hotel. The guest is told 15 minutes
        earlier.
        {chosen ? null : (
          <span className="text-[#A32D2D] night:text-red-300">
            {" "}
            Until you choose, this order is held: no confirmation or pickup
            message is sent.
          </span>
        )}
      </p>
      <div
        role="radiogroup"
        aria-label="Pickup time"
        className="my-2.5 grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-2.5"
      >
        {options.map((o) => {
          const on = draft?.choice === o.value;
          return (
            <label
              key={o.value}
              data-pickup-option={o.value}
              data-on={on ? "" : undefined}
              className={cn(
                "block rounded-[10px] border p-3 text-[12.5px]",
                o.disabled
                  ? "cursor-not-allowed border-black/10 opacity-60 night:border-white/10"
                  : "cursor-pointer",
                on
                  ? "border-[#3b82f6] shadow-[0_0_0_1px_#3b82f6]"
                  : "border-black/10 night:border-white/15",
              )}
            >
              <span className="flex items-center gap-1.5 font-semibold">
                <input
                  type="radio"
                  name={`pickup-choice-${date}-${item.product_code}`}
                  value={o.value}
                  checked={on}
                  disabled={o.disabled || saving}
                  onChange={() => pick(o.value)}
                />
                {o.label}
              </span>
              <span
                data-pickup-option-time
                className="mt-1 block text-[20px] font-bold"
              >
                {o.time}
              </span>
              <span
                data-pickup-option-guest
                className="block text-[12px] text-[#555] night:text-white/55"
              >
                {o.guest}
              </span>
            </label>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          data-pickup-choice-save
          disabled={!canSave}
          onClick={() => void save()}
          className="h-[30px] cursor-pointer rounded-[7px] bg-[#3b82f6] px-4 text-[12.5px] font-semibold text-white disabled:cursor-default disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save choice"}
        </button>
        {dirty ? (
          <span
            data-pickup-choice-unsaved
            className="text-[12px] text-[#b45309] night:text-amber-300"
          >
            Not saved yet
          </span>
        ) : null}
        {result ? (
          <span
            role={result.tone === "error" ? "alert" : "status"}
            data-pickup-choice-result={result.tone}
            className={cn(
              "text-[12px]",
              result.tone === "ok"
                ? "text-[#3B6D11] night:text-emerald-300"
                : "text-[#A32D2D] night:text-red-300",
            )}
          >
            {result.text}
          </span>
        ) : chosen && !dirty && item.effective ? (
          <span
            data-pickup-choice-current
            className="text-[12px] text-[#555] night:text-white/55"
          >
            Using {CHOICE_LABEL[item.choice ?? "ours"]} {item.effective} (guest{" "}
            {item.guest_effective}).
          </span>
        ) : null}
      </div>
    </div>
  );
}
