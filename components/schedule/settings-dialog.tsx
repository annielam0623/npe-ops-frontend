"use client";

import { useId, useRef, useState } from "react";

import {
  DARK_PRIMARY_BUTTON_CLASS,
  DARK_SECONDARY_BUTTON_CLASS,
} from "@/components/ui/buttons";
import { usePhoneInfo } from "@/components/ui/phone";
import { describeError } from "@/lib/api-errors";
import {
  createShiftType,
  fetchScheduleSettings,
  shiftTypeKeyFor,
  updateShiftType,
  updateWorkHours,
  updateWorkWindow,
} from "@/lib/schedule-api";
import { leaveErrorText } from "@/lib/schedule-leave-api";
import { renameScheduleSection } from "@/lib/schedule-sections-api";
import type { Rule } from "@/lib/schedule-engine";
import { formatClock } from "@/lib/schedule-time";
import {
  type DayHours,
  sameEveryDay,
  WEEKDAY_SHORT,
  weekDays,
  workHoursSummary,
} from "@/lib/schedule-work-hours";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { cn } from "@/lib/utils";
import type { ScheduleSettings, ScheduleWorkHours } from "@/types";

import type { DescribeContext } from "./rules";
import {
  PAGE_DIRTY_NOTE,
  rowChanges,
  rowsOf,
  type ShiftTypeRow,
  ShiftTypesEditor,
  sortOrders,
  timeCarryOf,
  unsavedShiftTypeParts,
  validateShiftTypes,
} from "./shift-types-editor";
import { TimePicker } from "./time-picker";

/** 「Dec 6–12」/「Nov 29–Dec 5」（同后端 _week_span_label）。 */
function weekSpan(weekStart: string): string {
  const d = new Date(`${weekStart}T00:00:00Z`);
  const e = new Date(d.getTime() + 6 * 86400000);
  const mon = (x: Date) =>
    x.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
  return mon(d) === mon(e)
    ? `${mon(d)} ${d.getUTCDate()}–${e.getUTCDate()}`
    : `${mon(d)} ${d.getUTCDate()}–${mon(e)} ${e.getUTCDate()}`;
}

/** 「A」「A and B」「A, B and C」。 */
function joinAnd(items: string[]): string {
  return items.length < 2
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** 能改的人没改时也照样看得到的那句：怎么要权限（Annie 2026-11-02「需要加一个可以edit的权限让我来Admin里勾选」）。 */
const ASK_PERMISSION =
  "You can view these. Ask a Super Admin for the “Settings: Schedule work window and shift types” permission to change them.";

/**
 * 排班页的设置集中一处（Annie 2026-11-02「所以两个edit，到底哪个管用」「可以集中在一起管各自不同的功能么」，
 * preview 97MgNcpw28p7W4DxXmpgrM 第 3 版「同意全部推荐。动手」）：Working hours、Shift types 两块
 * （Shift types 原来叫 Default shift times，置顶 85 起能新增 / 改名 / 停用 / 排序 / 选颜色，见 shift-types-editor.tsx），
 * 一个 Save（10-29 规矩：先暂存、按 Save 才存；有没存的改动时关窗先问）。
 * 能改照 Team 页的勾 settings.schedule（Super Admin 恒能改，后端保存接口本来就按这一项查）；没勾的排班人只读。
 * Working hours 按星期几（Annie 2026-11-02「可以选择一周的时间，也可以分别设置几天的时间不同」，⑦⑧⑨ A）：
 * 后端带了 work_hours 才出「Same every day / Different by day」两个选项和七行（No coverage needed、Copy Monday to all days）；
 * 旧后端没有就照旧一组时间、走 work-window 接口。
 */
export function ScheduleSettingsDialog({
  settings,
  canChange,
  rules,
  ruleCtx,
  onSaved,
  onClose,
  section,
  onRenamed,
  pageDirty = false,
}: {
  settings: ScheduleSettings;
  /**
   * G427 已定 ⑤：打开设置的那一页上还有没存的班。改默认时间会让后端改今天起的班、那几周版本号变，
   * 页面上的草稿下次 Save 会被 stale 拦下 ⇒ 这时改了时间的那一行不发，红字请先存 / 放弃排班上的改动。
   */
  pageDirty?: boolean;
  canChange: boolean;
  /**
   * G411（样稿 C7geTZhFNN3WRnE7rW4xaX ③，Annie 2026-12-04「G411 确认，动手」）：当前这一组。传了 ⇒ 标题带组名、最上面 Section name、
   * 工作时间 / 班次类型都读写这一组（?section=），Staff confirmation 写明两组共用。不传 = 今天的样子（旧后端 / 旧页面）。
   */
  section?: { key: string; label: string };
  /** 组名改好了（PUT /api/schedule/sections/{key} 成功）：切换键、标题跟着换。 */
  onRenamed?: (label: string) => void;
  /** 停用提醒用（还有开着的规则用这个班次类型）；读不到 = 不提醒。 */
  rules: Rule[] | null;
  ruleCtx: DescribeContext;
  onSaved: (settings: ScheduleSettings) => void;
  onClose: () => void;
}) {
  const titleId = useId();
  // Shift types（置顶 85）：停用的也列出来（能再勾回 Active），按后端顺序。
  const types = settings.shift_types;
  const activeTypes = types.filter((t) => t.is_active);
  // 后端还没带默认时间（旧版）时不出时间那两格。
  const hasDefaults = types.some((t) => t.default_start_time !== undefined);
  // 后端 shift_types 带 color 键（schedule_shift_types.color 上线）才能选颜色；没带 = 照 key 默认色，不给挑、不送。
  const colorSupported = types.some((t) => t.color !== undefined);
  // 后端带了 work_hours（v144）才能按天设。
  const byDaySupported = !!settings.work_hours;
  const savedDays = weekDays(settings);
  // G411：Same every day 表示不了 Off 的日子（Admin 组刚建好 7 天全 Off，后端仍可能回 same_every_day=true）⇒ 有 Off 的就按天显示，不然一打开就算「改过」。
  const savedSame = sameEveryDay(settings) && !savedDays.some((d) => d.off);
  const [start, setStart] = useState(settings.work_window.start_time);
  const [end, setEnd] = useState(settings.work_window.end_time);
  const [same, setSame] = useState(savedSame);
  const [days, setDays] = useState<DayHours[]>(savedDays);
  const [rows, setRows] = useState<ShiftTypeRow[]>(() => rowsOf(types));
  // G411 ③ Section name：跟这个弹窗的 Save 一起存（先选后存）；有 Settings: Schedule 才能改（同 canChange，后端也按 settings.schedule 查）。
  const [savedLabel, setSavedLabel] = useState(section?.label ?? "");
  const [label, setLabel] = useState(section?.label ?? "");
  const sectionKey = section?.key;
  const [errorIds, setErrorIds] = useState<Set<string>>(new Set());
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "saving" }
    | { kind: "saved"; done: string[]; unsent: string[] }
    | { kind: "error"; lines: string[]; done?: string[]; unsent?: string[] }
  >({ kind: "idle" });
  const [askClose, setAskClose] = useState(false);
  const pressedOnBackdropRef = useRef(false);
  const hoursInfo = usePhoneInfo("About working hours");
  const defaultsInfo = usePhoneInfo("About shift types");
  const confirmInfo = usePhoneInfo("About staff confirmation");

  /** 要存的那一份（按天设）：Same every day 时 7 天都是那一组、都不勾 No coverage needed。 */
  const draftHours = (): ScheduleWorkHours => ({
    same_every_day: same,
    days: (same
      ? days.map(() => ({ start_time: start, end_time: end, off: false }))
      : days
    ).map((d, weekday) => ({ weekday, ...d })),
  });
  const savedHours: ScheduleWorkHours = {
    same_every_day: savedSame,
    days: savedDays.map((d, weekday) => ({ weekday, ...d })),
  };
  const hoursDirty = byDaySupported
    ? JSON.stringify(draftHours()) !== JSON.stringify(savedHours)
    : start !== settings.work_window.start_time ||
      end !== settings.work_window.end_time;
  const setDay = (i: number, patch: Partial<DayHours>) =>
    setDays((cur) => cur.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const typeParts = unsavedShiftTypeParts(rows, types);
  const labelDirty = !!section && label.trim() !== savedLabel;
  const dirty = canChange && (labelDirty || hoursDirty || typeParts.length > 0);
  useLeaveGuard(dirty, "You have unsaved schedule settings.");

  const unsaved = [
    labelDirty ? "section name changed" : null,
    hoursDirty ? "working hours changed" : null,
    ...typeParts,
  ]
    .filter(Boolean)
    .join(", ");

  async function save(): Promise<boolean> {
    // 名字空着 / 重名 / 默认时间只填一个：页面上先挡，一样都不存。
    const invalid = validateShiftTypes(rows, types);
    if (labelDirty && !label.trim()) invalid.unshift(["section-name", "Section name can’t be empty."]);
    if (invalid.length) {
      setErrorIds(new Set(invalid.map(([id]) => id)));
      setState({ kind: "error", lines: invalid.map(([, l]) => l) });
      return false;
    }
    setErrorIds(new Set());
    setState({ kind: "saving" });
    const lines: string[] = [];
    let hoursOk = true;
    if (section && labelDirty) {
      try {
        const renamed = await renameScheduleSection(section.key, label.trim());
        setSavedLabel(renamed.label);
        setLabel(renamed.label);
        onRenamed?.(renamed.label);
      } catch (err) {
        lines.push(`Section name not saved — ${describeError(err)}`);
      }
    }
    if (hoursDirty) {
      try {
        if (byDaySupported) await updateWorkHours(draftHours(), sectionKey);
        else await updateWorkWindow({ start_time: start, end_time: end }, sectionKey);
      } catch (err) {
        hoursOk = false;
        lines.push(`Working hours not saved — ${describeError(err)}`);
      }
    }
    // 班次类型：改了的已有类型逐个 PUT（整行一起送），新加的逐个 POST；一个失败不挡别的，失败的留在弹窗里。
    const failedTypes = new Set<string>();
    const sorts = sortOrders(rows, types);
    const byKey = new Map(types.map((t) => [t.key, t]));
    // G411 契约 §3：Admin 组新建的 key 后端自动加「s<组 id>_」（Open → s2_open）。查重时把已有 key 去掉这个前缀也算进去，
    // 免得送 open、后端拼成已有的 s2_open 撞车。只用来起 key，不用前缀判断是哪一组。
    const taken = types.flatMap((t) => [t.key, t.key.replace(/^s\d+_/, "")]);
    // G427：改了默认时间、后端把今天起的班一起改了的结果（绿字逐个班次一行；已发布的周琥珀字提醒 Publish again）。
    const done: string[] = [];
    const unsentWeeks: string[] = [];
    for (const r of rows) {
      const saved = r.key ? byKey.get(r.key) : undefined;
      const sort = sorts.get(r.id) ?? 0;
      const input = {
        label: r.label.trim(),
        sort_order: sort,
        // 后端：两个都带时间 = 设置，两个都 null = 清除。
        default_start_time: r.start || null,
        default_end_time: r.end || null,
        // 后端还不存颜色时不带（2c 2026-11-04：存不住就不送，也不给挑）。
        ...(colorSupported ? { color: r.color } : {}),
      };
      if (saved) {
        const c = rowChanges(r, saved);
        if (
          !c.renamed &&
          !c.color &&
          !c.times &&
          !c.active &&
          sort === saved.sort_order
        )
          continue;
        const carry = timeCarryOf(r, saved);
        if (carry === "move" && pageDirty) {
          failedTypes.add(r.id);
          lines.push(`Shift type not saved — ${saved.label}: ${PAGE_DIRTY_NOTE}`);
          continue;
        }
        try {
          const res = await updateShiftType(
            saved.key,
            { ...input, is_active: r.active },
            sectionKey,
          );
          const moved = res?.carried;
          if (carry === "move" && moved) {
            const name = res.label || input.label;
            const n = moved.slots_updated;
            if (n > 0) {
              const at = `${formatClock(r.start)} – ${formatClock(r.end)}`;
              const weeks = moved.weeks.map((w) => weekSpan(w.week_start));
              done.push(
                `${name}: ${n} shift${n === 1 ? "" : "s"} from today on moved to ${at} (${weeks.join(", ")}).`,
              );
              for (const w of moved.weeks)
                if (w.status === "published") {
                  const label = weekSpan(w.week_start);
                  if (!unsentWeeks.includes(label)) unsentWeeks.push(label);
                }
            } else done.push(`${name}: no shifts from today on needed to move.`);
          }
        } catch (err) {
          failedTypes.add(r.id);
          // 409 rule_violation：后端原话下面逐条列违规（同 leaveErrorText，G382 Q4 A）；locked 是一句「谁正在改哪一周」。
          const [first, ...more] = leaveErrorText(err, describeError(err)).split("\n");
          lines.push(`Shift type not saved — ${saved.label}: ${first}`, ...more);
        }
        continue;
      }
      const key = shiftTypeKeyFor(input.label, taken);
      taken.push(key);
      try {
        const created = await createShiftType({ ...input, key }, sectionKey);
        // 新加时就不勾 Active 的：后端 POST 不收 is_active，建好再停用。
        // 用后端回的 key（Admin 组会加 s2_ 前缀，契约 §3），不用自己送的那个。
        if (!r.active)
          await updateShiftType(
            created?.key || key,
            { ...input, is_active: false },
            sectionKey,
          );
      } catch (err) {
        failedTypes.add(r.id);
        lines.push(
          `Shift type not saved — ${input.label}: ${describeError(err)}`,
        );
      }
    }
    let fresh: ScheduleSettings | null = null;
    try {
      fresh = await fetchScheduleSettings(undefined, sectionKey);
      onSaved(fresh);
    } catch (err) {
      lines.push(describeError(err));
    }
    // 存上的那几块跟着库里的值走；没存上的留在页面上，改了再按 Save。
    if (fresh) {
      if (hoursOk) {
        setStart(fresh.work_window.start_time);
        setEnd(fresh.work_window.end_time);
        setSame(sameEveryDay(fresh) && !weekDays(fresh).some((d) => d.off));
        setDays(weekDays(fresh));
      }
      const next = rowsOf(fresh.shift_types);
      if (failedTypes.size === 0) setRows(next);
      else {
        // 存上的跟着库里走；没存上的（含没建成的新类型）留在原位置，改了再按 Save。
        const freshById = new Map(next.map((r) => [r.id, r]));
        setRows((cur) => {
          const out = cur.flatMap((r) =>
            failedTypes.has(r.id)
              ? [r]
              : r.key && freshById.has(r.key)
                ? [freshById.get(r.key)!]
                : [],
          );
          // 这次新建成功的类型从库里补进来（它们在页面上是 new-N，库里有了 key）。
          for (const r of next)
            if (!out.some((x) => x.key === r.key)) out.push(r);
          return out;
        });
      }
    }
    const unsent = unsentWeeks.length
      ? [
          `${joinAnd(unsentWeeks)} ${unsentWeeks.length === 1 ? "is" : "are"} published: staff aren’t told until you press Publish again on ${unsentWeeks.length === 1 ? "that week" : "those weeks"}.`,
        ]
      : [];
    setState(
      lines.length
        ? { kind: "error", lines, done, unsent }
        : { kind: "saved", done, unsent },
    );
    return lines.length === 0;
  }

  function requestClose() {
    if (state.kind === "saving") return;
    if (dirty) setAskClose(true);
    else onClose();
  }

  const timeText = (
    s: string | null | undefined,
    e: string | null | undefined,
  ) => (s && e ? `${formatClock(s)} – ${formatClock(e)}` : "not set");

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 max-sm:items-stretch max-sm:p-0"
      onMouseDown={(event) => {
        pressedOnBackdropRef.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (
          pressedOnBackdropRef.current &&
          event.target === event.currentTarget
        )
          requestClose();
        pressedOnBackdropRef.current = false;
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-schedule-settings
        className="flex max-h-[90vh] w-full max-w-[640px] flex-col overflow-y-auto rounded-xl border border-white/10 bg-[#0d1b2e] p-5 text-white/90 shadow-[0_8px_40px_rgba(0,0,0,.45)] max-sm:max-h-none max-sm:rounded-none max-sm:p-3"
      >
        <div className="flex items-center justify-between gap-3 pb-2">
          <h2 id={titleId} className="text-[16px] font-semibold text-white">
            Schedule settings
            {section ? (
              <span data-settings-section-title> · {savedLabel || section.label}</span>
            ) : null}
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={requestClose}
            className="cursor-pointer px-1 text-[18px] leading-none text-white/60 hover:text-white"
          >
            ×
          </button>
        </div>

        {section ? (
          // G411 ③：组名（排班页、邮件、员工页上都用这个名字）。跟下面一起按 Save 存。
          <section data-settings-section-name className="border-t border-white/10 py-3">
            <h3 className="text-[13.5px] font-semibold text-white">Section name</h3>
            <p className="mt-0.5 mb-2 text-[12.5px] text-white/75">
              The name shown on the schedule, in emails and on staff pages.
            </p>
            {canChange ? (
              <input
                aria-label="Section name"
                data-section-name-input
                value={label}
                maxLength={60}
                onChange={(e) => {
                  setLabel(e.target.value);
                  if (state.kind === "error") setState({ kind: "idle" });
                }}
                className={cn(
                  "w-full max-w-[320px] rounded-[6px] border bg-[#0b1727] px-2 py-1 text-[13px] text-white",
                  errorIds.has("section-name") ? "border-red-400" : "border-white/20",
                )}
              />
            ) : (
              <p className="text-[13px] text-white/85">{savedLabel}</p>
            )}
          </section>
        ) : null}

        <section data-settings-hours className="border-t border-white/10 py-3">
          <h3 className="flex items-center gap-2 text-[13.5px] font-semibold text-white">
            Working hours {hoursInfo.button}
          </h3>
          <p
            className={cn(
              "mt-0.5 mb-2 text-[12.5px] text-white/75",
              hoursInfo.hide,
            )}
          >
            Gaps are checked inside these hours.
            {section && savedDays.every((d) => d.off) ? (
              // G411 ③：Admin 组刚建好时工作时间全是 Off（后端方案第 2 节），写清楚现在不查空档。
              <span data-settings-hours-all-off>
                {" "}
                All days are Off for this section until you set them, so no gaps are checked yet.
              </span>
            ) : null}
          </p>
          {canChange ? (
            <>
              {byDaySupported ? (
                <label className="my-1 flex cursor-pointer items-center gap-2 text-[12.5px] text-white/90">
                  <input
                    type="radio"
                    name="work-hours-mode"
                    data-hours-mode="same"
                    checked={same}
                    onChange={() => {
                      // 切回七天一样：用 Monday 那一组（preview：「All days will use …」）。
                      setStart(days[0].start_time);
                      setEnd(days[0].end_time);
                      setSame(true);
                    }}
                  />
                  Same every day
                </label>
              ) : null}
              {same || !byDaySupported ? (
                <div
                  className={cn(
                    "flex flex-wrap items-center gap-2 text-[13px]",
                    byDaySupported && "ml-6",
                  )}
                >
                  <TimePicker
                    ariaLabel="Working hours start"
                    value={start}
                    onChange={setStart}
                  />
                  <span className="text-white/60">–</span>
                  <TimePicker
                    ariaLabel="Working hours end"
                    value={end}
                    onChange={setEnd}
                  />
                  {byDaySupported && !savedSame && same ? (
                    <span className="text-[12px] text-[#fcd34d]">
                      All days will use {formatClock(start)} –{" "}
                      {formatClock(end)}.
                    </span>
                  ) : null}
                </div>
              ) : null}
              {byDaySupported ? (
                <label className="my-1 flex cursor-pointer items-center gap-2 text-[12.5px] text-white/90">
                  <input
                    type="radio"
                    name="work-hours-mode"
                    data-hours-mode="by-day"
                    checked={!same}
                    onChange={() => {
                      // 从七天一样切过来：七行先都填上那一组，再逐天改。
                      if (same)
                        setDays((cur) =>
                          cur.map((d) => ({
                            ...d,
                            start_time: start,
                            end_time: end,
                          })),
                        );
                      setSame(false);
                    }}
                  />
                  Different by day
                </label>
              ) : null}
              {byDaySupported && !same ? (
                <div className="ml-6">
                  <div className="grid grid-cols-[40px_auto_auto_auto_1fr] items-center gap-x-2 gap-y-1.5 text-[13px] max-sm:grid-cols-[34px_auto_auto_auto]">
                    {days.map((d, i) => (
                      <div key={i} className="contents" data-work-day={i}>
                        <span className="font-semibold text-white/90">
                          {WEEKDAY_SHORT[i]}
                        </span>
                        <TimePicker
                          ariaLabel={`${WEEKDAY_SHORT[i]} start`}
                          value={d.start_time}
                          onChange={(v) => setDay(i, { start_time: v })}
                        />
                        <span className="text-white/60">–</span>
                        <TimePicker
                          ariaLabel={`${WEEKDAY_SHORT[i]} end`}
                          value={d.end_time}
                          onChange={(v) => setDay(i, { end_time: v })}
                        />
                        <label className="flex cursor-pointer items-center gap-1.5 text-[11.5px] text-white/65 max-sm:col-span-4 max-sm:mb-1">
                          <input
                            type="checkbox"
                            data-day-off={i}
                            checked={d.off}
                            onChange={(e) =>
                              setDay(i, { off: e.target.checked })
                            }
                          />
                          No coverage needed
                        </label>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    data-copy-monday
                    onClick={() =>
                      setDays((cur) =>
                        cur.map((d) => ({
                          ...d,
                          start_time: cur[0].start_time,
                          end_time: cur[0].end_time,
                        })),
                      )
                    }
                    className={cn(
                      DARK_SECONDARY_BUTTON_CLASS,
                      "mt-2 px-2 py-0.5 text-[11.5px]",
                    )}
                  >
                    Copy Monday to all days
                  </button>
                </div>
              ) : null}
            </>
          ) : (
            <p className="text-[13px] text-white/85">
              {workHoursSummary(settings)}
            </p>
          )}
        </section>

        <section
          data-settings-defaults
          className="border-t border-white/10 py-3"
        >
          <h3 className="flex items-center gap-2 text-[13.5px] font-semibold text-white">
            Shift types {defaultsInfo.button}
          </h3>
          <div
            className={cn(
              "mt-0.5 mb-2 flex flex-col gap-1 text-[12.5px] text-white/75",
              defaultsInfo.hide,
            )}
          >
            <p>
              Default times pre-fill new shifts. Changing them also moves every
              shift of that type from today on to the new times, including
              shifts with their own time; past shifts stay. Untick Active to
              stop offering a shift type; shifts already scheduled keep it.
            </p>
            {/* How to use 那段（置顶 85 Q5，2c 定放这里的说明里，不另加框）。 */}
            <p data-shift-types-help className="text-white/60">
              Shift types (Super Admin): open ⚙ Settings → Shift types. Click +
              Add shift type, type a name, pick a colour and, if you like,
              default times, then press Save. To rename a shift type, change its
              name and press Save; shifts already scheduled and your rules show
              the new name. To change a shift type’s time, change its default
              times and press Save: every shift of that type from today on moves
              to the new time, and past shifts stay as they were. In a published
              week, staff are not told until you press Publish again on that
              week. Untick Active to stop offering a shift type; shifts
              already scheduled keep it. Drag ⋮⋮ to change the order of the
              buttons in Add shift.
            </p>
          </div>
          {section && types.length === 0 ? (
            // G411 ③：Admin 组从零开始建班次类型，不替 Annie 预填。
            <p data-settings-no-shift-types className="mb-2 text-[12.5px] text-[#fcd34d]">
              No shift types in this section yet.{canChange ? " Click + Add shift type to make the first one (for example Office 9–5)." : ""}
            </p>
          ) : null}
          {canChange ? (
            <ShiftTypesEditor
              rows={rows}
              setRows={(update) => {
                setRows(update);
                // 页面上没过检查的红字：一改就收起，页脚回到黄字「Not saved yet」（后端的红字留到下次 Save）。
                if (errorIds.size) {
                  setErrorIds(new Set());
                  setState({ kind: "idle" });
                }
              }}
              types={types}
              showTimes={hasDefaults}
              canPickColor={colorSupported}
              rules={rules}
              ruleCtx={ruleCtx}
              errorIds={errorIds}
              pageDirty={pageDirty}
            />
          ) : (
            <p className="text-[13px] text-white/85">
              {activeTypes
                .map((t) =>
                  hasDefaults
                    ? `${t.label} ${timeText(t.default_start_time, t.default_end_time)}`
                    : t.label,
                )
                .join(" · ")}
            </p>
          )}
        </section>

        <section className="border-t border-white/10 py-3">
          <h3 className="flex items-center gap-2 text-[13.5px] font-semibold text-white">
            Staff confirmation {confirmInfo.button}
          </h3>
          <p
            className={cn(
              "mt-0.5 text-[12.5px] text-white/75",
              confirmInfo.hide,
            )}
          >
            {section ? (
              <span data-settings-confirm-shared>Shared by both sections. </span>
            ) : null}
            The Wednesday reminder and the staff confirm page are turned on and
            off in Settings › Notifications.
          </p>
        </section>

        {askClose ? (
          <div
            data-settings-ask-close
            className="rounded-lg border border-white/20 bg-[#0b1727] p-3"
          >
            <p className="mb-2 text-[13px] text-white/85">
              You have unsaved changes in Schedule settings. Save them before
              closing?
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setAskClose(false)}
                className={DARK_SECONDARY_BUTTON_CLASS}
              >
                Keep editing
              </button>
              <button
                type="button"
                onClick={onClose}
                className={DARK_SECONDARY_BUTTON_CLASS}
              >
                Discard
              </button>
              <button
                type="button"
                onClick={async () => {
                  setAskClose(false);
                  if (await save()) onClose();
                }}
                className={DARK_PRIMARY_BUTTON_CLASS}
              >
                Save
              </button>
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
          <div className="min-w-0 flex-1 text-[12.5px]">
            {!canChange ? (
              <span className="text-white/55 italic">{ASK_PERMISSION}</span>
            ) : state.kind === "error" ? (
              <>
                <div role="alert" data-settings-error className="text-red-300">
                  {state.lines.map((l, i) => (
                    <div key={i}>{l}</div>
                  ))}
                </div>
                <CarriedLines done={state.done} unsent={state.unsent} />
              </>
            ) : dirty ? (
              <span data-settings-unsaved className="text-[#fcd34d]">
                Not saved yet: {unsaved}
              </span>
            ) : state.kind === "saved" ? (
              <>
                <div
                  data-settings-saved
                  className="font-semibold text-emerald-400"
                >
                  {state.done.length ? `Saved. ${state.done[0]}` : "Saved"}
                </div>
                <CarriedLines done={state.done.slice(1)} unsent={state.unsent} />
              </>
            ) : null}
          </div>
          {canChange ? (
            <>
              <button
                type="button"
                onClick={requestClose}
                disabled={state.kind === "saving"}
                className={DARK_SECONDARY_BUTTON_CLASS}
              >
                {dirty ? "Cancel" : "Close"}
              </button>
              <button
                type="button"
                data-settings-save
                onClick={() => void save()}
                disabled={!dirty || state.kind === "saving"}
                className={DARK_PRIMARY_BUTTON_CLASS}
              >
                {state.kind === "saving" ? "Saving…" : "Save"}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className={DARK_SECONDARY_BUTTON_CLASS}
            >
              Close
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** G427：存完的结果——班次改了几个班（绿）、哪几周已发布还没发出（琥珀，提醒 Publish again）。 */
function CarriedLines({ done, unsent }: { done?: string[]; unsent?: string[] }) {
  return (
    <>
      {(done ?? []).map((l, i) => (
        <div key={`d${i}`} data-settings-carried className="mt-0.5 font-semibold text-emerald-400">
          {l}
        </div>
      ))}
      {(unsent ?? []).map((l, i) => (
        <div key={`u${i}`} data-settings-unsent className="mt-0.5 text-[#fcd34d]">
          {l}
        </div>
      ))}
    </>
  );
}
