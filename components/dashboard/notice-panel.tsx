"use client";

import { useState } from "react";

import { formatClock } from "@/components/tasks/config";
import { PageLink } from "@/components/ui/page-link";
import { describeError } from "@/lib/api-errors";
import { LA_TIME_ZONE, laToday } from "@/lib/la-date";
import type { ApiNotice } from "@/lib/notices-api";
import { MESSAGE_MAX, replyTeamMessage } from "@/lib/team-messages-api";
import { cn } from "@/lib/utils";
import type { DailyTask } from "@/types";

import type { BlockGate } from "./widget-gates";

/** 后端以后加的新类型没有专门的名字：标签写 Notice，其余按 title + body 通用显示。 */
const KIND_LABEL: Record<string, string> = {
  schedule_published: "Schedule published",
  schedule_changed: "Schedule changed",
  // 周三确认下周排班（Annie 2026-10-19）。
  schedule_confirm_request: "Confirm your schedule",
  schedule_confirm: "Confirm your schedule",
  operation_report: "Incident logged",
  // G361：登记 No show 发给当班的人（N5）；改期的新单上车 ⇒ 发给跟进人（Q10）。link 都是 /daily-report?id=N。
  no_show: "No show logged",
  no_show_ready: "No show ready to close",
  // DOR Lunch（后端 lunch_reports.notify_mismatch，preview F6w5dCa6nZ7LwWe8B51Mhg 第 3 节）：导游 Confirm 的合计跟 Dispatch 交的不同 ⇒
  // 发给当班的人；不红、有 Got it，link /daily-report?id=N，title / body 照后端原文。
  lunch_mismatch: "Lunch doesn't match",
  // 同事在 Today's team 点名字发来的站内消息（Annie 2026-10-30「两件都动手」）。
  message: "Message",
  // G297（Annie 2026-11-12「我们还是在notice里吧，同时发给当班的人」）：团确认因酒店空着没发，红色；
  // 点进去到那张订单（href = /orders/<单号>?tour_date=…），补好酒店发成功后后端自动标已读。
  pickup_missing: "Pickup location missing",
  // G446（Annie 2026-12-15「发notice，红框」、12-16「我还需要在notice里显示，红框」「不改不消」）：接客时间 Rezdy 和
  // Tour Tracking 对不上、团确认押着没发，红色；点进订单页（href 带 tour_date）选好、发出去后后端自动消。
  pickup_time_choice: "Pickup time needs a choice",
  // ★ Note @（Annie 2026-11-21 动手；后端合同 v1 第 4 点）：只站内、不发邮件，点进 Order details。
  mention: "Mention",
  // G380（Annie 2026-11-23 Q6–Q8）：Res team 当班的人收，点进 Main manifest 那一单（href 带 ?order=，勾上）；发出去后端自动消。
  unsent_order: "New order · not sent",
  // G491：Hoover Dam 8:30 自动发有没发出去的，发给当班的人；link 是 /dispatch?date=…&tab=send，能不能 Got it 看 can_got_it。
  hoover_not_sent: "Hoover Dam · not sent",
  // G398（后端 f085f208）：给排班的人的两种提醒，内容照后端 title + body。
  schedule_empty_week: "Empty schedule week",
  schedule_publish_reminder: "Publish next week",
};

/**
 * G398：给排班的人的两种提醒（周二空周、周五 Publish）要去管理排班的地方——Settings › Human Resource › Schedule 总览
 * （打开就把空周排好；Publish 也在那里）。后端 link 是 /schedule?week=（员工只读的四周页），这两种改指总览；其余照后端 link。
 */
const SCHEDULE_ADMIN_NOTICES = new Set([
  "schedule_empty_week",
  "schedule_publish_reminder",
]);
export function noticeHref(notice: ApiNotice): string | null {
  // Hoover Dam 没发出去：直接到 Send 页「Sent automatically」那一行（Annie 2027-01-01 看过样图）。
  if (notice.type === "hoover_not_sent" && notice.link?.includes("?"))
    return `${notice.link}&at=auto`;
  return SCHEDULE_ADMIN_NOTICES.has(notice.type)
    ? "/settings/hr?tab=schedule"
    : notice.link;
}

/** @ team 的那条：ref.to_team_name（@ 个人时 null）。 */
export function mentionTeamName(notice: ApiNotice): string | null {
  if (notice.type !== "mention") return null;
  const name = notice.ref?.to_team_name;
  return typeof name === "string" && name.trim() ? name.trim() : null;
}

const MENTION_SOURCE: Record<string, string> = {
  tracking: "Tracking",
  manifest: "Main manifest",
  order_details: "Order details",
  // 搬过来的旧 Main manifest Notes（preview 名单里写「Moved from old Notes」）。
  migrated: "old Notes",
};

/**
 * @ 的灰字（preview 第 3 节，Annie 同意；后端 ref 加 guest_name / tour_date / source）：
 * 「ZZ Test Guest A · Tour date 11/22/2026 · from Order details · Sent to your team X」，缺哪段不写哪段；一段都没有 ⇒ null。
 */
export function mentionDetailLine(notice: ApiNotice): string | null {
  if (notice.type !== "mention") return null;
  const ref: Record<string, unknown> = notice.ref ?? {};
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const guest = str(ref.guest_name);
  const date = str(ref.tour_date);
  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const source = str(ref.source);
  const team = mentionTeamName(notice);
  const parts = [
    guest,
    date ? `Tour date ${ymd ? `${ymd[2]}/${ymd[3]}/${ymd[1]}` : date}` : "",
    source ? `from ${MENTION_SOURCE[source] ?? source}` : "",
    team ? `Sent to your team ${team}` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/**
 * 发送类提醒（Annie 2026-12-04「把got it取消」「只有订单被发了以后才能从notice消掉」）：没有 Got it，
 * Mark all as read 也不碰，只靠后端发送成功后清（pickup_notice.py resolve / unsent_orders.py resolve_sent）。
 * 后端 G414（notice-send-wont-send-2026-12-04.md）每条带 can_got_it：false = 发送类（现在是 pickup_missing、
 * unsent_order、voice_resend、pickup_time_choice），按它判断，不写死类型。旧回包没有这个字段时退回下面的名单。
 */
const SEND_NOTICES = new Set([
  "unsent_order",
  "pickup_missing",
  "pickup_time_choice",
  "voice_resend",
]);
export function noticeIsSend(notice: ApiNotice): boolean {
  if (typeof notice.can_got_it === "boolean") return !notice.can_got_it;
  return SEND_NOTICES.has(notice.type);
}

/** 这条能不能用 Got it 关掉：有按钮要点的（B 期交接）和发送类都不能。 */
export function noticeCanGotIt(notice: ApiNotice): boolean {
  return notice.actions.length === 0 && !noticeIsSend(notice);
}

/** 要马上处理的类型：标签红字、卡片左边一条红边。 */
export function noticeUrgent(notice: ApiNotice): boolean {
  return (
    notice.type === "pickup_missing" || notice.type === "pickup_time_choice"
  );
}

const CLOCK = new Intl.DateTimeFormat("en-US", {
  timeZone: LA_TIME_ZONE,
  hour: "numeric",
  minute: "2-digit",
});
const MONTH_DAY = new Intl.DateTimeFormat("en-US", {
  timeZone: LA_TIME_ZONE,
  month: "short",
  day: "numeric",
});
const MONTH_DAY_YEAR = new Intl.DateTimeFormat("en-US", {
  timeZone: LA_TIME_ZONE,
  month: "short",
  day: "numeric",
  year: "numeric",
});

/**
 * 今天的写 "12:05 PM"；不是今天的写日期 "Oct 24, 9:50 AM"（Annie 2026-10-25「超过一天就要写日期了」，
 * 不再只写星期——一周以前的只写星期会被看成这周）；不是今年的再带年份。洛杉矶时间。
 */
export function formatNoticeWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const clock = CLOCK.format(date);
  const day = laToday(date);
  const today = laToday();
  if (day === today) return clock;
  const fmt =
    day.slice(0, 4) === today.slice(0, 4) ? MONTH_DAY : MONTH_DAY_YEAR;
  return `${fmt.format(date)}, ${clock}`;
}

const WEEK_DAY = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  weekday: "short",
  month: "short",
  day: "numeric",
});

/** Notice 对应的那一周（ref.week_start，没有就看链接里的 ?week=），写成「the week of Sun, Nov 1」。 */
function weekPhrase(notice: ApiNotice): string {
  const fromRef = notice.ref?.week_start;
  const ymd =
    typeof fromRef === "string"
      ? fromRef
      : (/[?&]week=(\d{4}-\d{2}-\d{2})/.exec(notice.link ?? "")?.[1] ?? null);
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return "this week";
  const [y, m, d] = ymd.split("-").map(Number);
  return `the week of ${WEEK_DAY.format(new Date(Date.UTC(y, m - 1, d)))}`;
}

/**
 * 卡片 / 历史里显示的标题和正文。排班类只写一句、不列逐条改动（Annie 2026-10-31「notice里不需要显示详情，
 * 这里只是给个提示你的schedule发布了，给个see my schedule的链接就好了」，preview https://claude.ai/artifact/8kzkHpbv4omcMjXo21FYzA ）：
 * 后端 body 里的明细（schedule_notices.py）不显示，排班页和邮件里照旧。主管收的「Schedule edited」显示成 published
 * （Annie：「第一条那个，应该是published」）。被拒那条只有一句结果、别的类型，照后端 title + body。
 */
export function noticeDisplay(notice: ApiNotice): {
  title: string;
  body: string;
} {
  const week = weekPhrase(notice);
  switch (notice.type) {
    case "schedule_published":
      return {
        title: notice.title,
        body: `Your schedule for ${week} has been published.`,
      };
    case "schedule_changed":
      if (notice.title.startsWith("Schedule edited"))
        return {
          title: notice.title.replace(/^Schedule edited/, "Schedule published"),
          body: `The schedule for ${week} has been published.`,
        };
      // Publish again 时第一次收到整周的人：标题「Your schedule — week of …」
      if (notice.title.startsWith("Your schedule —"))
        return {
          title: notice.title,
          body: `Your schedule for ${week} has been published.`,
        };
      return {
        title: notice.title,
        body: `Your schedule for ${week} has changed.`,
      };
    case "schedule_confirm_request":
    case "schedule_confirm":
      return {
        title: notice.title,
        body: `Please confirm your schedule for ${week}.`,
      };
    default:
      return { title: notice.title, body: notice.body };
  }
}

/** 卡片 / 历史里的类型标签。 */
export function noticeKindLabel(notice: ApiNotice): string {
  return KIND_LABEL[notice.type] ?? "Notice";
}

/** 通知的链接文字（排班去 /schedule，事故去报告页）。 */
export function noticeLinkLabel(notice: ApiNotice): string {
  return notice.type === "schedule_confirm_request" ||
    notice.type === "schedule_confirm"
    ? "Review my schedule →"
    : SCHEDULE_ADMIN_NOTICES.has(notice.type)
      ? "Open the schedule →"
      : notice.type.startsWith("schedule_")
        ? "See my schedule →"
        : notice.type === "operation_report" ||
            notice.type === "no_show" ||
            notice.type === "no_show_ready" ||
            notice.type === "lunch_mismatch"
          ? "Open report →"
          : notice.type === "pickup_missing" ||
              notice.type === "pickup_time_choice" ||
              notice.type === "mention"
            ? "Open order →"
            : notice.type === "unsent_order"
              ? "Open in Main manifest →"
              : notice.type === "hoover_not_sent"
                ? "Open Dispatch →"
                : "Open →";
}

/** 右上角「Check history」（白边框普通按钮，不是蓝色：蓝色只给提交键）。 */
export function CheckHistoryButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      data-check-history
      onClick={onClick}
      className="cursor-pointer rounded-[8px] border border-white/30 bg-white/[.04] px-2.5 py-[2px] text-[12.5px] font-semibold text-[#f8fafc] hover:border-white/55"
    >
      Check history
    </button>
  );
}

export type NoticeItem =
  | { type: "handover"; key: string; task: DailyTask }
  | { type: "schedule"; key: string; notice: ApiNotice };

/** 排序用的时间：交接取交出的时间（pass_over.at），排班通知取 created_at；读不到的排最后。 */
function itemTime(item: NoticeItem): number {
  const raw =
    item.type === "handover" ? item.task.pass_over?.at : item.notice.created_at;
  const ms = raw ? Date.parse(raw) : NaN;
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * 要显示的东西和顺序（Dashboard 的 Notice 和顶栏铃铛共用）：待接受的交接排第一（Annie 2026-10-25「交接排第一」），
 * 其后的通知按「最新在最前」（同日「notice消息的排序原则是最新在最前」）；交接之间也按交出时间最新在前。已读 / 未读不影响顺序。
 */
export function noticeItems(
  handovers: DailyTask[],
  schedule: ApiNotice[],
): NoticeItem[] {
  const byNewest = (a: NoticeItem, b: NoticeItem) => itemTime(b) - itemTime(a);
  return [
    ...handovers
      .map((task): NoticeItem => ({
        type: "handover",
        key: `h${task.id}`,
        task,
      }))
      .sort(byNewest),
    ...schedule
      .map((notice): NoticeItem => ({
        type: "schedule",
        key: `s${notice.id}`,
        notice,
      }))
      .sort(byNewest),
  ];
}

/** 一条的内容和键（外面的卡片由调用方画）：Dashboard 和铃铛同一套。 */
export function NoticeItemBody({
  item,
  acceptingId,
  onAccept,
  onGotIt,
}: {
  item: NoticeItem;
  acceptingId: number | null;
  onAccept: (task: DailyTask) => void;
  onGotIt: (notice: ApiNotice) => void;
}) {
  return item.type === "handover" ? (
    <HandoverRow
      task={item.task}
      accepting={acceptingId === item.task.id}
      disabled={acceptingId !== null}
      onAccept={() => onAccept(item.task)}
    />
  ) : (
    <ScheduleRow notice={item.notice} onGotIt={onGotIt} />
  );
}

/**
 * Dashboard 问候语下面的 Notice 面板（Annie 2026-10-19）：需要马上知道的事放在最上面，不用往下滚。
 * - 待接受的交接：直接在这里 Accept（只有 Accept，没有 Decline），接受后才进旁边 My tasks 的清单；
 * - 排班发布 / 改动：Got it 标已读（存服务端），Mark all as read 不碰交接。
 * 默认只放今天的通知 + 24 小时内待接受的交接（Annie 2026-10-25「默认都是显示今天的」「交接就是24小时内的」，
 * 由调用方筛好传进来）；以前的在右上角「Check history」里看。没有要看的写 "No new notices today."，不消失。
 */
export function NoticePanel({
  handovers,
  schedule,
  acceptingId,
  error,
  onAccept,
  onGotIt,
  onMarkAllRead,
  gate,
  onOpenHistory,
}: {
  handovers: DailyTask[];
  schedule: ApiNotice[];
  acceptingId: number | null;
  error: string;
  onAccept: (task: DailyTask) => void;
  onGotIt: (notice: ApiNotice) => void;
  onMarkAllRead: () => void;
  /** Super Admin 的「员工可见」开关（标题行右侧）；关着时虚线框。 */
  gate?: BlockGate;
  /** 通知接口可用时才有（404 = 后端没上线，没有历史可看）。 */
  onOpenHistory?: () => void;
}) {
  const items = noticeItems(handovers, schedule);

  if (items.length === 0) {
    return (
      <div
        aria-label="Notice"
        role="region"
        data-staff-hidden={gate?.hiddenFromStaff || undefined}
        className={cn(
          "db-section flex h-full flex-wrap items-center justify-between gap-2 rounded-[16px] border px-4 py-2.5 text-[12.5px] text-white/80",
          gate?.hiddenFromStaff
            ? "border-dashed border-[#fbbf24]/50"
            : "border-white/[.14]",
        )}
      >
        No new notices today.
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {gate?.staffSwitch}
          {onOpenHistory ? (
            <CheckHistoryButton onClick={onOpenHistory} />
          ) : null}
        </span>
      </div>
    );
  }

  return (
    <aside
      aria-label="Notice"
      data-own-border
      data-staff-hidden={gate?.hiddenFromStaff || undefined}
      className={cn(
        "db-section rounded-[16px] border border-[#fbbf24]/50 px-[18px] pt-4 pb-2 hover:border-[#fbbf24]/75",
        gate?.hiddenFromStaff && "border-dashed",
      )}
    >
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="db-title flex items-center gap-2 text-[18px]">
          <span
            aria-hidden
            className="size-2 rounded-full bg-[#dc3545] shadow-[0_0_0_3px_rgba(220,53,69,.3),0_0_12px_-1px_#dc3545]"
          />
          Notice
        </h2>
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] tabular-nums">
          {gate?.staffSwitch}
          <span>
            <span data-notice-count>{items.length} new</span>
            {/* 发送类 Mark all as read 清不掉：只剩发送类时不出这个键。 */}
            {schedule.some(noticeCanGotIt) ? (
              <>
                {" · "}
                <button
                  type="button"
                  onClick={onMarkAllRead}
                  className="cursor-pointer text-[12.5px] font-semibold text-[#38bdf8] hover:text-[#7dd3fc]"
                >
                  Mark all as read
                </button>
              </>
            ) : null}
          </span>
          {onOpenHistory ? (
            <CheckHistoryButton onClick={onOpenHistory} />
          ) : null}
        </span>
      </div>

      {error ? (
        <p role="alert" className="mb-1 text-[12.5px] text-[#f87171]">
          {error}
        </p>
      ) : null}

      {/* 横排（Annie 2026-10-24「notice还是横排吧，每条消息都独立一张卡，底部横条可以右移查看」）：
          每条通知一张独立的卡，卡宽固定（不被挤变形；大框内边距比以前多 6px，卡窄 1px，1440 宽照旧正好放下三张），并排成一行；多了，底部出现横向细滚动条，向右移动查看。 */}
      <ul
        data-notice-row
        className="flex [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,.3)_transparent] list-none gap-3 overflow-x-auto pb-2.5"
      >
        {items.map((item) => (
          <li
            key={item.key}
            data-notice-kind={item.type}
            data-notice-urgent={
              (item.type !== "handover" && noticeUrgent(item.notice)) ||
              undefined
            }
            className={cn(
              "grid w-[330px] shrink-0 grid-cols-[minmax(0,1fr)_auto] content-start gap-x-3 gap-y-[3px] rounded-xl border border-white/[.14] bg-white/[.03] px-3.5 py-3 deep:w-[329px]",
              item.type !== "handover" &&
                noticeUrgent(item.notice) &&
                "border-l-[3px] border-l-[#f87171]",
            )}
          >
            <NoticeItemBody
              item={item}
              acceptingId={acceptingId}
              onAccept={onAccept}
              onGotIt={onGotIt}
            />
          </li>
        ))}
      </ul>
    </aside>
  );
}

function Kind({
  children,
  urgent = false,
}: {
  children: string;
  urgent?: boolean;
}) {
  return (
    <p
      className={cn(
        "text-[10.5px] font-bold tracking-[.06em] uppercase",
        urgent ? "text-[#f87171]" : "text-[#fbbf24]",
      )}
    >
      {children}
    </p>
  );
}

function HandoverRow({
  task,
  accepting,
  disabled,
  onAccept,
}: {
  task: DailyTask;
  accepting: boolean;
  disabled: boolean;
  onAccept: () => void;
}) {
  const po = task.pass_over;
  return (
    <>
      <div className="min-w-0">
        <Kind>Handover · waiting for you</Kind>
        <p className="text-[13.5px] leading-[1.4] font-semibold">
          {po?.from_display_name ?? "Someone"} passed you &ldquo;{task.title}
          &rdquo;
        </p>
      </div>
      <span className="text-[11.5px] whitespace-nowrap tabular-nums">
        {po ? formatNoticeWhen(po.at) : ""}
      </span>
      <p className="col-span-1 text-[12.5px] leading-[1.55]">
        {po?.note ? <>&ldquo;{po.note}&rdquo; · </> : null}
        From {po?.from_display_name ?? "—"}
        {/* 交出人设的完成时间（G202 B2）；Accept 后按它排进 My tasks。 */}
        {po?.finish_by ? (
          <span data-finish-by> · Finish by {formatClock(po.finish_by)}</span>
        ) : null}
      </p>
      <div className="col-span-2 mt-0.5 flex items-center gap-3.5">
        <button
          type="button"
          onClick={onAccept}
          disabled={disabled}
          className="cursor-pointer rounded-md border border-[#fbbf24] bg-[#fbbf24] px-3.5 py-1 text-[12.5px] font-bold text-[#1a1203] hover:bg-[#f5b50f] disabled:cursor-default disabled:opacity-60"
        >
          {accepting ? "Accepting…" : "Accept"}
        </button>
      </div>
    </>
  );
}

function ScheduleRow({
  notice,
  onGotIt,
}: {
  notice: ApiNotice;
  onGotIt: (notice: ApiNotice) => void;
}) {
  if (notice.type === "message") {
    return <MessageRow notice={notice} onGotIt={onGotIt} />;
  }
  const shown = noticeDisplay(notice);
  const team = mentionTeamName(notice);
  return (
    <>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <Kind urgent={noticeUrgent(notice)}>{noticeKindLabel(notice)}</Kind>
          {team ? (
            <span
              data-notice-team
              className="rounded-[4px] bg-[#1e3a5f] px-1.5 text-[10.5px] font-bold text-[#cfe0f5]"
            >
              {team}
            </span>
          ) : null}
        </div>
        <p className="text-[13.5px] leading-[1.4] font-semibold">
          {shown.title}
        </p>
      </div>
      <span className="text-[11.5px] whitespace-nowrap tabular-nums">
        {formatNoticeWhen(notice.created_at)}
      </span>
      {shown.body ? (
        // body 是纯文本、行与行之间 \n：当文本显示，不当 HTML。
        <p className="col-span-2 text-[12.5px] leading-[1.55] whitespace-pre-line">
          {shown.body}
        </p>
      ) : null}
      {mentionDetailLine(notice) ? (
        <p
          data-mention-detail
          className="col-span-2 text-[11.5px] text-[#9fb0c4]"
        >
          {mentionDetailLine(notice)}
        </p>
      ) : null}
      <div className="col-span-2 mt-0.5 flex items-center gap-3.5">
        {noticeHref(notice) ? (
          <PageLink
            href={noticeHref(notice)!}
            className="text-[12.5px] font-semibold text-[#38bdf8] no-underline hover:text-[#7dd3fc]"
          >
            {noticeLinkLabel(notice)}
          </PageLink>
        ) : null}
        {/* 有按钮要点的（B 期交接）、发送类不能用 Got it 关掉。 */}
        {noticeCanGotIt(notice) ? (
          <button
            type="button"
            onClick={() => onGotIt(notice)}
            className="cursor-pointer rounded-md border border-white/10 px-2.5 py-[3px] text-[12px] font-semibold hover:border-white/35"
          >
            Got it
          </button>
        ) : null}
      </div>
    </>
  );
}

/**
 * 同事发来的站内消息：全文、Reply（站内回复，只写对方的 Notice，不发邮件——Annie「Q4 A 站内回复，不用邮件」）、Got it。
 * 后端的消息 id 在 ref.message_id（没有就用通知 id 也找不到，这时不出 Reply）。
 */
function MessageRow({
  notice,
  onGotIt,
}: {
  notice: ApiNotice;
  onGotIt: (notice: ApiNotice) => void;
}) {
  const messageId =
    typeof notice.ref?.message_id === "number" ? notice.ref.message_id : null;
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "sending" }
    | { kind: "sent" }
    | { kind: "error"; message: string }
  >({ kind: "idle" });

  async function send() {
    const body = text.trim();
    if (!body || messageId == null || state.kind === "sending") return;
    setState({ kind: "sending" });
    try {
      await replyTeamMessage(messageId, body);
      setState({ kind: "sent" });
      setText("");
      setOpen(false);
    } catch (err) {
      setState({ kind: "error", message: describeError(err) });
    }
  }

  return (
    <>
      <div className="min-w-0">
        <Kind>{noticeKindLabel(notice)}</Kind>
        <p className="text-[13.5px] leading-[1.4] font-semibold">
          {notice.title}
        </p>
      </div>
      <span className="text-[11.5px] whitespace-nowrap tabular-nums">
        {formatNoticeWhen(notice.created_at)}
      </span>
      {notice.body ? (
        <p
          data-message-body
          className="col-span-2 text-[12.5px] leading-[1.55] whitespace-pre-line"
        >
          {notice.body}
        </p>
      ) : null}
      {open ? (
        <div className="col-span-2 mt-1 flex flex-col gap-1.5">
          <textarea
            aria-label="Reply"
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, MESSAGE_MAX))}
            rows={3}
            disabled={state.kind === "sending"}
            placeholder="Write a reply…"
            className="block w-full resize-none rounded-lg border border-white/15 bg-white/[.04] px-2.5 py-1.5 text-[12.5px] text-white outline-none focus:border-[#185FA5]"
          />
        </div>
      ) : null}
      {state.kind === "sent" ? (
        <p
          role="status"
          className="col-span-2 text-[12px] font-semibold text-[#4ade80]"
        >
          ✓ Reply sent.
        </p>
      ) : state.kind === "error" ? (
        <p role="alert" className="col-span-2 text-[12px] text-[#f87171]">
          Not sent — {state.message}
        </p>
      ) : null}
      <div className="col-span-2 mt-0.5 flex items-center gap-3.5">
        {messageId != null ? (
          open ? (
            <>
              <button
                type="button"
                onClick={() => void send()}
                disabled={!text.trim() || state.kind === "sending"}
                className="cursor-pointer rounded-md border border-[#3b82f6] bg-[#3b82f6] px-3 py-[3px] text-[12px] font-semibold text-white hover:bg-[#2f76e8] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {state.kind === "sending" ? "Sending…" : "Send"}
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                disabled={state.kind === "sending"}
                className="cursor-pointer text-[12px] font-semibold text-white/60 hover:text-white"
              >
                Cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => {
                setOpen(true);
                setState({ kind: "idle" });
              }}
              className="cursor-pointer text-[12.5px] font-semibold text-[#38bdf8] hover:text-[#7dd3fc]"
            >
              Reply
            </button>
          )
        ) : null}
        <button
          type="button"
          onClick={() => onGotIt(notice)}
          className="cursor-pointer rounded-md border border-white/10 px-2.5 py-[3px] text-[12px] font-semibold hover:border-white/35"
        >
          Got it
        </button>
      </div>
    </>
  );
}
