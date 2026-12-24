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
  | { kind: "ready"; data: PickupTimeChoices };

/**
 * 卡片外面要知道的：还有没选的（发送键灰掉）。
 * date = 这张单这一天（网址 tour_date 优先，同 Send tour confirmation）；null ⇒ 不出。
 */
export function PickupTimeChoiceCard({
  orderNumber,
  date,
  hotel,
  onNeedsChoice,
  onUnauthorized,
}: {
  orderNumber: string;
  date: string | null;
  /** 订单的接客酒店（说明句里用）；没有 ⇒ 不写酒店名。 */
  hotel: string;
  onNeedsChoice: (needs: boolean) => void;
  onUnauthorized: () => void;
}) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const unauthorizedRef = useRef(onUnauthorized);
  unauthorizedRef.current = onUnauthorized;

  useEffect(() => {
    if (!date) {
      setState({ kind: "hidden" });
      return;
    }
    const controller = new AbortController();
    (async () => {
      try {
        const data = await fetchPickupTimeChoices(
          date,
          orderNumber,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setState({ kind: "ready", data });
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
  }, [date, orderNumber, reloadKey]);

  const items =
    state.kind === "ready"
      ? state.data.items.filter(
          (i) => i.status === "choose" || i.status === "chosen",
        )
      : [];
  const needs = items.some((i) => i.status === "choose");
  useEffect(() => {
    onNeedsChoice(needs);
  }, [needs, onNeedsChoice]);

  const [dirtyCodes, setDirtyCodes] = useState<Set<string>>(new Set());
  const onDirty = useCallback((code: string, dirty: boolean) => {
    setDirtyCodes((s) => {
      if (s.has(code) === dirty) return s;
      const n = new Set(s);
      if (dirty) n.add(code);
      else n.delete(code);
      return n;
    });
  }, []);
  useLeaveGuard(
    dirtyCodes.size > 0,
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

  return (
    <section aria-label="Pickup time" data-pickup-choice className={CARD}>
      {items.map((item, i) => (
        <ChoiceItem
          key={item.product_code}
          item={item}
          showProduct={items.length > 1}
          first={i === 0}
          hotel={hotel}
          date={state.data.tour_date}
          orderNumber={orderNumber}
          onSaved={(data) => setState({ kind: "ready", data })}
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
  useEffect(() => {
    onDirty(item.product_code, dirty);
  }, [dirty, item.product_code, onDirty]);
  useEffect(
    () => () => onDirty(item.product_code, false),
    [item.product_code, onDirty],
  );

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
        ? `Guest receives: ${item.guest_rezdy}`
        : "Rezdy has no pickup time",
      disabled: !rezdyHhmm,
    },
    {
      value: "ours",
      label: "Our time",
      time: item.ours || "—",
      guest: item.guest_ours ? `Guest receives: ${item.guest_ours}` : "",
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
          ? `Guest receives: ${guestClock(draft.manual)}`
          : "Guest receives: —",
    },
  ];

  return (
    <div
      data-pickup-choice-item={item.product_code}
      data-status={item.status}
      className={cn(
        !first &&
          "mt-4 border-t-[0.5px] border-black/10 pt-3.5 night:border-white/10",
      )}
    >
      <h3 className={TITLE}>
        Pickup time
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
                  name={`pickup-choice-${item.product_code}`}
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
              {/* Type a time 提示（Annie 2026-12-23「琥珀色，动手」，preview JPMbVWKgpg1CgbdP5rQin1 v3）：
                  琥珀框一直显示、手机上也整句显示（不收 PhoneOneLine）；客人收到的时间粗体琥珀色。 */}
              {o.value === "manual" ? (
                <span
                  data-pickup-manual-hint
                  className="mt-1.5 block rounded-[7px] border border-[#e7b75a] bg-[#fdf6e7] px-2 py-1 text-[12.5px] font-semibold text-[#8a5a00] night:border-amber-400/40 night:bg-amber-400/10 night:text-amber-300"
                >
                  Pickup time — not the check-in time.
                </span>
              ) : null}
              <span
                data-pickup-option-guest
                className={cn(
                  "block",
                  o.value === "manual"
                    ? "mt-1 text-[13.5px] font-bold text-[#8a5a00] night:text-amber-300"
                    : "text-[12px] text-[#555] night:text-white/55",
                )}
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
