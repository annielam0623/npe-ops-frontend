"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { PhoneMore } from "@/components/ui/phone";
import { SelectMenu } from "@/components/ui/select-menu";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  confirmLunchBus,
  initialStaff,
  MEALS,
  mealTotal,
  ROLE_LABEL,
  ROLE_SHORT,
  type LunchBusRef,
} from "@/lib/dor-lunch-api";
import { useIsPhone } from "@/lib/phone";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { cn } from "@/lib/utils";
import type {
  LunchCounts3,
  LunchCrewConfirm,
  LunchExpected,
  LunchFinal,
  LunchMeal,
  LunchReceiptTotal,
  LunchStaffMeal,
  LunchStaffPerson,
  LunchStaffTotals,
  LunchTotals,
} from "@/types";

import { formatWhenFull } from "./config";

/**
 * G477 v1.4（后端 9d594e93）：详情改成两块并排（CountBlocks：Staff count / Guide count）+ Receipt check 小表（ReceiptCheckTable）。
 * 下面是 v1.3 的原说明（员工餐编辑照旧）——
 * G477 v1.3 DOR Lunch 详情（preview https://claude.ai/artifact/LBDQUQ7QB9o3qMs8S3qMBM 第 3 节，Annie 12-24
 * 「Q1 A，Q2 A，Q3 C，Q4 A」）：照 staff 现在用的模板分两块——
 * - Guest meals (charged)：Bus Manifest / Final confirmed / + Staff meals / Should be on receipt / Receipt（红格照后端 mismatch，
 *   Q2 A 每种严格相等）/ For reference（Ordered guests only，Q4 A）；
 * - Staff meals (no charge)：一人一行 Name · Role · Meal（口味可选，空 = 「—」，Annie 12-26「不需要登记picked」）· Remove；灰绿 + Add staff meal 先加在页面上，
 *   按蓝色 Confirm 才存（先选后存）；有没存的改动离开页面要问。Q1 A：只在这里改，导游页不变。
 * 名字照文字显示（React 转义，不用 dangerouslySetInnerHTML；后端 SA-3）。
 */

/** 不带 whitespace：cn 不合并类名，nowrap 和 normal 同时写时谁生效看 CSS 顺序（手机上那句说明会撑出表外）。 */
const TD_BASE =
  "border border-white/[.14] px-3 py-1 text-center max-sm:px-1.5";
const TD = cn(TD_BASE, "whitespace-nowrap");
const TD_NAME = cn(TD, "text-left font-bold");
const BAD = "bg-[#f87171]/25 font-extrabold text-[#fecaca]";
export const LUNCH_SAVE =
  "rounded-[9px] border border-[#3b82f6] bg-[#3b82f6] px-3.5 py-[5px] text-[12.5px] font-bold text-white hover:bg-[#2f76e8] disabled:cursor-not-allowed disabled:opacity-45";
/** 添加键：灰绿 #6b8e74 白字（只加在页面上，还要按 Confirm 才存；CLAUDE.md「添加键用灰绿」）。 */
const ADD =
  "rounded-[9px] border border-[#6b8e74] bg-[#6b8e74] px-2.5 py-[3px] text-[12px] font-bold text-white hover:brightness-110 disabled:opacity-45";
export const LUNCH_LAB =
  "text-[11px] font-bold tracking-[.06em] text-white/45 uppercase";
const HINT =
  "rounded-lg border border-[#fbbf24]/35 bg-[#fbbf24]/[.08] px-2.5 py-[5px] text-[12px] text-[#fbbf24]";
const TEAL = "text-[#5eead4]";

type Col = "pax" | "total" | LunchMeal;
const COLS: { key: Col; long: string; short: string }[] = [
  { key: "pax", long: "Pax", short: "Pax" },
  { key: "total", long: "Total", short: "Total" },
  ...MEALS.map((m) => ({ key: m.key as Col, long: m.long, short: m.short })),
];

/** 一行的数：Receipt 没有人数（pax null ⇒ —）。 */
type RowNums = LunchCounts3 & { pax: number | null; total?: number };

function cellOf(t: RowNums, key: Col): number | null {
  if (key === "total") return t.total ?? mealTotal(t);
  return t[key];
}

/** 每块的小字：Staff · Annie Zhou · Dec 24, 1:05 PM（旧的 Bus Manifest Submit role = null ⇒ 只写谁 · 几点）。 */
const ROLE_WORD: Record<string, string> = {
  staff: "Staff",
  guide: "Guide",
  driver: "Driver",
};
export function finalStamp(f: LunchFinal): string {
  return [
    f.role ? (ROLE_WORD[f.role] ?? f.role) : "",
    f.by ?? "",
    formatWhenFull(f.at),
  ]
    .filter(Boolean)
    .join(" · ");
}

function NumRow({
  id,
  label,
  shortLabel,
  sub,
  nums,
  bad,
  className,
}: {
  id: string;
  label: string;
  shortLabel: string;
  sub?: string;
  nums: RowNums;
  bad?: Partial<Record<Col, boolean>>;
  className?: string;
}) {
  return (
    <tr data-lunch-row={id} className={className}>
      <td className={TD_NAME}>
        <span className="max-sm:hidden">{label}</span>
        <span className="sm:hidden">{shortLabel}</span>
        {sub ? (
          <span className="block max-w-[260px] text-[10.5px] font-normal whitespace-normal text-white/50 max-sm:hidden">
            {sub}
          </span>
        ) : null}
      </td>
      {COLS.map((c) => {
        const v = cellOf(nums, c.key);
        const isBad = !!bad?.[c.key];
        return (
          <td
            key={c.key}
            data-col={c.key}
            data-bad={isBad ? "" : undefined}
            className={cn(
              TD,
              v === null && "text-white/45",
              isBad && BAD,
              // 手机：客人小表不出 Total（preview 第 5 节）。
              c.key === "total" && "max-sm:hidden",
            )}
          >
            {v === null ? "—" : v}
          </td>
        );
      })}
    </tr>
  );
}

function NoteRow({
  id,
  label,
  shortLabel,
  text,
  amber = false,
}: {
  id: string;
  label: string;
  shortLabel: string;
  text: string;
  amber?: boolean;
}) {
  return (
    <tr data-lunch-row={id}>
      <td className={TD_NAME}>
        <span className="max-sm:hidden">{label}</span>
        <span className="sm:hidden">{shortLabel}</span>
      </td>
      <td
        colSpan={5}
        data-lunch-note={id}
        className={cn(
          TD_BASE,
          "text-left whitespace-normal max-sm:hidden",
          amber ? "text-[#fbbf24]" : "text-white/45",
        )}
      >
        {text}
      </td>
      {/* 手机少一列 Total：同一句占 4 格。 */}
      <td
        colSpan={4}
        className={cn(
          TD_BASE,
          "text-left whitespace-normal sm:hidden",
          amber ? "text-[#fbbf24]" : "text-white/45",
        )}
      >
        {text}
      </td>
    </tr>
  );
}

/** 「For reference」那一格小标题（下面接 Ordered 等参考行）。 */
export function ReferenceSep() {
  return (
    <tr data-lunch-sep>
      <td
        colSpan={6}
        className="px-0 pt-1.5 pb-0.5 text-left text-[11px] font-bold text-white/45"
      >
        For reference
      </td>
    </tr>
  );
}

function TableHead() {
  return (
    <thead>
      <tr>
        <th className={cn(TD, "text-[11.5px] text-white/60")} />
        {COLS.map((c) => (
          <th
            key={c.key}
            className={cn(
              TD,
              "text-[11.5px] text-white/60",
              c.key === "total" && "max-sm:hidden",
            )}
          >
            <span className="max-sm:hidden">{c.long}</span>
            <span className="sm:hidden">{c.short}</span>
          </th>
        ))}
      </tr>
    </thead>
  );
}

const TABLE =
  "w-max min-w-[min(100%,480px)] border-collapse text-[13px] text-[#f8fafc] max-sm:w-full max-sm:min-w-0 max-sm:text-[12px]";

/**
 * G477 v1.4 Receipt check（charged）小表（后端 9d594e93，Q2「照建议」）：
 * Guest lunches（导游那一块；导游没确认 ⇒ Bus Manifest 现在的）+ Staff meals（staff 那一块）= Should be on receipt，再 Receipt。
 * Should be on receipt 只读后端算好的 expected（详情 compare.expected / lunch-day、lunch-range 每台车 expected，没小票也给；
 * 后端 ae352201 lunch_reports.receipt_expected，这条规则只在后端算一次）；expected = null（没有客人份数）⇒ 不出员工 / 该有的数两行。
 * 没点口味的员工数也读后端（compare.unpicked / bus.unpicked，跟 expected 并排）。
 * Receipt 红格只看后端 guide_vs_receipt.mismatch（每种）和 total_delta（合计）；两块（Staff / Guide count）不同不标红（Q3）。
 */
export function ReceiptCheckTable({
  busManifest,
  guide,
  staffTotals,
  expected,
  unpicked,
  receipt,
  receiptSub,
  mismatch,
  totalDelta,
  unread,
  reference,
  crew = null,
}: {
  busManifest: LunchTotals | null;
  guide: LunchFinal | null;
  /** G512：office 改过 ⇒ Guest lunches 用改后的；小字写数从哪来。 */
  crew?: LunchCrewConfirm | null;
  staffTotals: LunchStaffTotals | null;
  expected: LunchExpected | null;
  /** 没点口味的员工几人（后端 compare.unpicked / bus.unpicked，只进 total）。 */
  unpicked: number | null;
  receipt: LunchReceiptTotal | null;
  receiptSub: string;
  mismatch: Partial<Record<LunchMeal, boolean>> | null;
  totalDelta: number | null;
  unread: number;
  /** For reference 区的行（Ordered…）；没有就不出这一区。 */
  reference?: ReactNode;
}) {
  const st = staffTotals ?? {
    count: 0,
    turkey: 0,
    veggie: 0,
    beef: 0,
    unpicked: 0,
  };
  const guideTotals = guide?.totals ?? null;
  const office = crew?.office ?? null;
  const base = office
    ? {
        ...office.guests,
        pax: guideTotals?.pax ?? busManifest?.pax ?? mealTotal(office.guests),
      }
    : (guideTotals ?? busManifest);
  const officeWord = office
    ? `${crew?.guide ? "Changed" : "Entered"} by the office`
    : "";
  const picks = crew?.guide?.staff ?? [];
  const picked = picks.filter((p) => p.meal).length;
  // 每个人先用导游选的，没有再用 Staff meals 里填的（后端按人算，这里只写来源）。
  const staffFrom = office
    ? officeWord
    : !picked
      ? "Staff count"
      : picked === picks.length
        ? "Guide picks"
        : "Guide picks, then staff count";
  const exp = expected;
  const anyFlavor = unpicked ?? 0;
  const receiptBad: Partial<Record<Col, boolean>> = {
    ...(mismatch ?? {}),
    total: !!totalDelta,
  };
  return (
    <div className="max-w-full overflow-x-auto">
      <table data-lunch-table="v14" className={TABLE}>
        <TableHead />
        <tbody>
          {base ? (
            <NumRow
              id="guests"
              label="Guest lunches"
              shortLabel="Guests"
              sub={
                office
                  ? officeWord
                  : guideTotals
                  ? "Guide count"
                  : "Bus Manifest now · the guide has not confirmed"
              }
              nums={base}
            />
          ) : (
            <NoteRow
              id="guests"
              label="Guest lunches"
              shortLabel="Guests"
              text="This bus is no longer on the Bus Manifest."
            />
          )}
          {base && exp ? (
            <>
              <NumRow
                id="staff"
                label="+ Staff meals"
                shortLabel="+ Staff"
                sub={`${staffFrom} · no charge`}
                nums={{
                  pax: st.count,
                  total: st.count,
                  turkey: st.turkey,
                  veggie: st.veggie,
                  beef: st.beef,
                }}
                className={TEAL}
              />
              <NumRow
                id="expected"
                label="Should be on receipt"
                shortLabel="Should be"
                sub={
                  anyFlavor
                    ? "Guest lunches + staff meals · at least this many of each"
                    : "Guest lunches + staff meals"
                }
                nums={{ ...exp, pax: base.pax + st.count }}
                className="font-bold [&>td]:border-t-2 [&>td]:border-t-white/35"
              />
              {anyFlavor ? (
                <NoteRow
                  id="any-flavor"
                  label=""
                  shortLabel=""
                  text={`+${anyFlavor} staff meal${anyFlavor === 1 ? "" : "s"}, any flavor`}
                />
              ) : null}
            </>
          ) : null}
          {receipt ? (
            <NumRow
              id="receipt"
              label="Receipt"
              shortLabel="Receipt"
              sub={receiptSub}
              nums={{ ...receipt.totals, pax: null }}
              bad={receiptBad}
            />
          ) : (
            <NoteRow
              id="receipt"
              label="Receipt"
              shortLabel="Receipt"
              text={unread ? "No counts yet." : "No receipt yet."}
            />
          )}
          {reference ? (
            <>
              <ReferenceSep />
              {reference}
            </>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

/** 一块里那一行数（Pax / Total / T / V / RB）。 */
function BlockTotals({ id, totals }: { id: string; totals: LunchTotals }) {
  return (
    <div className="max-w-full overflow-x-auto">
      <table data-block-table={id} className={cn(TABLE, "min-w-0")}>
        <TableHead />
        <tbody>
          <NumRow id={`${id}-totals`} label="Guests" shortLabel="Guests" nums={totals} />
        </tbody>
      </table>
    </div>
  );
}

const CARD =
  "min-w-0 rounded-[10px] border border-white/[.14] bg-white/[.025] px-3 pt-2 pb-2.5";

/**
 * G477 v1.4 两块并排（Annie 12-25「一块是staff统计的，团出发前的，一块是导游上车之后统计的，两块就单独的」）：
 * 左 Staff count（谁 · 几点、客人份数、员工餐 + Confirm），右 Guide count（谁 · 几点、客人份数）。手机上上下叠。
 * 两块不同不标红、不写差多少（Q3「照建议」）。
 */
export function CountBlocks({
  busManifest,
  staffBlock,
  guideBlock,
  guideDidNotConfirm,
  noShowChanged,
  canConfirm,
  staffMeals,
  officeUsed = false,
  guideStampTail,
  guideMeals,
  guideOffice,
}: {
  busManifest: LunchTotals | null;
  staffBlock: LunchFinal | null;
  guideBlock: LunchFinal | null;
  /** 团那天过了导游一直没按（后端 guide_not_confirmed，只看导游那一块）。 */
  guideDidNotConfirm: boolean;
  /** 导游确认之后 Bus Manifest 上的 No show 变了（后端 no_show_changed，跟导游那一块比）。 */
  noShowChanged: boolean;
  canConfirm: boolean;
  /** 员工餐表 + Confirm（StaffMeals）。 */
  staffMeals: ReactNode;
  /** G512：office 5:40 AM 以后改 / 填过 ⇒ 这一块只看，按 Confirm 不会再改变任何合计。 */
  officeUsed?: boolean;
  /** G512（lunch-office.tsx）：导游小字后面的 Late / Locked、导游选的员工餐、office 5:40 AM 以后改数。 */
  guideStampTail?: ReactNode;
  guideMeals?: ReactNode;
  guideOffice?: ReactNode;
}) {
  return (
    <>
      <p data-bus-manifest-now className="m-0 text-[12px] text-white/60">
        {busManifest ? (
          <>
            <b className="text-white/80">Bus Manifest now:</b> {busManifest.pax}{" "}
            guests · {MEALS.map((m) => `${m.long} ${busManifest[m.key]}`).join(" · ")}{" "}
            (No show not counted)
          </>
        ) : (
          "This bus is no longer on the Bus Manifest."
        )}
      </p>
      <div
        data-count-blocks
        className="grid grid-cols-1 gap-2.5 min-[900px]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]"
      >
        <section data-count-block="staff" className={CARD}>
          <div className={LUNCH_LAB}>Staff count · before the tour</div>
          {staffBlock?.totals ? (
            <>
              <p data-block-stamp className="m-0 mb-1 text-[11.5px] text-white/60">
                {finalStamp(staffBlock)}
              </p>
              <BlockTotals id="staff" totals={staffBlock.totals} />
            </>
          ) : (
            <p data-block-empty className="m-0 mt-0.5 text-[12px] text-[#fbbf24]">
              {canConfirm
                ? "Not confirmed yet. Click Confirm."
                : "Not confirmed yet."}
            </p>
          )}
          {staffMeals}
          {officeUsed ? (
            <p data-office-used className="m-0 mt-2 text-[12px] text-white/60">
              The office numbers are used for this bus.
            </p>
          ) : null}
        </section>
        <section data-count-block="guide" className={CARD}>
          <div className={LUNCH_LAB}>Guide count · on the bus</div>
          {noShowChanged ? (
            <div data-lunch-hint className={cn(HINT, "my-1.5")}>
              No show changed after the guide confirmed.
            </div>
          ) : null}
          {guideBlock?.totals ? (
            <>
              <p data-block-stamp className="m-0 mb-1 text-[11.5px] text-white/60">
                {finalStamp(guideBlock)}
                {guideStampTail}
              </p>
              <BlockTotals id="guide" totals={guideBlock.totals} />
              {guideMeals ?? (
                <p className="m-0 mt-1 text-[11.5px] text-white/45">
                  Guest lunches only. Staff meals are in the staff count.
                </p>
              )}
            </>
          ) : (
            <p data-block-empty className="m-0 mt-0.5 text-[12px] text-[#fbbf24]">
              {guideDidNotConfirm
                ? "Guide did not confirm."
                : "Not confirmed yet. The guide confirms on the guide page once guests are on the bus."}
            </p>
          )}
          {guideOffice}
        </section>
      </div>
    </>
  );
}

/** For reference 区的一行（Ordered / Dispatch）：灰字。 */
export function ReferenceRow({
  id,
  label,
  sub,
  nums,
}: {
  id: string;
  label: string;
  sub?: string;
  nums: LunchTotals;
}) {
  return (
    <NumRow
      id={id}
      label={label}
      shortLabel={label}
      sub={sub}
      nums={nums}
      className="text-white/55 [&>td:first-child]:text-white/70"
    />
  );
}

export function ReferenceNote({
  id,
  label,
  text,
}: {
  id: string;
  label: string;
  text: string;
}) {
  return <NoteRow id={id} label={label} shortLabel={label} text={text} />;
}

// ── Staff meals 编辑 + Confirm ───────────────────────────────────────────

/** 刚确认过的车（换成有报告的那一版详情后，绿字「Confirmed」照样留着；1 分钟内）。 */
const recentConfirms = new Map<string, { final: LunchFinal; at: number }>();
function busKeyOf(b: LunchBusRef): string {
  return `${b.date}|${b.manifest_id}|${b.bus_key}`;
}

interface DraftRow extends LunchStaffMeal {
  key: number;
  /** + Add staff meal 加的（名字手打）。 */
  added: boolean;
}

function same(a: LunchStaffMeal[], b: LunchStaffMeal[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (p, i) =>
        p.name.trim() === b[i].name.trim() &&
        p.role === b[i].role &&
        (p.meal ?? null) === (b[i].meal ?? null),
    )
  );
}

const MEAL_OPTIONS = [
  { value: "", label: "—" },
  ...MEALS.map((m) => ({ value: m.key, label: m.long })),
];
const MEAL_OPTIONS_PHONE = [
  { value: "", label: "—" },
  ...MEALS.map((m) => ({ value: m.key, label: m.long })),
];

/**
 * Staff meals (no charge) + Confirm（蓝，点了直接存）。
 * - 起点：确认定下的员工（staff_final），没确认 ⇒ 默认员工（staff_default）口味空。
 * - 下拉 / Remove / + Add staff meal 都只改页面上的；按 Confirm 才把 Bus Manifest 现在的数 + 这张表一起存（body staff）。
 * - 400 detail 照后端原话红字；成功绿字 Confirmed · 谁 · 几点。没有 report.edit（canConfirm = false）⇒ 只读，不出下拉 / Remove / Add / Confirm。
 */
export function StaffMeals({
  bus,
  staffDefault,
  staffFinal,
  confirmed,
  canConfirm,
  crewChanged,
  onConfirmed,
  onUnauthorized,
}: {
  bus: LunchBusRef;
  staffDefault: LunchStaffPerson[];
  staffFinal: LunchStaffMeal[] | null;
  /** staff 那一块确认过（Confirm 键写「Confirm again」）。 */
  confirmed: boolean;
  canConfirm: boolean;
  crewChanged: boolean;
  onConfirmed: () => void;
  onUnauthorized?: () => void;
}) {
  const phone = useIsPhone();
  const saved = initialStaff(staffFinal, staffDefault);
  const savedKey = JSON.stringify(saved);
  const nextKey = useRef(1);
  const toDraft = (list: LunchStaffMeal[]): DraftRow[] =>
    list.map((p) => ({ ...p, key: nextKey.current++, added: false }));
  const [draft, setDraft] = useState<DraftRow[]>(() => toDraft(saved));
  // 存好的变了（自己刚 Confirm 完重读回来，或别人改了）⇒ 从存好的重来。
  useEffect(() => {
    setDraft(toDraft(JSON.parse(savedKey) as LunchStaffMeal[]));
  }, [savedKey]);
  const [state, setState] = useState<"idle" | "saving" | "error">("idle");
  const [error, setError] = useState("");
  const [done, setDone] = useState<LunchFinal | null>(() => {
    const hit = recentConfirms.get(busKeyOf(bus));
    return hit && Date.now() - hit.at < 60_000 ? hit.final : null;
  });
  const dirty = canConfirm && !same(draft, saved);
  useLeaveGuard(
    dirty,
    "The staff meals you changed are not saved yet. Leave without saving them?",
  );

  function change(key: number, patch: Partial<DraftRow>) {
    setDraft((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    setDone(null);
    if (state === "error") setState("idle");
  }
  function remove(key: number) {
    setDraft((rows) => rows.filter((r) => r.key !== key));
    setDone(null);
  }
  function add() {
    setDraft((rows) => [
      ...rows,
      { key: nextKey.current++, name: "", role: "other", meal: null, added: true },
    ]);
    setDone(null);
  }

  async function confirm() {
    if (state === "saving") return;
    setState("saving");
    setError("");
    setDone(null);
    try {
      const out = await confirmLunchBus(
        bus,
        draft.map((r) => ({ name: r.name.trim(), role: r.role, meal: r.meal })),
      );
      recentConfirms.set(busKeyOf(bus), { final: out.staff_block, at: Date.now() });
      setDone(out.staff_block);
      setState("idle");
      onConfirmed();
    } catch (e) {
      if (isStatus(e, 401)) {
        onUnauthorized?.();
        return;
      }
      setError(describeError(e));
      setState("error");
    }
  }

  const busy = state === "saving";
  const hints: string[] = [];
  if (crewChanged)
    hints.push(
      "The driver or guide changed on Dispatch after the staff count was confirmed. Check the staff meals and click Confirm again.",
    );
  if (!staffDefault.length && !staffFinal)
    hints.push(
      "No driver or guide on Dispatch for this bus. Add a staff meal if someone eats.",
    );

  const mealSelect = (r: DraftRow) => (
    <SelectMenu
      aria-label={`Meal for ${r.name.trim() || "staff"}`}
      data-staff-meal={r.key}
      tone="dark"
      value={r.meal ?? ""}
      disabled={busy}
      options={phone ? MEAL_OPTIONS_PHONE : MEAL_OPTIONS}
      onChange={(v) => change(r.key, { meal: (v || null) as LunchMeal | null })}
      className={cn(
        "min-w-[96px] rounded-md border border-white/30 bg-[#0f2238] px-2 py-0 text-[13px] max-sm:min-w-0",
        "text-[#f8fafc]",
      )}
    />
  );
  const nameCell = (r: DraftRow) =>
    r.added && canConfirm ? (
      <input
        type="text"
        data-staff-name={r.key}
        aria-label="Staff name"
        placeholder="Name"
        maxLength={60}
        value={r.name}
        disabled={busy}
        onChange={(e) => change(r.key, { name: e.target.value })}
        className="w-[150px] rounded-md border border-white/30 bg-[#0f2238] px-2 py-0 text-[13px] text-[#f8fafc] [color-scheme:dark] placeholder:text-white/35 max-sm:w-[120px]"
      />
    ) : (
      <span className="[overflow-wrap:anywhere]">{r.name || "—"}</span>
    );
  const mealText = (r: DraftRow) =>
    r.meal ? (
      MEALS.find((m) => m.key === r.meal)?.long
    ) : (
      <span className="text-white/45">—</span>
    );
  const removeBtn = (r: DraftRow) => (
    <button
      type="button"
      data-staff-remove={r.key}
      disabled={busy}
      onClick={() => remove(r.key)}
      className="text-[12px] text-white/45 underline underline-offset-2 hover:text-white disabled:opacity-50"
    >
      Remove
    </button>
  );
  const addBtn = canConfirm ? (
    <button
      type="button"
      data-staff-add
      disabled={busy || draft.length >= 9}
      onClick={add}
      className={ADD}
    >
      {phone ? "+ Add" : "+ Add staff meal"}
    </button>
  ) : null;

  return (
    <div data-staff-meals className="mt-1">
      {hints.map((h) => (
        <div key={h} data-lunch-hint className={cn(HINT, "my-1.5")}>
          {h}
        </div>
      ))}
      <div className={cn(LUNCH_LAB, "mt-3 mb-1")}>
        {phone ? "Staff meals" : "Staff meals (no charge)"}
      </div>
      {draft.length === 0 ? (
        <p data-staff-empty className="m-0 text-[12.5px] text-white/45">
          No staff meals.
        </p>
      ) : phone ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {draft.map((r) => (
            <li
              key={r.key}
              data-staff-row={r.key}
              className="flex items-center justify-between gap-2 text-[12.5px]"
            >
              <span className="min-w-0">
                {nameCell(r)}{" "}
                <span className="text-white/45">· {ROLE_SHORT[r.role]}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                {canConfirm ? mealSelect(r) : mealText(r)}
                {canConfirm ? (
                  <PhoneMore label={`More for ${r.name || "staff"}`}>
                    {removeBtn(r)}
                  </PhoneMore>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="max-w-full overflow-x-auto">
          <table
            data-staff-table
            className="min-w-[min(100%,420px)] border-collapse text-[13px]"
          >
            <thead>
              <tr>
                {["Name", "Role", "Meal", ...(canConfirm ? [""] : [])].map(
                  (h, i) => (
                    <th
                      key={`${h}-${i}`}
                      className="border border-[#5eead4]/25 bg-[#5eead4]/[.06] px-2.5 py-[3px] text-left text-[11.5px] whitespace-nowrap text-white/60"
                    >
                      {h}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {draft.map((r) => (
                <tr key={r.key} data-staff-row={r.key}>
                  <td className="border border-[#5eead4]/25 px-2.5 py-[3px] text-left">
                    {nameCell(r)}
                  </td>
                  <td className="border border-[#5eead4]/25 px-2.5 py-[3px] text-left whitespace-nowrap">
                    {ROLE_LABEL[r.role]}
                  </td>
                  <td className="border border-[#5eead4]/25 px-2.5 py-[3px] text-left whitespace-nowrap">
                    {canConfirm ? mealSelect(r) : mealText(r)}
                  </td>
                  {canConfirm ? (
                    <td className="border border-[#5eead4]/25 px-2.5 py-[3px] text-left">
                      {removeBtn(r)}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {addBtn && !phone ? <div className="mt-1.5">{addBtn}</div> : null}
      {canConfirm ? (
        <div className="mt-2.5 mb-1 flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <button
            type="button"
            data-lunch-confirm
            disabled={busy}
            onClick={() => void confirm()}
            className={LUNCH_SAVE}
          >
            {busy ? "Saving…" : confirmed || done ? "Confirm again" : "Confirm"}
          </button>
          {phone ? addBtn : null}
          {state === "error" ? (
            <span
              role="alert"
              data-lunch-confirm-error
              className="text-[12px] break-words text-[#f87171]"
            >
              Not confirmed: {error}
            </span>
          ) : done ? (
            <span className="text-[12px]">
              <span data-lunch-confirmed className="text-[#4ade80]">
                Confirmed
              </span>
              <span className="text-white/60"> · {finalStamp(done)}</span>
            </span>
          ) : (
            <span className="text-[12px] text-white/60 max-sm:hidden">
              Saves the Bus Manifest guest counts and the staff meals as the staff count.
            </span>
          )}
          {dirty ? (
            <span data-staff-unsaved className="text-[12px] text-white/60">
              Not saved yet
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
