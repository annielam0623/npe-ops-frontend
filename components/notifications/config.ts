import { LA_TIME_ZONE } from "@/lib/la-date";
import type {
  NotificationSample,
  NotificationSwitch,
} from "@/types/notification-switches";

/** 页面上把 auto_send_tour / auto_send_tickets 合成一张「定时自动发送」卡（Annie 看过的 preview 就是一张）。 */
export const AUTO_SEND_KEY = "auto_send";
export const AUTO_SEND_PREFIX = "auto_send_";
export const SCHEDULE_CONFIRM_KEY = "schedule_confirm";

/** 卡片顺序（Annie 2026-10-24 看过 preview 定稿）；不认识的新项排在后面，按后端给的顺序。 */
const ORDER = [
  "daily_task_reminders",
  "daily_task_shift_summary",
  "operation_report_notify",
  SCHEDULE_CONFIRM_KEY,
  AUTO_SEND_KEY,
];

export function sortSwitches(
  items: NotificationSwitch[],
): NotificationSwitch[] {
  const rank = (key: string) => {
    const i = ORDER.indexOf(key);
    return i === -1 ? ORDER.length : i;
  };
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => rank(a.item.key) - rank(b.item.key) || a.index - b.index)
    .map((x) => x.item);
}

/**
 * 兜底文案：后端的开关只有 label / description，没有 trigger / recipients / sample（后端也不打算加），
 * 所以 Details 里的「什么时候发 / 发给谁 / 内容样例」按 key 在前端写死（Annie 2026-10-24 看过的 preview
 * https://claude.ai/artifact/HMF3ZUz2M4zYMd23gJTv7t 里的文字）。后端以后若返回这三项就优先用后端的。
 * ⚠️ 这是人写的文字，不是服务器读出来的：对应的发送逻辑改了，要回来改这里。
 */
type FallbackText = {
  trigger: string;
  recipients: string;
} & (
  | { sample: NotificationSample; samples?: never }
  /** 好几封样例（例：下班汇总的下班前 / 下班后两封），卡片里一封一个框。 */
  | { samples: NotificationSample[]; sample?: never }
);

const FALLBACK_TEXT: Record<string, FallbackText> = {
  daily_task_reminders: {
    trigger:
      "Every few minutes while the system runs: a task is 30 minutes from its due time; a task is past due and not done; a shift has ended with tasks left.",
    recipients:
      "The person a task is assigned to. Shared tasks with nobody assigned go to everyone on today’s schedule whose shift overlaps the task time. People on the schedule list who are not linked to a system account receive nothing. Every reminder also sends one email to reservations@. End-of-shift alerts go to supervisors.",
    sample: {
      subject: "Task due in 30 minutes",
      body: "Send last minute confirmations is due at 2:00 PM.\nOpen Dashboard → My tasks to mark it done.",
    },
  },
  // 员工下班汇总邮件（Annie 2026-12-20「两件都动手」，preview 4XThxQtEAWRhmggYFhqowu；后端 ad79b484 task_shift_summary）。
  daily_task_shift_summary: {
    trigger:
      "Before: the set number of minutes before the employee’s last shift of the day ends (published Staff Schedule, Los Angeles time). After: the set number of minutes after it ends.",
    recipients:
      "Before: the employee only. After: the employee, plus one separate copy to each person chosen in “Copy the summary to”. People without a linked account or email receive nothing.",
    samples: [
      {
        note: "Before the shift ends · to Anita",
        subject: "Your tasks before your shift ends at 2:30 PM",
        body: "Hi Anita, your shift ends at 2:30 PM (Fri Dec 19).\nDone (3): Send last minute confirmations — 1:05 PM, 12 min late · Check tomorrow’s pickups — 10:20 AM · Reply to partner emails — 11:02 AM\nNot done (2): Update Order List notes — finish by 2:00 PM, overdue · Call farm-out partners — finish by 2:30 PM\nPlease finish or pass over what is left before you leave. Open Dashboard → My tasks.",
      },
      {
        note: "After the shift ends · to Anita, and one copy each to Annie and Cindy",
        subject: "Shift summary — Anita · Fri Dec 19 · 8:30 AM–2:30 PM",
        body: "Sent to Anita. Copied to Annie, Cindy.\n4 of 6 done · 1 not done · 1 late · 1 passed over\nDone on time: Check tomorrow’s pickups — 10:20 AM · Reply to partner emails — 11:02 AM · Call farm-out partners — 2:24 PM\nDone late: Send last minute confirmations — 1:05 PM, 12 min late\nNot done: Update Order List notes — finish by 2:00 PM\nPassed over: Print bus manifests → Cindy at 11:40 AM, accepted 11:45 AM",
      },
    ],
  },
  operation_report_notify: {
    trigger: "Right after an incident is saved from “+ Log an incident”.",
    recipients:
      "The people in charge of that type (Complaints; Accidents & Emergencies) from the Team setup. If nobody is set up yet: supervisors and reservations@. The person who logged it is not notified.",
    sample: {
      subject: "[NPE] Accident logged — Bus 3",
      body: "Accident logged by Annie at 7:05 AM.\nMinor scrape in the hotel driveway. Photos taken by driver.\nOpen Daily Operation Report to follow up.",
    },
  },
  [SCHEDULE_CONFIRM_KEY]: {
    trigger: "Wednesdays at the time set below (Los Angeles time).",
    recipients:
      "Every employee who has shifts next week and a linked account or email.",
    sample: {
      subject: "Please confirm your schedule for Oct 25 – Oct 31",
      body: "Open the schedule and tap Accept or Change.",
    },
  },
  // G380（Annie 2026-11-23 Q6 / Q7；后端合同 docs/interfaces/manifests-unsent-2026-11-24.md 第 2 节）。
  unsent_order_notice: {
    trigger:
      "An order for tomorrow, the day after or the day after that comes in after its tour was last sent as a batch (2 or more orders), and has not been sent yet. One notice per order and tour date, sent once. It clears itself once the order is sent, cancelled or moved, or the tour date is no longer in the next 3 days.",
    recipients:
      "People in the team chosen below who are on shift now (published Staff Schedule). If no team is chosen, or nobody in it is on shift, Super Admin. Test orders go to Super Admin only.",
    sample: {
      subject: "New order not sent: CHD123456 · Tue Nov 25 · South Rim",
      body: "CHD123456 (Tue Nov 25, 2026, South Rim) was booked Nov 24 10:05 AM, after this tour was sent, and has not been sent yet. 3 pax. Open it on Main manifest and send it. This notice clears itself once it is sent.",
    },
  },
  [AUTO_SEND_KEY]: {
    trigger: "The times set on the Auto Send page.",
    recipients:
      "Guests on the orders selected there; the ticket summary email goes to the addresses set there.",
    sample: {
      subject: "Tour confirmation",
      body: "Same wording as Send Tour Confirmation, sent automatically.",
    },
  },
};

/** 后端没返回的 trigger / recipients / sample 用兜底文案补上（后端有就用后端的）。 */
export function withFallbackText(item: NotificationSwitch): NotificationSwitch {
  const fb = FALLBACK_TEXT[item.key];
  if (!fb) return item;
  return {
    ...item,
    trigger: item.trigger || fb.trigger,
    recipients: item.recipients || fb.recipients,
    sample: item.sample || fb.sample,
    // 后端给了 sample 就只用后端那一封。
    samples: item.sample ? undefined : fb.samples,
  };
}

/** 定时自动发送那张合成卡的文字（后端是两项 auto_send_tour / auto_send_tickets，各有自己的 label）。 */
export const AUTO_SEND_CARD: NotificationSwitch = withFallbackText({
  key: AUTO_SEND_KEY,
  group: "Messages to guests",
  label: "Scheduled auto-send",
  description:
    "Sends tour confirmations and ticket reminders on a schedule, without anyone pressing Send. Each has its own switch on the Auto Send page.",
  enabled: false,
  managed_elsewhere: true,
  can_edit: false,
});

/** 后端带 auto_send_hoover（G491）时，合成卡的说明加上 Hoover Dam。 */
export const AUTO_SEND_HOOVER_DESC =
  "Sends tour confirmations, ticket reminders and the Hoover Dam morning reminder on a schedule, without anyone pressing Send. Each has its own switch on the Auto Send page.";

/** 打开前的确认文字（Annie 2026-10-24 看过 preview；每日任务提醒三点经 7d 定）。 */
const CONFIRM: Record<string, string[]> = {
  daily_task_reminders: [
    "Who gets reminders: the person a task is assigned to; for shared tasks, people on today’s schedule whose shift overlaps the task. People not linked to a system account receive nothing.",
    "Every reminder also sends an email to reservations@.",
    "No catch-up: tasks already overdue when you turn this on are never reminded, now or later. A task due in under 30 minutes still gets one “30 minutes left” reminder. End-of-shift alerts only cover shifts that end after you turn this on.",
  ],
  operation_report_notify: [
    "Saving an incident will notify the people in charge (or supervisors and reservations@ if none are set up).",
  ],
  unsent_order_notice: [
    "Each new order for the next 3 days that has not been sent will send a Notice to the chosen team's staff on shift (or to Super Admin if no team is chosen or nobody is on shift).",
    "The red box on Main manifest does not depend on this switch; it is always shown.",
  ],
  daily_task_shift_summary: [
    "Every employee with tasks today will get an email before their last shift ends, and a summary after it ends.",
    "Each summary is also sent to the people in “Copy the summary to”.",
    "No catch-up: shifts that already ended before you turn this on get nothing.",
  ],
  [SCHEDULE_CONFIRM_KEY]: [
    "Next Wednesday at the set time, every scheduled employee will be asked to confirm next week’s schedule.",
  ],
};

export function confirmText(key: string): string[] {
  return (
    CONFIRM[key] ?? [
      "The system will start sending these messages by itself. Turn this on only when the people who receive them are set up.",
    ]
  );
}

export function normalizeSample(
  sample: NotificationSwitch["sample"],
): NotificationSample | null {
  if (!sample) return null;
  if (typeof sample === "string")
    return sample.trim() ? { body: sample } : null;
  if (typeof sample !== "object") return null;
  const { note, subject, body } = sample;
  if (!subject && !body) return null;
  return { note, subject, body };
}

const SINCE = new Intl.DateTimeFormat("en-US", {
  timeZone: LA_TIME_ZONE,
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/** "Oct 24, 5:42 PM"（洛杉矶时间）；读不懂就返回空串。 */
export function formatSince(iso: string | null | undefined): string {
  if (!iso) return "";
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? "" : SINCE.format(at);
}
