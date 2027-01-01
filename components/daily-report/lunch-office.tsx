"use client";

import { useEffect, useRef, useState } from "react";

import { SelectMenu } from "@/components/ui/select-menu";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  guideConfirmedConflict,
  MEALS,
  mealTotal,
  saveOfficeLunch,
  type LunchBusRef,
} from "@/lib/dor-lunch-api";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { cn } from "@/lib/utils";
import type {
  LunchCounts3,
  LunchCrewConfirm,
  LunchCrewPerson,
  LunchHistoryEntry,
  LunchMeal,
  LunchOfficeEdit,
} from "@/types";

import { guestLine, mealName, whenLabel } from "./lunch-count";
import { LUNCH_LAB, LUNCH_SAVE } from "./lunch-staff";

/**
 * G512 详情里 Guide count 那一块多出来的几样（样稿 docs/previews/crew-meal「点开 Details」）：
 * 导游选的员工餐（只读）、每次确认的记录、office 5:40 AM 以后改 / 填数（先改在页面上，按 Save 才存）。
 * 导游那一份一直留着；office 改的另存一份，并排看得到。能不能改、锁没锁、起始数都读后端。
 */

const TEAL_TD = "border border-[#5eead4]/25 px-[11px] py-1 text-left";

/** 接在导游小字后面：· Late · Locked / can change until 5:40 AM（旧导游页确认的没有锁，不写）。 */
export function GuideLockText({ crew, until }: { crew: LunchCrewConfirm | null; until: string }) {
  if (!crew?.guide) return null;
  return (
    <span data-guide-lock={crew.locked ? "locked" : "open"}>
      {crew.guide.late ? " · Late" : ""}
      {crew.locked ? (
        <>
          {" · "}
          <b className="text-[#fde68a]">Locked</b>
        </>
      ) : crew.guide.staff && until ? (
        ` · can change until ${until}`
      ) : null}
    </span>
  );
}

export function GuideMeals({ staff }: { staff: LunchCrewPerson[] }) {
  return (
    <div data-guide-meals className="mt-3">
      <div className={cn(LUNCH_LAB, "mb-1")}>Staff meals (no charge)</div>
      {staff.length ? (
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
              {staff.map((p, i) => (
                <tr key={`${i}|${p.name}`}>
                  <td className={cn(TEAL_TD, "[overflow-wrap:anywhere]")}>{p.name}</td>
                  <td className={TEAL_TD}>{p.role_label}</td>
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

export function GuideConfirmHistory({ history, tourDate }: { history: LunchHistoryEntry[]; tourDate: string }) {
  return (
    <div data-confirm-history className="mt-2 text-[12.5px]">
      <div className={LUNCH_LAB}>Guide confirm history</div>
      {history.length ? (
        history.map((x, i) => (
          <p key={`${i}|${x.at}`} className="m-0 my-[3px] [overflow-wrap:anywhere]">
            {whenLabel(x, tourDate)}
            {x.late ? " · Late" : ""} · {x.by} · {guestLine(x.guests)}
            {x.staff?.length ? ` · Staff: ${x.staff.map((p) => mealName(p.meal)).join(", ")}` : ""}
            {x.latest ? (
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
  staff: LunchCrewPerson[];
  /** 格子的起始数；跟它一样 = 没动过。 */
  start: LunchOfficeEdit["start"];
  /** 看过的那次导游确认；Save 时带给后端比对。 */
  guideAt: string | null;
  /** 409 带回来的：提示原话 + 导游那份新的数（详情重读回来之前先用它）。 */
  notice: string;
  crew: LunchCrewConfirm | null;
}

function draftFrom(edit: LunchOfficeEdit, notice = "", crew: LunchCrewConfirm | null = null): Draft {
  const g = edit.start.guests;
  return {
    nums: { turkey: String(g.turkey), veggie: String(g.veggie), beef: String(g.beef) },
    staff: edit.start.staff.map((p) => ({ ...p, meal: p.meal ?? null })),
    start: edit.start,
    guideAt: edit.guide_at,
    notice,
    crew,
  };
}

/**
 * 存的时候导游刚补了确认 ⇒ 这台车第一次有报告行，详情会换成报告卡、这一块重新挂上。
 * 卸下时把没存的先放这里，30 秒内重新挂上就接着填，不丢。
 */
const parked = new Map<string, { draft: Draft; at: number }>();
const recentSaves = new Map<string, number>();
const HOLD_MS = 30_000;
const SAVED_MS = 60_000;

const keyOf = (b: LunchBusRef) => `${b.date}|${b.manifest_id}|${b.bus_key}`;
const samePerson = (a: LunchCrewPerson, b: LunchCrewPerson) =>
  a.role === b.role && a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
const parse = (s: string): number | null => (/^\d{1,3}$/.test(s.trim()) ? Number(s.trim()) : null);

/** 列头：Guide meal / Driver meal / Driver Guide meal；同一个身份有两个人，或 office 加的人 ⇒ 写名字。 */
function mealHead(p: LunchCrewPerson, all: LunchCrewPerson[]): string {
  if (p.role === "other" || all.filter((x) => x.role === p.role).length > 1) return `${p.name} meal`;
  return p.role === "guide" ? "Guide meal" : `${p.role_label} meal`;
}

const TD = "border border-white/[.16] px-1.5 py-1 text-center";
const NAME_TD = cn(TD, "text-left font-bold");
const SMALL = "block text-[11.5px] font-normal text-white/60";
const WHITE =
  "rounded-[9px] border border-white/30 px-3.5 py-[5px] text-[12.5px] font-semibold text-white hover:bg-white/10 disabled:opacity-45";

export function OfficeCount({
  bus,
  crew: savedCrew,
  edit,
  busManifest,
  onSaved,
  onUnauthorized,
}: {
  bus: LunchBusRef;
  crew: LunchCrewConfirm | null;
  edit: LunchOfficeEdit | null;
  /** Bus Manifest 现在的数：导游没确认时上面那一行写它。 */
  busManifest: LunchCounts3 | null;
  /** 存好了 / 被挡下了：重读这台车。 */
  onSaved: () => void;
  onUnauthorized?: () => void;
}) {
  const id = keyOf(bus);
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

  const changed =
    !!draft &&
    (MEALS.some((m) => parse(draft.nums[m.key]) !== draft.start.guests[m.key]) ||
      draft.staff.some((p, i) => p.meal !== (draft.start.staff[i]?.meal ?? null)));
  useLeaveGuard(changed, "The lunch numbers you changed are not saved yet. Leave without saving them?");

  const crew = draft?.crew ?? savedCrew;
  const guide = crew?.guide ?? null;
  const office = crew?.office ?? null;
  const canChange = !!edit?.can_change;
  if (!canChange && !office && !draft) return null;

  // 一人一列：正在填的名单；没在填 ⇒ office 存的，再没有 ⇒ 导游确认的。导游那份多出来的人也留一列。
  const people = [...(draft?.staff ?? office?.staff ?? guide?.staff ?? [])];
  for (const p of guide?.staff ?? []) if (!people.some((x) => samePerson(x, p))) people.push(p);

  async function save() {
    if (!draft || saving) return;
    const guests = {} as LunchCounts3;
    for (const m of MEALS) {
      const n = parse(draft.nums[m.key]);
      if (n === null) {
        setError(`${m.long} must be a whole number from 0 to 999.`);
        return;
      }
      guests[m.key] = n;
    }
    // 已经有确认 / 改过的数、什么都没动 ⇒ 收起，不存一份一样的。没确认过的车照存（等于 office 填了 Bus Manifest 现在的数）。
    if (!changed && (guide || office)) {
      setDraft(null);
      setError("");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await saveOfficeLunch(bus, {
        guide_at: draft.guideAt,
        guests,
        staff: draft.staff.map((p) => ({ name: p.name, role: p.role, meal: p.meal })),
      });
      recentSaves.set(id, Date.now());
      draftRef.current = null;
      setDraft(null);
      setSaved(true);
      onSaved();
    } catch (e) {
      const conflict = guideConfirmedConflict(e);
      if (conflict) {
        // 导游刚补了确认：这次没存，格子换成导游的数，看过再按 Save。
        setDraft(draftFrom(conflict.office_edit, describeError(e), conflict.crew_confirm));
        onSaved();
      } else if (isStatus(e, 401)) onUnauthorized?.();
      else setError(describeError(e));
    } finally {
      setSaving(false);
    }
  }

  const edited = (patch: Partial<Draft>) => {
    setDraft((d) => (d ? { ...d, ...patch } : d));
    setError("");
  };
  const counts = (t: LunchCounts3) => (
    <>
      {MEALS.map((m) => (
        <td key={m.key} className={TD}>
          {t[m.key]}
        </td>
      ))}
      <td className={cn(TD, "font-bold")}>{mealTotal(t)}</td>
    </>
  );
  const picks = (staff: LunchCrewPerson[] | null) =>
    people.map((p, i) => {
      const hit = staff?.find((x) => samePerson(x, p));
      return (
        <td key={`${i}|${p.name}`} className={TD}>
          {hit ? mealName(hit.meal) : "—"}
        </td>
      );
    });
  const typed = draft ? MEALS.map((m) => parse(draft.nums[m.key])) : [];
  const options = [
    { value: "", label: "—" },
    ...(edit?.meal_options ?? []).map((m) => ({ value: m.key as string, label: m.label })),
  ];

  return (
    <div data-office-count className="mt-3">
      <div className={cn(LUNCH_LAB, "mb-1")}>
        {guide ? "Change" : "Office numbers"}
        {edit?.opens_label ? ` after ${edit.opens_label}` : ""}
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
        <table data-office-table className="border-collapse text-[13px]">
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
            {guide ? (
              <tr data-office-row="guide">
                <td className={NAME_TD}>
                  Guide confirmed
                  <small className={SMALL}>
                    {guide.by} · {whenLabel(guide, bus.date)}
                    {guide.late ? " · Late" : ""}
                  </small>
                </td>
                {counts(guide.guests)}
                {picks(guide.staff)}
              </tr>
            ) : busManifest ? (
              <tr data-office-row="manifest">
                <td className={NAME_TD}>
                  Bus Manifest now
                  <small className={SMALL}>Guide has not confirmed</small>
                </td>
                {counts(busManifest)}
                {picks(null)}
              </tr>
            ) : null}
            {draft ? (
              <tr data-office-row="draft">
                <td className={NAME_TD}>{guide ? "Office change" : "Office numbers"}</td>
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
                      onChange={(e) => edited({ nums: { ...draft.nums, [m.key]: e.target.value } })}
                      className="w-[52px] rounded-md border border-white/30 bg-[#0f2238] px-1.5 py-[3px] text-center text-[#f8fafc]"
                    />
                  </td>
                ))}
                <td data-office-total className={cn(TD, "font-bold")}>
                  {typed.some((n) => n === null) ? "—" : typed.reduce<number>((a, n) => a + (n ?? 0), 0)}
                </td>
                {people.map((p, i) =>
                  i < draft.staff.length ? (
                    <td key={`${i}|${p.name}`} className={TD}>
                      <SelectMenu
                        aria-label={`Meal for ${p.name}`}
                        data-office-meal={i}
                        tone="dark"
                        value={p.meal ?? ""}
                        disabled={saving}
                        options={options}
                        onChange={(v) =>
                          edited({
                            staff: draft.staff.map((x, k) =>
                              k === i ? { ...x, meal: (v || null) as LunchMeal | null } : x,
                            ),
                          })
                        }
                        className="min-w-[96px] rounded-md border border-white/30 bg-[#0f2238] px-2 py-0 text-[13px] text-[#f8fafc]"
                      />
                    </td>
                  ) : (
                    <td key={`${i}|${p.name}`} className={TD}>
                      —
                    </td>
                  ),
                )}
              </tr>
            ) : office ? (
              <tr data-office-row="saved">
                <td className={NAME_TD}>
                  {guide ? "Changed" : "Entered"} by {office.by}
                  <small className={SMALL}>{whenLabel(office, bus.date)}</small>
                </td>
                {counts(office.guests)}
                {picks(office.staff)}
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
            {canChange && edit ? (
              <button
                type="button"
                data-office-edit
                onClick={() => {
                  setSaved(false);
                  setError("");
                  setDraft(draftFrom(edit));
                }}
                className={WHITE}
              >
                {guide || office ? "Change" : "Enter numbers"}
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

/** CountBlocks 右边那一块要的三样，两种详情（有 / 没有报告行）共用。旧后端没有 crew_confirm ⇒ 跟以前一样。 */
export function guideExtras({
  bus,
  crew,
  edit,
  busManifest,
  onSaved,
  onUnauthorized,
}: Parameters<typeof OfficeCount>[0]) {
  return {
    guideStampTail: <GuideLockText crew={crew} until={edit?.opens_label ?? ""} />,
    guideMeals: crew?.guide?.staff ? <GuideMeals staff={crew.guide.staff} /> : undefined,
    guideOffice: (
      <OfficeCount
        bus={bus}
        crew={crew}
        edit={edit}
        busManifest={busManifest}
        onSaved={onSaved}
        onUnauthorized={onUnauthorized}
      />
    ),
  };
}
