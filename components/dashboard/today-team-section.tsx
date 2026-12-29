"use client";

import { useEffect, useState, type ReactNode } from "react";

import {
  personDotColor,
  shiftCardClass,
  TIME_OFF_LABEL,
} from "@/components/schedule/config";
import { describeError, isStatus } from "@/lib/api-errors";
import { fetchCurrentUser } from "@/lib/auth-api";
import { laToday, weekStartYmd } from "@/lib/la-date";
import { formatClock } from "@/lib/schedule-time";
import {
  fetchTeamPeople,
  personName,
  type TeamPerson,
} from "@/lib/team-messages-api";
import { cn } from "@/lib/utils";
import type { ScheduleEmployee, ScheduleWeek } from "@/types";

import {
  loadGroupWeeks,
  loadScheduleGroups,
  notPublishedLine,
  type GroupWeeks,
  type ScheduleGroup,
  type ScheduleGroups,
} from "./schedule-groups";
import { GroupHeading } from "./schedule-section";
import { TeamMessageDialog } from "./team-message-dialog";
import { setVisibleInterval } from "@/lib/visible-poll";

/** 在线名单多久重拉一次。 */
const PEOPLE_POLL_MS = 60_000;

type State =
  | { kind: "loading" }
  | { kind: "hidden" }
  | { kind: "error"; message: string }
  | {
      kind: "ready";
      /** G411：按组（自己那组在前）；名单已滤掉不在职 / is_test、按名字排。 */
      groups: ScheduleGroups;
      /** 每组这一周（只含这组的班）；没发布 = null。 */
      weeks: GroupWeeks;
      meName: string | null;
    };

/**
 * Today's team（Annie 2026-10-24「可以只显示今日，整周的放在页面最下面」，样子照 K2 样稿的 s-team）：
 * 今天谁上什么班，每人一行：名字 + 班次（Open / Mid / Close，带时间）；今天没排班的人写 Off，有休假写 PTO / Sick / Personal。
 * 整行宽，放在任务框和 Daily Operation Report 之间（05 2026-10-25 定）；「Full week ↗」滚到页面最底部的整周排班块。
 * 只读已发布的周；排班接口 403 / 404 时整块不画（同 ScheduleSection）。
 */
export function TodayTeamSection({
  onUnauthorized,
  staffSwitch,
  hiddenFromStaff,
  messaging,
}: {
  onUnauthorized: () => void;
  /** Super Admin 的「员工可见」开关（新板块默认只 Super Admin 可见，Annie 2026-10-25）；其他人不传。 */
  staffSwitch?: React.ReactNode;
  /** 还没放给员工（Super Admin 才看得到）：黄色虚线框，同 DOR。 */
  hiddenFromStaff?: boolean;
  /**
   * 在线同事 + 点名字发站内消息（Annie 2026-10-30「两件都动手」；新功能，开关 team_messages_direct 默认只 Super Admin）。
   * 不传 = 对我关着：照旧只列排班的人，名字不能点。
   */
  messaging?: { staffSwitch?: ReactNode; hiddenFromStaff?: boolean };
}) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [people, setPeople] = useState<TeamPerson[] | null>(null);
  const [writeTo, setWriteTo] = useState<TeamPerson | null>(null);
  const messagingOn = !!messaging;

  // 在线名单：Team 页的员工账号（不只排班的人），30 分钟内有操作算在线；接口没上 / 403 时安静地不出这一组。
  useEffect(() => {
    if (!messagingOn) return;
    const controller = new AbortController();
    const load = () =>
      fetchTeamPeople(controller.signal)
        .then(setPeople)
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          if (isStatus(error, 401)) onUnauthorized();
          else setPeople(null);
        });
    void load();
    const stopPoll = setVisibleInterval(() => void load(), PEOPLE_POLL_MS);
    return () => {
      controller.abort();
      stopPoll();
    };
  }, [messagingOn, onUnauthorized]);
  const [reloadKey, setReloadKey] = useState(0);
  const [today] = useState(() => laToday());

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setState({ kind: "loading" });
    (async () => {
      try {
        // G411：按组读（schedule-groups.ts，和整周 Schedule 共用一份）。草稿当「还没发布」，按组判断。
        // 旧后端（不分组）读周 403 时照以前整块不画（forbidden: "throw"）。
        const [me, groups] = await Promise.all([
          fetchCurrentUser(signal),
          loadScheduleGroups(signal),
        ]);
        const weeks = await loadGroupWeeks(
          groups,
          weekStartYmd(today),
          signal,
          "throw",
        );
        if (signal.aborted) return;
        setState({
          kind: "ready",
          groups,
          weeks,
          meName: me.display_name?.trim().toLowerCase() ?? null,
        });
      } catch (error) {
        if (signal.aborted) return;
        if (isStatus(error, 401)) onUnauthorized();
        else if (isStatus(error, 403) || isStatus(error, 404))
          setState({ kind: "hidden" });
        else setState({ kind: "error", message: describeError(error) });
      }
    })();
    return () => controller.abort();
  }, [onUnauthorized, reloadKey, today]);

  if (state.kind === "hidden") return null;

  return (
    <section
      aria-label="Today's team"
      data-today-team
      data-staff-hidden={hiddenFromStaff || undefined}
      className={cn(
        "db-section mb-[18px] rounded-[16px] border p-[18px]",
        hiddenFromStaff
          ? "border-dashed border-[#fbbf24]/50"
          : "border-white/[.14]",
      )}
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="db-title text-[18px]">Today&apos;s team</h2>
        <span className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1">
          {staffSwitch}
          <button
            type="button"
            onClick={() =>
              document
                .querySelector("[data-dashboard-schedule]")
                ?.scrollIntoView({ behavior: "smooth", block: "start" })
            }
            className="cursor-pointer text-[12.5px] font-semibold text-[#38bdf8] hover:text-[#7dd3fc]"
          >
            Full week ↗
          </button>
        </span>
      </div>
      {/* 提示（Annie 2026-12-28「点击在线的名字可以发message给他」）：名单不含自己，没有别人在线 / 不能发消息时不出。 */}
      {messagingOn && people?.some((p) => p.online) ? (
        <p data-team-hint className="-mt-1 mb-2 text-[12px] text-white/60">
          <span className="max-sm:hidden">
            Click an online name to send a message.
          </span>
          <span className="sm:hidden">Tap an online name to message.</span>
        </p>
      ) : null}
      {state.kind === "loading" ? (
        <p className="text-[12.5px] text-white/60">Loading…</p>
      ) : state.kind === "error" ? (
        <p className="text-[12.5px] text-[#fca5a5]">
          Could not load today&apos;s team: {state.message}{" "}
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="cursor-pointer text-[#38bdf8] hover:underline"
          >
            Retry
          </button>
        </p>
      ) : (
        // G411 已定 1：按组分两段（自己那组在前）；只有一组时不出组名，同以前。
        state.groups.groups.map((g, i) => {
          const week = state.weeks.get(g.key) ?? null;
          return (
            <div key={g.key ?? "default"} data-team-group={g.key ?? undefined}>
              {state.groups.showHeadings ? (
                <GroupHeading group={g} first={i === 0} />
              ) : null}
              {week ? (
                <TeamRows
                  group={g}
                  week={week}
                  meName={state.meName}
                  today={today}
                  accounts={messagingOn ? people : null}
                  onPick={setWriteTo}
                />
              ) : (
                <p data-not-published className="text-[13px] text-white/70">
                  {notPublishedLine(g, state.groups.showHeadings, "today")}
                </p>
              )}
            </div>
          );
        })
      )}
      {messagingOn && people ? (
        <OnlineNow
          people={people}
          scheduled={
            state.kind === "ready"
              ? // 上面列了行的人不重复（没发布的组没列行，照以前算进 Online now）。
                state.groups.groups.flatMap((g) =>
                  state.weeks.get(g.key) ? g.employees : [],
                )
              : []
          }
          staffSwitch={messaging?.staffSwitch}
          hiddenFromStaff={messaging?.hiddenFromStaff}
          onPick={setWriteTo}
        />
      ) : null}
      {writeTo ? (
        <TeamMessageDialog
          person={writeTo}
          onClose={() => setWriteTo(null)}
          onUnauthorized={onUnauthorized}
        />
      ) : null}
    </section>
  );
}

/** 排班表上的人按名字对上 Team 账号（排班员工和登录账号是两张表，只有名字一样）。 */
function matchPerson(
  name: string,
  people: readonly TeamPerson[] | null,
): TeamPerson | undefined {
  const key = name.trim().toLowerCase();
  return people?.find(
    (p) =>
      personName(p).toLowerCase() === key || p.username.toLowerCase() === key,
  );
}

/**
 * 排班的人下面一组「Online now」：登录了网站、不在上面排班名单里的其他员工（Annie「除了res，登录了网站的其他员工也在这里显示」
 * 「在线员工包括teams里的人」），按名字 A–Z，点名字发消息。
 */
function OnlineNow({
  people,
  scheduled,
  staffSwitch,
  hiddenFromStaff,
  onPick,
}: {
  people: TeamPerson[];
  scheduled: ScheduleEmployee[];
  staffSwitch?: ReactNode;
  hiddenFromStaff?: boolean;
  onPick: (p: TeamPerson) => void;
}) {
  const onScheduled = new Set(
    scheduled
      .map((e) => matchPerson(e.name, people)?.id)
      .filter((id): id is number => id != null),
  );
  const online = people
    .filter((p) => p.online && !onScheduled.has(p.id))
    .sort((a, b) => personName(a).localeCompare(personName(b), "en"));
  return (
    <div
      data-online-now
      data-staff-hidden={hiddenFromStaff || undefined}
      className={cn(
        "mt-3 border-t border-white/[.12] pt-2.5",
        hiddenFromStaff &&
          "rounded-[8px] border border-dashed border-[#fbbf24]/50 px-2 pb-1",
      )}
    >
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[12.5px] font-bold text-white/80">
          <span aria-hidden className="size-2 rounded-full bg-[#4ade80]" />
          Online now
        </h3>
        {staffSwitch}
      </div>
      {online.length === 0 ? (
        <p className="px-2 text-[12px] text-white/40">No one else is online.</p>
      ) : (
        <ul className="flex flex-col">
          {online.map((p) => (
            <li key={p.id} data-online-row={personName(p)}>
              <button
                type="button"
                onClick={() => onPick(p)}
                title={`Message ${personName(p)}`}
                className="w-full cursor-pointer rounded-[6px] px-2 py-[5px] text-left text-[13px] font-semibold text-white hover:bg-white/[.06]"
              >
                {personName(p)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TeamRows({
  group,
  week,
  meName,
  today,
  accounts,
  onPick,
}: {
  /** 这一组（名单、班次类型都是这组自己的）。 */
  group: ScheduleGroup;
  /** 这组这一周（已发布）。 */
  week: ScheduleWeek;
  meName: string | null;
  today: string;
  /** 在线名单（消息功能关着 / 读不到时 null：名字不能点）。 */
  accounts: TeamPerson[] | null;
  onPick: (p: TeamPerson) => void;
}) {
  const label = (key: string) =>
    group.settings.shift_types.find((t) => t.key === key)?.label ?? key;
  const slots = week.slots.filter((s) => s.date === today);
  // 今天上班的人在前（按上班时间），没排班的人在后；自己那一行淡蓝底（同排班块）。
  const firstStart = (id: number) =>
    slots
      .filter((s) => s.employee_id === id)
      .map((s) => s.start_time ?? "99:99")
      .sort()[0] ?? null;
  const people = [...group.employees].sort((a, b) => {
    const sa = firstStart(a.id);
    const sb = firstStart(b.id);
    if (sa && sb) return sa.localeCompare(sb);
    return sa ? -1 : sb ? 1 : 0;
  });

  return (
    <ul className="flex flex-col">
      {people.map((e) => {
        const mine = e.name.trim().toLowerCase() === meName;
        const account = mine ? undefined : matchPerson(e.name, accounts);
        const mySlots = slots.filter((s) => s.employee_id === e.id);
        const off = (week.time_off ?? []).find(
          (t) => t.employee_id === e.id && t.date === today,
        );
        return (
          <li
            key={e.id}
            data-team-row={e.name}
            className={cn(
              "flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-white/[.08] px-2 py-[7px] first:border-t-0",
              mine && "rounded-[6px] bg-sky-400/[.1]",
            )}
          >
            <span className="flex min-w-[140px] flex-1 items-center gap-[7px] text-[13.5px] font-semibold text-white">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: personDotColor(e.id) }}
              />
              {account ? (
                <button
                  type="button"
                  data-team-message={e.name}
                  onClick={() => onPick(account)}
                  title={`Message ${e.name}`}
                  className="cursor-pointer text-left font-semibold text-white underline-offset-2 hover:underline"
                >
                  {e.name}
                </button>
              ) : (
                e.name
              )}
              {account?.online ? (
                <span
                  data-team-online
                  title="Online now"
                  className="size-[7px] shrink-0 rounded-full bg-[#4ade80]"
                />
              ) : null}
            </span>
            {mySlots.length === 0 ? (
              <span
                data-team-off
                className="sched-glow min-w-[62px] rounded-[6px] border border-[rgba(250,204,21,.5)] bg-transparent px-2.5 py-px text-center text-[11.5px] font-bold text-[#fde68a] [--g:#facc15]"
              >
                {off ? (TIME_OFF_LABEL[off.kind] ?? "Off") : "Off"}
              </span>
            ) : (
              mySlots.map((s) => (
                <span
                  key={s.id}
                  data-team-shift={s.shift_type}
                  className={cn(
                    "flex items-baseline gap-2 rounded-[6px] border px-2.5 py-px text-[11.5px] font-bold",
                    shiftCardClass(s.shift_type),
                  )}
                >
                  {label(s.shift_type)}
                  <span className="font-mono text-[10.5px] font-semibold text-white">
                    {formatClock(s.start_time)} – {formatClock(s.end_time)}
                  </span>
                </span>
              ))
            )}
          </li>
        );
      })}
    </ul>
  );
}
