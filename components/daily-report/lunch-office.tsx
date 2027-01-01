"use client";

import { useEffect, useRef, useState } from "react";

import { SelectMenu } from "@/components/ui/select-menu";
import { describeError, isStatus } from "@/lib/api-errors";
import { MEALS, mealTotal, saveOfficeCount, type LunchBusRef } from "@/lib/dor-lunch-api";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { cn } from "@/lib/utils";
import type {
  LunchConfirmFields,
  LunchCounts3,
  LunchGuideConfirm,
  LunchMeal,
  LunchStaffMeal,
} from "@/types";

import { formatWhen, formatWhenFull } from "./config";
import { guestLine, mealName, SHEET_ROLE } from "./lunch-count";
import { LUNCH_LAB, LUNCH_SAVE } from "./lunch-staff";

/**
 * G512 详情里 Guide count 那一块多出来的三样（样稿 docs/previews/crew-meal「点开 Details」）：
 * 导游选的员工餐（只读）、每次确认的记录、office 5:40 AM 以后改 / 填数（先改在页面上，按 Save 才存）。
 * 导游那一份一直留着；office 改的另存一份，并排看得到。
 */

const TEAL_TD = "border border-[#5eead4]/25 px-[11px] py-1 text-left";

/** 导游那一块的小字：Guide · Maria · Dec 31, 5:18 AM · Late · Locked / can change until 5:40 AM。 */
export function GuideLockText({ fields }: { fields: LunchConfirmFields }) {
  const c = fields.guide_confirm;
  if (!c) return null;
  return (
    <span data-guide-lock={fields.guide_locked ? "locked" : "open"}>
      {c.late ? " · Late" : ""}
      {" · "}
      {fields.guide_locked ? <b className="text-[#fde68a]">Locked</b> : "can change until 5:40 AM"}
    </span>
  );
}

export function GuideMeals({ confirm }: { confirm: LunchGuideConfirm }) {
  return (
    <div data-guide-meals className="mt-3">
      <div className={cn(LUNCH_LAB, "mb-1")}>Staff meals (no charge)</div>
      {confirm.staff.length ? (
        <div className="overflow-x-auto">
          <table className="border-collapse text-[13px]">
            <thead>
              <tr>
                {["Name", "Role", "Meal"].map((h) => (
                  <th key={h} className={cn(TEAL_TD, "text-[11.5px] text-white/60")}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {confirm.staff.map((p, i) => (
                <tr key={`${i}|${p.name}`}>
                  <td className={cn(TEAL_TD, "[overflow-wrap:anywhere]")}>{p.name}</td>
                  <td className={TEAL_TD}>{SHEET_ROLE[p.role]}</td>
                  <td className={TEAL_TD}>{mealName(p.meal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="m-0 text-[12.5px] text-white/45">No staff meals.</p>
      )}
    </div>
  );
}

export function GuideConfirmHistory({ history }: { history: LunchGuideConfirm[] }) {
  return (
    <div data-confirm-history className="mt-2 text-[12.5px]">
      <div className={LUNCH_LAB}>Guide confirm history</div>
      {history.length ? (
        history.map((x, i) => (
          <p key={`${i}|${x.at}`} className="m-0 my-[3px] [overflow-wrap:anywhere]">
            {formatWhen(x.at)}
            {x.late ? " · Late" : ""} · {x.by || "Guide"} · {guestLine(x.totals)} · <b>Total {mealTotal(x.totals)}</b>
            {x.staff.length ? ` · Staff: ${x.staff.map((p) => mealName(p.meal)).join(", ")}` : ""}
            {i === history.length - 1 ? (
              <>
                {" · "}
                <b>Latest</b>
              </>
            ) : null}
          </p>
        ))
      ) : (
        <p className="m-0 my-[3px] text-white/60">No confirms yet.</p>
      )}
    </div>
  );
}

interface Draft {
  nums: Record<LunchMeal, string>;
  staff: LunchStaffMeal[];
  /** 开始填时看到的导游确认 / office 修改时间，Save 时带给后端比对。 */
  seenConfirm: string | null;
  seenEdit: string | null;
  notice: string;
}

/**
 * 正在填的时候导游补了确认 ⇒ 这台车第一次有报告行，详情会换成报告卡、这一块重新挂上。
 * 卸下时把没存的先放这里，30 秒内重新挂上就接着填，不丢。
 */
const parked = new Map<string, { draft: Draft; at: number }>();
const recentSaves = new Map<string, number>();
const HOLD_MS = 30_000;
const SAVED_MS = 60_000;

const keyOf = (b: LunchBusRef) => `${b.date}|${b.manifest_id}|${b.bus_key}`;
const personKey = (p: LunchStaffMeal) => `${p.role}|${p.name.trim().toLowerCase()}`;
const parse = (s: string): number | null => (/^\d{1,3}$/.test(s.trim()) ? Number(s.trim()) : null);

function mealHead(p: LunchStaffMeal, staff: LunchStaffMeal[]): string {
  const sameRole = staff.filter((x) => x.role === p.role).length > 1;
  const base = { guide: "Guide", driver: "Driver", driver_guide: "Driver Guide", other: p.name || "Other" }[p.role];
  return sameRole && p.role !== "other" ? `${p.name} meal` : `${base} meal`;
}

const TD = "border border-white/[.16] px-1.5 py-1 text-center";
const WHITE =
  "rounded-[9px] border border-white/30 px-3.5 py-[5px] text-[12.5px] font-semibold text-white hover:bg-white/10 disabled:opacity-45";
const MEAL_OPTIONS = [{ value: "", label: "—" }, ...MEALS.map((m) => ({ value: m.key, label: m.long }))];

export function OfficeCount({
  bus,
  fields,
  onSaved,
  onUnauthorized,
}: {
  bus: LunchBusRef;
  fields: LunchConfirmFields;
  /** 存好了 / 被挡下了：重读这台车。 */
  onSaved: () => void;
  onUnauthorized?: () => void;
}) {
  const id = keyOf(bus);
  const confirm = fields.guide_confirm ?? null;
  const edit = fields.office_edit ?? null;
  const confirmAt = confirm?.at ?? null;
  const editAt = edit?.at ?? null;
  const [draft, setDraft] = useState<Draft | null>(() => {
    const p = parked.get(id);
    return p && Date.now() - p.at < HOLD_MS ? p.draft : null;
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(() => Date.now() - (recentSaves.get(id) ?? 0) < SAVED_MS);
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  });
  useEffect(() => {
    parked.delete(id);
    return () => {
      if (draftRef.current) parked.set(id, { draft: draftRef.current, at: Date.now() });
    };
  }, [id]);
  // 被挡下（409）以后重读到了新的数 ⇒ 这份才算看过，下一次 Save 带它的时间。
  const waiting = useRef(false);
  useEffect(() => {
    if (!waiting.current) return;
    waiting.current = false;
    setDraft((d) => (d ? { ...d, seenConfirm: confirmAt, seenEdit: editAt } : d));
  }, [confirmAt, editAt]);

  const from = edit ?? confirm ?? fields.office_start ?? null;
  const shown = confirm ?? fields.office_start ?? null;
  // 列：现在算数的那份名单；导游那份里多出来的人也留一列。
  const people = [...(draft?.staff ?? from?.staff ?? [])];
  for (const p of shown?.staff ?? []) if (!people.some((x) => personKey(x) === personKey(p))) people.push(p);

  const dirty =
    !!draft &&
    (!!draft.notice ||
      MEALS.some((m) => parse(draft.nums[m.key]) !== (from?.totals[m.key] ?? null)) ||
      draft.staff.some((p, i) => (p.meal ?? null) !== (from?.staff[i]?.meal ?? null)));
  useLeaveGuard(dirty, "The lunch numbers you changed are not saved yet. Leave without saving them?");

  if (!fields.can_office_edit && !edit) return null;

  function start() {
    const t = from?.totals ?? { turkey: 0, veggie: 0, beef: 0 };
    setSaved(false);
    setError("");
    setDraft({
      nums: { turkey: String(t.turkey), veggie: String(t.veggie), beef: String(t.beef) },
      staff: (from?.staff ?? []).filter((p) => p.name.trim()).map((p) => ({ name: p.name, role: p.role, meal: p.meal ?? null })),
      seenConfirm: confirmAt,
      seenEdit: editAt,
      notice: "",
    });
  }

  async function save() {
    if (!draft || saving) return;
    const totals = {} as LunchCounts3;
    for (const m of MEALS) {
      const n = parse(draft.nums[m.key]);
      if (n === null) {
        setError(`Enter a ${m.long} count from 0 to 999.`);
        return;
      }
      totals[m.key] = n;
    }
    // 已经有确认 / 改过的数、什么都没动 ⇒ 收起，不存一份一样的。
    if (!dirty && (confirm || edit)) {
      setDraft(null);
      setError("");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await saveOfficeCount(bus, {
        totals,
        staff: draft.staff,
        seen_confirm_at: draft.seenConfirm,
        seen_edit_at: draft.seenEdit,
      });
      recentSaves.set(id, Date.now());
      draftRef.current = null;
      setDraft(null);
      setSaved(true);
      onSaved();
    } catch (e) {
      if (isStatus(e, 401)) {
        onUnauthorized?.();
        return;
      }
      if (isStatus(e, 409)) {
        const already = draft.seenConfirm !== confirmAt || draft.seenEdit !== editAt;
        waiting.current = !already;
        setDraft({
          ...draft,
          ...(already ? { seenConfirm: confirmAt, seenEdit: editAt } : {}),
          notice: describeError(e),
        });
        onSaved();
      } else setError(describeError(e));
    } finally {
      setSaving(false);
    }
  }

  const change = (patch: Partial<Draft>) => {
    setDraft((d) => (d ? { ...d, ...patch } : d));
    setError("");
  };
  const mealOf = (staff: LunchStaffMeal[] | undefined, p: LunchStaffMeal) =>
    staff?.find((x) => personKey(x) === personKey(p));
  const numbers = (t: LunchCounts3) => (
    <>
      {MEALS.map((m) => (
        <td key={m.key} className={TD}>
          {t[m.key]}
        </td>
      ))}
      <td className={cn(TD, "font-bold")}>{mealTotal(t)}</td>
    </>
  );
  const name = cn(TD, "text-left font-bold");
  const small = "block text-[11.5px] font-normal text-white/60";
  const draftNums = draft ? MEALS.map((m) => parse(draft.nums[m.key])) : [];

  return (
    <div data-office-count className="mt-3">
      <div className={cn(LUNCH_LAB, "mb-1")}>
        {confirm ? "Change after 5:40 AM" : "Office numbers after 5:40 AM"}
      </div>
      {draft?.notice ? (
        <div
          role="alert"
          data-office-notice
          className="my-1.5 rounded-lg border border-[#fbbf24]/35 bg-[#fbbf24]/[.08] px-2.5 py-[5px] text-[12.5px] font-bold text-[#fbbf24]"
        >
          {draft.notice}
        </div>
      ) : null}
      <div className="overflow-x-auto">
        <table className="border-collapse text-[13px]">
          <thead>
            <tr>
              {["", ...MEALS.map((m) => m.long), "Total", ...people.map((p) => mealHead(p, people))].map((h, i) => (
                <th key={`${i}|${h}`} className={cn(TD, "text-[11.5px] text-white/60")}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown ? (
              <tr data-office-row="guide">
                <td className={name}>
                  {confirm ? "Guide confirmed" : "Bus Manifest now"}
                  <small className={small}>
                    {confirm
                      ? `${confirm.by || "Guide"} · ${formatWhen(confirm.at)}${confirm.late ? " · Late" : ""}`
                      : "Guide has not confirmed"}
                  </small>
                </td>
                {numbers(shown.totals)}
                {people.map((p) => {
                  const hit = confirm ? mealOf(confirm.staff, p) : undefined;
                  return (
                    <td key={personKey(p)} className={TD}>
                      {hit ? mealName(hit.meal) : "—"}
                    </td>
                  );
                })}
              </tr>
            ) : null}
            {draft ? (
              <tr data-office-row="draft">
                <td className={name}>{confirm ? "Office change" : "Office numbers"}</td>
                {MEALS.map((m) => (
                  <td key={m.key} className={TD}>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={3}
                      data-office-num={m.key}
                      aria-label={`${m.long} count`}
                      value={draft.nums[m.key]}
                      disabled={saving}
                      onChange={(e) => change({ nums: { ...draft.nums, [m.key]: e.target.value } })}
                      className="w-[52px] rounded-md border border-white/30 bg-[#0f2238] px-1.5 py-[3px] text-center text-[#f8fafc]"
                    />
                  </td>
                ))}
                <td data-office-total className={cn(TD, "font-bold")}>
                  {draftNums.some((n) => n === null) ? "—" : draftNums.reduce<number>((a, n) => a + (n ?? 0), 0)}
                </td>
                {people.map((p) => {
                  const i = draft.staff.findIndex((x) => personKey(x) === personKey(p));
                  return (
                    <td key={personKey(p)} className={TD}>
                      {i < 0 ? (
                        "—"
                      ) : (
                        <SelectMenu
                          aria-label={`Meal for ${p.name}`}
                          data-office-meal={i}
                          tone="dark"
                          value={draft.staff[i].meal ?? ""}
                          disabled={saving}
                          options={MEAL_OPTIONS}
                          onChange={(v) =>
                            change({
                              staff: draft.staff.map((x, k) =>
                                k === i ? { ...x, meal: (v || null) as LunchMeal | null } : x,
                              ),
                            })
                          }
                          className="min-w-[96px] rounded-md border border-white/30 bg-[#0f2238] px-2 py-0 text-[13px] text-[#f8fafc]"
                        />
                      )}
                    </td>
                  );
                })}
              </tr>
            ) : null}
            {edit && (!draft || draft.notice) ? (
              <tr data-office-row="saved">
                <td className={name}>
                  {confirm ? "Changed" : "Entered"} by {edit.by || "the office"}
                  <small className={small}>{formatWhenFull(edit.at)}</small>
                </td>
                {numbers(edit.totals)}
                {people.map((p) => {
                  const hit = mealOf(edit.staff, p);
                  return (
                    <td key={personKey(p)} className={TD}>
                      {hit ? mealName(hit.meal) : "—"}
                    </td>
                  );
                })}
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px]">
        {draft ? (
          <>
            <button type="button" data-office-save disabled={saving} onClick={() => void save()} className={LUNCH_SAVE}>
              {saving ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              data-office-cancel
              disabled={saving}
              onClick={() => {
                setDraft(null);
                setError("");
              }}
              className={WHITE}
            >
              Cancel
            </button>
            {error ? (
              <span role="alert" data-office-error className="text-[#f87171]">
                Not saved: {error}
              </span>
            ) : (
              <span className="text-white/60">Not saved yet</span>
            )}
          </>
        ) : (
          <>
            {fields.can_office_edit ? (
              <button type="button" data-office-edit onClick={start} className={WHITE}>
                {confirm || edit ? "Change" : "Enter numbers"}
              </button>
            ) : null}
            {saved ? (
              <span data-office-saved className="font-bold text-[#4ade80]">
                Saved
              </span>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
