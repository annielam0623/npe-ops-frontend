"use client";

import { Fragment, useEffect, useRef, useState } from "react";

import { MorningResults } from "@/components/morning-send/morning-results";
import {
  DUP_BADGE,
  RED_BOX,
  SEND_ANYWAY_ALL,
  SEND_ANYWAY_LABEL,
  TABLE as SEND_TABLE,
  TABLE_WRAP as SEND_TABLE_WRAP,
  TD as SEND_TD,
  TH as SEND_TH,
  TR as SEND_TR,
  YELLOW_BOX,
} from "@/components/tickets-send/legacy-ui";
import type { ActionResult } from "@/components/ui/action-result";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { PhoneOneLine } from "@/components/ui/phone";
import { describeError, errorCode, isStatus } from "@/lib/api-errors";
import { driverFollowedText } from "@/lib/driver-follow";
import {
  type DriverNotice,
  assistantMissingText,
  driverRunText,
  fetchDriverNotice,
  fetchGuideNotice,
  fetchRelayPull,
  fetchRelaySendPreview,
  alreadySentLine,
  noContactLine,
  type GuideNotice,
  type NoticeSendResult,
  type RelayGuest,
  type RelayPull,
  sendDriverNotice,
  sendGuideNotice,
  sendRelayRound,
  RELAY_SEND_TYPE,
} from "@/lib/dispatch-api";
import { confirmDateField } from "@/lib/other-day";
import { LA_TIME_ZONE } from "@/lib/la-date";
import { inkOnSolid } from "@/lib/shuttle-colors";
import { resolveTourColor } from "@/lib/tour-colors";
import {
  CCL_REMOVED_CODE,
  cclRemovedCarText,
  cclRemovedSendText,
  type CclRemovedCar,
} from "@/lib/ccl-removed";
import {
  blockedLine,
  incompleteCarText,
  incompleteSendText,
  type IncompleteCar,
} from "@/lib/dispatch-incomplete";
import { cn } from "@/lib/utils";

import {
  ADDVAN,
  DARK_ERR,
  ERRBAR,
  HOWTO_OL,
  HOWTO_SUMMARY,
  MONO,
  NOCAR_BOX,
  RP_HOWTO,
  RP_PAD,
  TD,
  TH,
  TM_BTN,
} from "./legacy-styles";
import { GuideExtraField, guideExtraState } from "./guide-extra";
import {
  AutoAlert,
  AutoSection,
  AutoTourCard,
  NoAutoTours,
} from "./auto-section";
import {
  hooverAutoNote,
  isAutoSender,
  isAutoTour,
  type SectionNote,
} from "./hoover-auto";
import {
  hooverCars,
  hooverCrew,
  movedCars,
  peopleCount,
  stepPeople,
  unmarkTours,
  type CrewKind,
  type CrewPerson,
  type HooverNotices,
} from "./hoover-crew";
import {
  CrewConfirm,
  CrewResultView,
  CrewRows,
  CrewWont,
  HooverAutoRow,
  useAutoNow,
  type CrewPick,
  type CrewResult,
} from "./hoover-crew-rows";
import { useRelayListOpener } from "./relay-list-open";
import {
  heldBy,
  holdPersonText,
  nameList,
  personScope,
  type UnsavedUnit,
} from "./send-holds";
import { notSavedCount, type UnsavedVehicle } from "./unsaved-vehicles";
import { HoldCell, HoldLine } from "./unsaved-vehicles-ui";
import { StepBox } from "./step-box";
import { relayNoCarByRound } from "./seat-short";

/** 两轮的键和按钮字；轮名和时间段由接口的 round_labels 给（后端 dispatch.SHIFTS，同旧页面）。 */
const ROUNDS: readonly [string, string][] = [
  // 点了先弹确认框、框里再点才真发，所以键名不写 Send（Annie 2026-10-18：「send 1st round 给人的感觉就是点了就发送了」）。
  ["relay", "Preview & send"],
  ["relay_2", "Preview & send"],
  // G118（Hoover Dam，2026-10-18）第三个「轮」：早班短信照发，但接客是团自己的 bus_tour 车，不是 relay 车。
  // 后端早就支持（`relay_pull.py` 的 `TOUR_CAR_ROUND`），这里只是把 ops 这边漏接的第三块补上。
  ["tour_car", "Preview & send"],
];

type RoundResult = Awaited<ReturnType<typeof sendRelayRound>>;

/** 确认框里逐单名单的一行。 */
interface ConfirmGuest {
  order: string;
  name: string;
  pax: number | null;
  pickup: string;
  car: string;
  /** 发过、勾了 Send anyway 重发的。 */
  again: boolean;
}

/** 确认框里 Hoover 司机、导游那部分（点 Preview & send 时重读的名单）。 */
interface CrewConfirmPart {
  tour: number;
  notices: HooverNotices;
  /** 会收到的。 */
  will: CrewPerson[];
  /** 还没收到、这次也不会收到的。 */
  wont: CrewPerson[];
  /** 名单跟页面上看到的不一样了。 */
  changed: boolean;
}

type Confirm =
  | {
      kind: "round";
      code: string;
      /** 结果存在哪一格：relay / relay_2 是轮的代码；tour_car 按团发是 `tour_car:<团>`（131）。 */
      unit: string;
      /** 131：tour_car 按团发时这个团的 manifest_id（旧后端没给 = null，整块发）。 */
      tour: number | null;
      /** 131：按团发（标题写团名和人数）。 */
      perTour: boolean;
      title: string;
      /** 这次发的订单号（没发过的 + Send anyway 的）。 */
      orders: string[];
      /** 会发给谁（同 orders，带名字 / 接客点 / 车）。 */
      sendRows: ConfirmGuest[];
      /** 不会发的车（缺司机 / 没排接客站点）和勾了的、在这些车上的客人。 */
      blocked: { car: string; problems: string[]; rows: ConfirmGuest[] }[];
      /** 其中勾了 Send anyway 重发的。 */
      again: string[];
      /** 发过、没勾 Send anyway、这次跳过的单数。 */
      alreadySent: number;
      /** 页面上还是没发过、但拉名单之后别人已经发了的（服务端会跳过）。 */
      sentSincePull: string[];
      /** G491：Hoover Dam 这一节一起发的司机、导游；别的团没有。 */
      crew?: CrewConfirmPart;
    }
  | {
      kind: "drivers";
      /** 会发 / 不会发的人（名字和原因）。 */
      who: NoticeSplit;
      /** 勾选的司机 key，原样传给后端（只发这些）。 */
      keys: string[];
      /** 点 Send texts now 时重读的名单和页面上显示的不一样（期间存过排车）。 */
      changed: boolean;
      /** 重读那一刻（G491）：在那之后别人 / 自动发过的跳过；旧后端没有。 */
      previewAt?: string;
    }
  | null;

/** 发完那句灰字：打开确认框之后已经发过的、没联系方式的。 */
const skippedLine = (res: NoticeSendResult) =>
  [alreadySentLine(res), noContactLine(res)].filter(Boolean).join(" ") || null;

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const paxOf = (list: RelayGuest[]) =>
  list.reduce((n, g) => n + (g.pax || 0), 0);

const LAST_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: LA_TIME_ZONE,
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/**
 * G266（Annie「G266 Dispatch同意推荐，动手」，preview X7ptbfdS5zbqgqUNb8fSmg 题 1–3、5 全 A）：
 * 司机 / 导游名单每人「发过没」。后端带了 sent_at 才出 Sent 列（旧后端不出）。
 */
interface NoticeMark {
  sent_at?: string | null;
  sent_by?: string;
}
const hasMarks = (people: NoticeMark[]) =>
  people.some((p) => p.sent_at !== undefined);

/** 发过的那一行整行淡黄（同 Morning Relay 客人表、全站发送页）。 */
const SENT_ROW = "bg-[#fff8e1]";

/** 谁发的：自动发的写「Sent automatically」（Hoover 提示全页统一，2027-01-01），员工发的写名字。 */
const sentBy = (by: string | undefined) =>
  isAutoSender(by) ? "Sent automatically" : `Sent by ${by || "staff"}`;

/** Sent 列：发过 ⇒「Sent by 谁 on 时间」标签；没发过（含最近一次失败的，题 2 A）⇒ 灰字 Not sent。 */
function SentMark({ p }: { p: NoticeMark }) {
  if (!p.sent_at) {
    return (
      <span data-notice-mark="not-sent" className="text-[#6b7280]">
        Not sent
      </span>
    );
  }
  const at = new Date(p.sent_at);
  const when = Number.isNaN(at.getTime())
    ? p.sent_at
    : LAST_FORMAT.format(at).replace(/\s/g, " ");
  return (
    <span
      data-notice-mark="sent"
      className={cn(DUP_BADGE, "inline-block whitespace-nowrap")}
    >
      {sentBy(p.sent_by)} on {when}
    </span>
  );
}

/** 能勾的客人：No show 不发（同以前）。 */
const pickable = (g: RelayGuest) => g.relay_status !== "no_show";

/** 发过的那一行的标签「Sent by 谁 on 时间」（同全站发送表格）。 */
function sentLabel(g: RelayGuest): string {
  if (!g.sent_at) return "Sent";
  const at = new Date(g.sent_at);
  const when = Number.isNaN(at.getTime())
    ? g.sent_at
    : LAST_FORMAT.format(at).replace(/\s/g, " ");
  return `${sentBy(g.sent_by)} on ${when}`;
}

const uniq = (list: string[]) => [...new Set(list)];

/** 一行的勾选：没发过的默认勾（记取消的），发过的勾 Send anyway 才发（记勾了的）。按订单号认人。 */
interface Pick {
  chosen: (g: RelayGuest) => boolean;
  again: (g: RelayGuest) => boolean;
  setChosen: (list: RelayGuest[], on: boolean) => void;
  setAgain: (list: RelayGuest[], on: boolean) => void;
}

function lastSentText(d: {
  last_sent: DriverNotice["last_sent"];
}): string | null {
  return d.last_sent
    ? `Last sent ${LAST_FORMAT.format(new Date(d.last_sent.at))}${d.last_sent.by ? ` by ${d.last_sent.by}` : ""}${d.last_sent.label ? ` (${d.last_sent.label})` : ""}.`
    : null;
}

/** 比名单变没变：谁、号码、能不能发、开哪几台车。 */
function driversKey(d: DriverNotice): string {
  return JSON.stringify(
    d.people.map((p) => [p.key, p.name, p.phone, p.can_send, p.why, p.cars]),
  );
}

type DriverPerson = DriverNotice["people"][number];

/** 开 Morning Relay 车的人（shift 是 relay / relay_2）；既开 relay 又开 Tour 的也算。 */
const runsRelay = (p: DriverPerson) =>
  p.cars.some((c) => c.shift.startsWith("relay"));

/**
 * 列出名单时默认不勾的人：只开 Tour / Private 车的（Annie 2026-10-18：「早班自动勾选 relay，出现的清单是当天全部排了班的司机」）。
 * 那天一台 relay 车都没有就回到全勾（不然一个都没勾）。
 */
function defaultSkipped(people: DriverPerson[]): Set<string> {
  if (!people.some(runsRelay)) return new Set();
  return new Set(people.filter((p) => !runsRelay(p)).map((p) => p.key));
}

/**
 * 能发、又没被取消勾选的人（按 key 认人，不按下标——同旧页面 `8cdacda`）。
 * held：开的车在没存的团里的人（2026-12-22 方案 A），不能勾、不发。
 */
function pickedPeople(
  people: DriverPerson[],
  skipped: ReadonlySet<string>,
  held: (p: DriverPerson) => boolean = () => false,
) {
  return people.filter((p) => p.can_send && !held(p) && !skipped.has(p.key));
}

/**
 * 被挡的发送键旁边的红字放进红框（Annie 2026-12-22 v3「红字不改，但是整个边框也需要用红色标出来，现在太不起眼了」→
 * 「红框用粗一点的，动手」）：用 Send 标签里已有的 RED_BOX（1px 红边），单独一行；字一个不改，团名是链接（跳到这个团
 * 第一台没存的车）。手机上全文显示（报错类不收）。
 */
const HOLD_BOX = cn(RED_BOX, "max-w-none font-semibold");

/** 名单上方的红字：哪几个团没存，那几个团的人不能勾（别人照发）。 */
function PeopleHoldNote({
  units,
  who,
}: {
  units: UnsavedUnit[];
  who: "drivers" | "guides";
}) {
  if (!units.length) return null;
  return (
    <div className="border-b border-[#e5e7eb] px-[18px] pt-2.5 pb-0.5">
      <p role="alert" data-send-hold className={HOLD_BOX}>
        <HoldLine
          units={units}
          then={`${nameList(units)} ${who} can’t be texted`}
        />
      </p>
    </div>
  );
}

/** 一组人里挡住他们的没存单元（去重）。 */
function holdsOfPeople<P>(
  people: P[],
  holdsOf: (p: P) => UnsavedUnit[],
): UnsavedUnit[] {
  const seen = new Map<string, UnsavedUnit>();
  for (const p of people) for (const u of holdsOf(p)) seen.set(u.unit, u);
  return [...seen.values()];
}

/**
 * 防漏发小改动（Annie 2026-12-28「防漏发小改动，动手」，样稿三张图）：Step 1 顶上常驻「N drivers / guides not texted yet」，
 * 确认框里会发的、不会发的都写名字和原因。司机、导游共用。只看名单，不改勾选、发送、拦截的规则。
 */
interface NoticePerson extends NoticeMark {
  key: string;
  name: string;
  phone: string;
  can_send: boolean;
  why: string;
  cars: {
    /** 后端给的是段名（Morning Relay · 1st Round / Bus Tour / Private Tour）；导游的车没有。 */
    shift?: string;
    van?: string | null;
    tour?: string | null;
    role?: string;
  }[];
}

/** 这台车叫什么：1st Round / 2nd Round、Private Tour、团名。 */
function carLabel(c: NoticePerson["cars"][number]): string {
  const shift = c.shift ?? "";
  if (shift === "relay") return "1st Round";
  if (shift === "relay_2") return "2nd Round";
  if (shift.startsWith("Morning Relay"))
    return shift.replace(/^Morning Relay · /, "");
  if (shift.startsWith("Private")) return shift;
  return c.tour || shift;
}

/** 他开 / 带的车，一台一段；van = 带车号（确认框用）。 */
function runsOf(p: NoticePerson, van: string | null): string {
  return uniq(
    p.cars.map((c) =>
      van === null
        ? carLabel(c)
        : [carLabel(c), c.van].filter(Boolean).join(van) +
          (c.role === "relay_assistant" ? " (relay assistant)" : ""),
    ),
  )
    .filter(Boolean)
    .join(" + ");
}

/** 第 1 轮的人写在前面，再第 2 轮，再别的（同一档保持名单原来的顺序）。 */
const roundRank = (p: NoticePerson) => {
  const l = p.cars.map(carLabel);
  return l.includes("1st Round") ? 0 : l.includes("2nd Round") ? 1 : 2;
};

const lowerFirst = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
const andList = (names: string[]) =>
  names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/**
 * 常驻一行：这一天还没收到的人，同一轮 / 同一个团、同一个原因的合在一起。发过的不算（哪怕现在发不了）。
 * 每次重读名单（打开 Send、↻ Refresh、发完）跟着更新；都收到了就不出。旧后端没带 sent_at = 不知道谁发过，不出。
 */
function NotTextedLine<P extends NoticePerson>({
  people,
  who,
  holdsOf,
}: {
  people: P[];
  who: "driver" | "guide";
  holdsOf: (p: P) => UnsavedUnit[];
}) {
  if (!hasMarks(people)) return null;
  const missing = people
    .filter((p) => !p.sent_at)
    .sort((a, b) => roundRank(a) - roundRank(b));
  if (!missing.length) return null;
  const groups = new Map<string, string[]>();
  for (const p of missing) {
    const why = !p.can_send
      ? lowerFirst(p.why.split(". ")[0])
      : holdsOf(p).length
        ? "not saved in Assign"
        : "";
    const at = [runsOf(p, null), why].filter(Boolean).join(", ");
    groups.set(at, [...(groups.get(at) ?? []), p.name]);
  }
  return (
    <p data-not-texted={who} className={cn(NOCAR_BOX, "m-0 break-words")}>
      {plural(missing.length, who)} not texted yet:{" "}
      {[...groups]
        .map(([at, names]) => andList(names) + (at ? ` (${at})` : ""))
        .join(", ")}
      .
    </p>
  );
}

/** 确认框要写的：会发的、不会发的（原因）、发过又勾了的、发过这次没勾的。 */
interface NoticeSplit {
  will: { key: string; name: string; phone: string; runs: string }[];
  wont: { key: string; who: string; why: string }[];
  again: string[];
  sentOff: string[];
}

function splitNotice<P extends NoticePerson>(
  people: P[],
  picked: P[],
  holdsOf: (p: P) => UnsavedUnit[],
): NoticeSplit {
  const keys = new Set(picked.map((p) => p.key));
  const off = people.filter((p) => !keys.has(p.key));
  const marks = hasMarks(people);
  return {
    will: picked.map((p) => ({
      key: p.key,
      name: p.name,
      phone: p.phone,
      runs: runsOf(p, " · "),
    })),
    wont: off
      .filter((p) => !p.sent_at)
      .map((p) => {
        const holds = holdsOf(p);
        const runs = runsOf(p, ", ");
        return {
          key: p.key,
          who: p.name + (runs ? ` (${runs})` : ""),
          why: !p.can_send
            ? p.why
            : holds.length
              ? holdPersonText(holds)
              : marks
                ? "not ticked. Not texted yet for this day"
                : "not ticked",
        };
      }),
    again: picked.filter((p) => p.sent_at).map((p) => p.name),
    sentOff: off.filter((p) => p.sent_at).map((p) => p.name),
  };
}

/** 确认框里的名单（司机 / 导游同一个写法）。children = 夹在会发和不会发中间的（导游短信预览）。 */
function NoticeWho({
  split,
  who,
  children,
}: {
  split: NoticeSplit;
  who: "driver" | "guide";
  children?: React.ReactNode;
}) {
  const head = [
    who === "driver" ? "Driver" : "Guide",
    "Mobile",
    who === "driver" ? "Runs" : "Buses",
  ];
  return (
    <>
      <div data-notice-will>
        <b className="mb-1 block text-[#14532d]">
          Will be texted · {plural(split.will.length, who)}
        </b>
        <div className={SEND_TABLE_WRAP}>
          <table className={SEND_TABLE}>
            <thead>
              <tr>
                {head.map((h) => (
                  <th key={h} className={SEND_TH}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {split.will.map((p) => (
                <tr key={p.key} className={SEND_TR}>
                  <td className={SEND_TD}>{p.name}</td>
                  <td className={SEND_TD}>{p.phone}</td>
                  <td className={SEND_TD}>{p.runs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {children}
      {split.wont.length ? (
        <div data-notice-wont className={cn(RED_BOX, "mb-0 max-w-none")}>
          <b className="block">
            Will NOT be texted · {plural(split.wont.length, who)}
          </b>
          {split.wont.map((p) => (
            <div key={p.key}>
              {p.who}: {p.why.replace(/\.$/, "")}.
            </div>
          ))}
        </div>
      ) : null}
      {split.again.length ? (
        <p data-notice-again>
          Already texted, will get it again: {split.again.join(", ")}.
        </p>
      ) : null}
      {split.sentOff.length ? (
        <p data-notice-sent-off>
          Already texted, not ticked: {split.sentOff.join(", ")}.
        </p>
      ) : null}
    </>
  );
}

/** 把短信里的网址变成可点的链接（新标签页打开），其余原样。 */
function linkify(text: string) {
  return text.split(/(https?:\/\/[^\s<>]+)/).map((part, i) =>
    /^https?:\/\//.test(part) ? (
      <a
        key={i}
        href={part}
        target="_blank"
        rel="noreferrer"
        className="break-all text-[#7dd3fc] underline"
      >
        {part}
      </a>
    ) : (
      part
    ),
  );
}

/**
 * 发给司机 / 导游的原文，打开 Send 标签就显示（Annie 2026-10-15：「还是要显示一下发给司机和导游的内容是什么」）。
 * 司机的原文是后端拼好的（`GET /api/dispatch/driver-notice` 的 text，链接在最后）；导游的照 guide-notice 的 text
 *（Send to guide，Annie 2026-10-30「1. 动手」）。导游的还没读到（接口没上线 / 出错）时照旧写「还不发」。
 */
function OutgoingTexts({
  text,
  guideText,
}: {
  text: string;
  guideText?: string | null;
}) {
  return (
    <div data-outgoing-texts className="mb-3 grid gap-2 sm:grid-cols-2">
      <div className="rounded-lg border border-white/10 bg-white/[.04] px-3 py-2">
        <div className="mb-1 text-[12px] font-semibold text-[#cbd5e1]">
          Text to drivers
        </div>
        <p
          data-driver-text
          className="m-0 text-[13px] leading-relaxed text-[#e2e8f0]"
        >
          {linkify(text)}
        </p>
        {/* 后端 2026-10-19（G123）：预览里的链接是示例 /l/<your-link>，真正发出去每人一条、12 小时有效。 */}
        <p
          data-driver-link-note
          className="m-0 mt-1.5 text-[12px] leading-relaxed text-[#94a3b8]"
        >
          Each person gets their own link, valid for 12 hours from the moment
          you send. Send again to give a fresh one.
        </p>
      </div>
      <div className="rounded-lg border border-white/10 bg-white/[.04] px-3 py-2">
        <div className="mb-1 text-[12px] font-semibold text-[#cbd5e1]">
          Text to guides
        </div>
        {guideText ? (
          <>
            <p
              data-guide-text
              className="m-0 text-[13px] leading-relaxed text-[#e2e8f0]"
            >
              {linkify(guideText)}
            </p>
            <p
              data-guide-link-note
              className="m-0 mt-1.5 text-[12px] leading-relaxed text-[#94a3b8]"
            >
              Each person gets their own link, valid for 12 hours from the
              moment you send. Send again to give a fresh one.
            </p>
          </>
        ) : (
          <p
            data-guide-text
            className="m-0 text-[13px] leading-relaxed text-[#94a3b8]"
          >
            Guides don&rsquo;t get a text yet — guide logins aren&rsquo;t set
            up.
          </p>
        )}
      </div>
    </div>
  );
}

/** 旧 `.rp-box .rp-btn.green`：白框里的发送键，跟 Step 1 / 2 同一个尺寸。 */
const RP_BTN_GREEN =
  "h-8 rounded-[7px] border border-[#16a34a] bg-[#16a34a] px-3 text-[13px] font-semibold whitespace-nowrap text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3b82f6] disabled:cursor-not-allowed disabled:opacity-50";
/**
 * Step 1 的两个发送键（Send texts now，司机 / 导游）：蓝色，蓝色只给提交键（Annie 2026-10-11）。
 * Send to guide preview Q3 选 A（Annie 2026-10-30「1. 动手」）：司机那块原来的绿色一起改成蓝。
 */
const RP_BTN_SEND =
  "h-8 rounded-[7px] border border-[#3b82f6] bg-[#3b82f6] px-3 text-[13px] font-semibold whitespace-nowrap text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3b82f6] disabled:cursor-not-allowed disabled:opacity-50";
/** ↻ Refresh（Step 1 / Step 2 重读名单，不发）：白底（同上 Q3；蓝色只给提交）。 */
const RP_BTN_WHITE =
  "h-[30px] rounded-lg border border-[#cbd5e1] bg-white px-3 text-[12.5px] font-semibold whitespace-nowrap text-[#1a1a1a] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3b82f6] disabled:cursor-not-allowed disabled:opacity-50";
/** 旧 `.rp-sub`。 */
const RP_SUB = "text-[12.5px] text-[#94a3b8]";
/** 旧 `.rp-empty`（白框里）。 */
const RP_EMPTY = "m-0 px-4 py-2.5 text-[12.5px] text-[#1a1a1a]";
/** 旧 `.rp-hint`（深底上，`--muted`）；`.warn` 换橙字。 */
const RP_HINT = "text-[12.5px] text-[#94a3b8]";
/** 旧 `.rp-t th.chk, .rp-t td.chk`。 */
const CHK_CELL = "w-7 text-center";

/**
 * 排车页 Send 标签的两步（后端 _relay_pull_panel.html，2026-10-04；10-05 G29 分成两步；
 * Annie 2026-10-07 定拆 Assign / Send：Step 1 Send to drivers、Step 2 早班发送 = 原 Morning Relay）：
 * 打开 Send 标签就自动取（只读，send-auto-open 题 8 A）：把当天 manifest 里的酒店客人按接客时间分进两轮、对到停那家酒店的车；
 * 每轮一个发送键（⚠️ 真发早班短信，服务端重算名单、跳过发过的）；Send to driver（⚠️ 真发，给司机发他们页面的链接）。
 * 换一天、每次重读这一天（存好 / 复制之后）都由父组件用 key 重建：名单和结果都按服务端最新的重来。
 * 司机、导游名单和 Morning Relay 客人在 Send 标签真显示出来时才取（Annie 2026-11-03「把司机和导游发送也打开，不折叠，
 * 也不需要pull from manifest，直接展开给staff看」，题 7 / 8 A）：面板挂在隐藏的 Send 标签里，挂载就取的话，
 * 在 Assign 每存一次都会在后台多打三个请求。
 */
export function RelayPanel({
  date,
  active,
  unsaved,
  unsavedCars,
  disabled = false,
  onUnauthorized,
  onCopyFirstRound,
  onSave,
  tourColors,
  onPulled,
  onFixNoCar,
  needLook,
}: {
  date: string;
  /** Send 标签正显示着：第一次显示（以及显示着时重建）就自动列名单、取客人。 */
  active: boolean;
  /** 排车页正在换天 / 保存：这时点了会对上一天操作，先关着。 */
  disabled?: boolean;
  /**
   * 排车页没存的单元（Annie 2026-12-22 方案 A，send-holds.ts）：每个发送入口只看自己涉及的团 / 轮，
   * 涉及的没存就灰、旁边红字写是哪个；别的照发。空 = 都存好了。
   */
  unsaved: UnsavedUnit[];
  /** 没存的车逐台（同一份数据，Hoover 自动发提示写旧值 → 新值）。 */
  unsavedCars: UnsavedVehicle[];
  onUnauthorized: () => void;
  /** 第 2 轮还没排车（没有车或只有空车）时才传：复制第 1 轮的车，切回 Assign 等人 Save。 */
  onCopyFirstRound?: () => void;
  /** 存这一天（Relay list 前有没存的改动时先存）；存好返回 true。没有 = 只读，不问、直接打开已保存的。 */
  onSave?: () => Promise<boolean>;
  /** 131：团色（manifest_id → Bus Manifest 的颜色，同 Assign 团卡片），Tour bus pick up 每个团的节头用。 */
  tourColors?: Record<number, string | null>;
  /** G307：每次拉到名单（自动 / ↻ Refresh）都告诉排车页，顶上的 Need a look 提醒和 Schedule check 跟着这一份数。 */
  onPulled?: (pull: RelayPull) => void;
  /** 每轮上面的红框（没车停的酒店）里 Fix it：切到 Assign、滚到那一轮的红字行。不给 = 红框照出，没有 Fix it。 */
  onFixNoCar?: (round: string) => void;
  /** 最上面那条 Need a look 提醒（排车页画好传进来），放在自动发的红框下面。 */
  needLook?: React.ReactNode;
}) {
  const [data, setData] = useState<RelayPull | null>(null);
  const [pulling, setPulling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, RoundResult>>({});
  const [checking, setChecking] = useState<string | null>(null);
  const [drivers, setDrivers] = useState<DriverNotice | null>(null);
  const [loadingDrivers, setLoadingDrivers] = useState(false);
  const [checkingDrivers, setCheckingDrivers] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);
  // G129：确认框里「被挡的车」上勾了 Send anyway 的订单号（每次打开确认框都从全不勾开始）。
  const [blockAny, setBlockAny] = useState<Set<string>>(() => new Set());
  /** Send to driver 在自己那一块，出错写在那一块里（不写进早班发送那一块，人看不到）。 */
  const [driverError, setDriverError] = useState<string | null>(null);
  /** 置顶 109 Q6：这次没号码、没发的司机（灰字，不算失败）。 */
  const [driverNoContact, setDriverNoContact] = useState<string | null>(null);
  /** 司机短信原文那格用：列名单 / 发完重读时跟着更新。 */
  const [hint, setHint] = useState<DriverNotice | null>(null);
  /** 导游短信原文那格用（打开这一天就拉一次；读不到 = 照旧写「还不发」）。 */
  const [guideHint, setGuideHint] = useState<GuideNotice | null>(null);
  /** 列一次名单（打开 Send 标签、点 ↻ Refresh）：司机、导游两份一起列（Send to guide preview Q1 A）。每次 +1，导游那块跟着重读。 */
  const [guideListKey, setGuideListKey] = useState(0);
  /**
   * 这次取消勾选的司机 key。记「没勾的」而不是「勾了的」：默认全勾，重读名单后新出现的能发的人
   * 也是勾上的（同旧页面每次渲染都从全勾开始）。
   */
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  /** Morning Relay：没发过、这次取消勾选的订单号。 */
  const [guestOff, setGuestOff] = useState<ReadonlySet<string>>(new Set());
  /** Morning Relay：发过、勾了 Send anyway 的订单号。 */
  const [guestAgain, setGuestAgain] = useState<ReadonlySet<string>>(new Set());

  /** G491：Hoover 团（manifest_id）带 tour 读回来的司机、导游名单。没读到 = 没有 ⇒ 人留在 Step 1。 */
  const [hoover, setHoover] = useState<Record<number, HooverNotices>>({});
  /** 哪个团的名单没读到（manifest_id → 红字），写在那个团自己的一节里。 */
  const [hooverErrors, setHooverErrors] = useState<Record<number, string>>({});
  /** Hoover 的司机、导游：没发过、这次取消勾选的 / 发过、勾了 Send anyway 的（CrewPerson.id）。 */
  const [crewOff, setCrewOff] = useState<ReadonlySet<string>>(new Set());
  const [crewAgain, setCrewAgain] = useState<ReadonlySet<string>>(new Set());
  const [crewResults, setCrewResults] = useState<Record<string, CrewResult>>(
    {},
  );
  /** 确认框里给 Hoover 导游加的一句。 */
  const [crewExtra, setCrewExtra] = useState("");

  /** Sent automatically：哪几个团的名单点开了 / 勾了 Send manually（只在这一页，不存；重读名单就清掉）。 */
  const [autoOpen, setAutoOpen] = useState<ReadonlySet<string>>(new Set());
  const [manual, setManual] = useState<ReadonlySet<string>>(new Set());
  /** 上一次点 Preview & send 的是哪一节：出错时红字也写在那一节里（Step 2 离得远，看不到）。 */
  const [lastUnit, setLastUnit] = useState<string | null>(null);
  const now = useAutoNow();

  const hooverIds = hooverCars(data);
  /** 后端已经标出哪台是 Hoover 的车（How to use 才写 Hoover 那几条）。 */
  const hooverReady = !!data?.rounds.tour_car?.some(
    (b) => typeof b.car.hoover === "boolean",
  );
  const moved = (kind: CrewKind): ReadonlySet<string> =>
    new Set(
      [...hooverIds].flatMap(([tour, ids]) =>
        hoover[tour] ? movedCars(kind, hoover[tour], ids) : [],
      ),
    );
  const movedDrivers = moved("driver");
  const movedGuides = moved("guide");
  /** 头一次还没读到客人：先不知道 Hoover 的人要不要挪，Step 1 的发送键等一下。 */
  const waitHoover = (people: { cars: { hoover?: boolean }[] }[]) =>
    pulling &&
    !data &&
    people.some((p) => p.cars.some((c) => c.hoover === true));
  /** 一节的 Hoover 司机、导游；不是 Hoover / 没读到 = null，那一节照旧只有客人。 */
  const crewOf = (
    sec: TourSection,
    from: HooverNotices | undefined = sec.tour !== null
      ? hoover[sec.tour]
      : undefined,
  ): CrewPerson[] | null => {
    const ids = sec.tour !== null ? hooverIds.get(sec.tour) : undefined;
    return ids && from ? hooverCrew(from, ids) : null;
  };
  /** 会自动发的团：不在 Tour bus pick up 里列，挪到最下面 Sent automatically。 */
  const isAutoSec = (sec: TourSection) =>
    !!data &&
    sec.tour !== null &&
    hooverIds.has(sec.tour) &&
    isAutoTour(data, sec.tour);
  const tourCars = data?.rounds.tour_car ?? [];
  const tourSecs = tourSections(tourCars);
  const autoSecs = tourSecs.filter(isAutoSec);
  const byTour = tourSecs.filter((sec) => !isAutoSec(sec));
  /** 几点自动发 / 谁没发到（只有 Hoover）。 */
  const noteOf = (sec: TourSection): SectionNote | null =>
    data && sec.tour !== null && hooverIds.has(sec.tour)
      ? hooverAutoNote({
          pull: data,
          date,
          tour: sec.tour,
          name: sec.name,
          blocks: sec.blocks,
          crew: crewOf(sec),
          unsaved: unsavedCars.filter((v) => v.unit === `tour:${sec.tour}`),
          now,
        })
      : null;
  /** 跳到 Hoover 那一节；在 Sent automatically 里的先点开。 */
  const goHoover = () => {
    setAutoOpen(new Set(autoSecs.map(sectionUnit)));
    setTimeout(
      () =>
        document
          // 名单点开可能比屏幕还长：对准那一行，不是整块的中间。
          .querySelector("[data-auto-row], tr[data-hoover-section]")
          ?.scrollIntoView({ behavior: "smooth", block: "center" }),
      0,
    );
  };
  const hooverPlace = autoSecs.length
    ? "Sent automatically"
    : "Tour bus pick up";
  const pointer = (who: "drivers" | "guides") => (
    <HooverPointer who={who} place={hooverPlace} onGo={goHoover} />
  );
  const toggleIn = (set: typeof setManual) => (unit: string, on: boolean) =>
    set((prev) => {
      const next = new Set(prev);
      if (on) next.add(unit);
      else next.delete(unit);
      return next;
    });

  const toggleCrew =
    (set: typeof setCrewOff) => (list: CrewPerson[], add: boolean) =>
      set((prev) => {
        const next = new Set(prev);
        for (const p of list)
          if (add) next.add(p.id);
          else next.delete(p.id);
        return next;
      });
  const crewPick: CrewPick = {
    chosen: (p) =>
      !p.why && (p.sent_at ? crewAgain.has(p.id) : !crewOff.has(p.id)),
    again: (p) => !p.why && !!p.sent_at && crewAgain.has(p.id),
    setChosen: (list, on) => toggleCrew(setCrewOff)(list, !on),
    setAgain: toggleCrew(setCrewAgain),
  };

  /** 有任何一处没存（Relay list 打印前问要不要存、Step 2 那句灰字用；发送键按团 / 轮看，见下面 holds）。 */
  const dirty = unsaved.length > 0;
  /** 一位司机 / 导游被哪些没存的团挡住（按他开的车）。 */
  const personHolds = (p: { cars: Parameters<typeof personScope>[0] }) =>
    heldBy(unsaved, personScope(p.cars));
  const personHeld = (p: { cars: Parameters<typeof personScope>[0] }) =>
    personHolds(p).length > 0;
  /** 1st / 2nd Round：Morning Relay 的车 + 这一轮客人的团（一轮里任何一个团没存，整轮灰）。 */
  const roundHolds = (code: string) => {
    const cars = data?.rounds[code] ?? [];
    const guests = cars.flatMap((b) => b.guests);
    return heldBy(unsaved, {
      relay: true,
      manifestIds: [
        ...cars.map((b) => b.car.manifest_id),
        ...guests.map((g) => g.manifest_id),
      ],
      tourNames: guests.map((g) => g.tour),
    });
  };
  /** Tour bus pick up 的一节：只看这个团。 */
  const sectionHolds = (sec: TourSection) =>
    heldBy(unsaved, {
      assignmentIds: sec.blocks.map((b) => b.car.id),
      manifestIds: [sec.tour],
      tourNames: [sec.name],
    });
  const toggleSet =
    (set: typeof setGuestOff) => (list: RelayGuest[], add: boolean) =>
      set((prev) => {
        const next = new Set(prev);
        for (const g of list)
          if (add) next.add(g.order_number);
          else next.delete(g.order_number);
        return next;
      });
  const guestPick: Pick = {
    chosen: (g) =>
      pickable(g) &&
      (g.sent ? guestAgain.has(g.order_number) : !guestOff.has(g.order_number)),
    again: (g) => pickable(g) && g.sent && guestAgain.has(g.order_number),
    setChosen: (list, on) => toggleSet(setGuestOff)(list, !on),
    setAgain: toggleSet(setGuestAgain),
  };

  // Send 标签第一次显示出来就列好两份名单、取好客人（题 7 / 8 A）。换天、存好、复制都由父组件用 key 重建，
  // ref 跟着清零：重建时 Send 标签正显示着就马上再取，在 Assign 上就等切到 Send 再取。
  const opened = useRef(false);
  useEffect(() => {
    if (!active || opened.current) return;
    opened.current = true;
    refreshLists();
    void pull();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  // Dashboard 的 Notice 点进来（网址带 at=auto）：名单读好后跳到那一行，只跳一次。
  const loaded = !!data;
  useEffect(() => {
    if (!active || !loaded) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("at") !== "auto") return;
    url.searchParams.delete("at");
    window.history.replaceState(window.history.state, "", url);
    goHoover();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, loaded]);

  /** ↻ Refresh（Step 1）：司机、导游两份名单一起重读。 */
  function refreshLists() {
    void loadDrivers();
    setGuideListKey((k) => k + 1);
    if (data)
      void loadHoover(data).then((not) => {
        if (not.length) setData((prev) => prev && unmarkTours(prev, not));
      });
  }

  /**
   * Hoover 团的司机、导游名单（带 tour 再读一份）。旧后端的车没有 hoover ⇒ 一个请求都不多发。
   * 一个团一份，互不影响：读不到的只有那个团出红字、它的人留在 Step 1。
   * 回 400 = 后端说这不是 Tour bus pick up 的团（relay_pull.py `_notice_tour`）⇒ 不算错，返回这些团，不当 Hoover。
   */
  async function loadHoover(pull: RelayPull): Promise<number[]> {
    const crew: Record<number, HooverNotices> = {};
    const errors: Record<number, string> = {};
    const not: number[] = [];
    await Promise.all(
      [...hooverCars(pull).keys()].map(async (tour) => {
        try {
          crew[tour] = await fetchHooverNotices(date, tour);
        } catch (e) {
          if (isStatus(e, 400)) {
            not.push(tour);
            return;
          }
          const name = pull.rounds.tour_car?.find(
            (b) => b.car.manifest_id === tour,
          )?.car.tour_name;
          fail(
            e,
            `Could not load the ${name || "Hoover Dam"} drivers and guides`,
            (m) => {
              errors[tour] = `${m} They are still listed in Step 1.`;
            },
          );
        }
      }),
    );
    setHoover(crew);
    setHooverErrors(errors);
    return not;
  }

  function fail(
    e: unknown,
    prefix: string,
    show: (msg: string) => void = setError,
  ) {
    if (isStatus(e, 401)) {
      onUnauthorized();
      return;
    }
    show(
      e instanceof TypeError
        ? `${prefix}: could not reach the server. Check your connection and try again.`
        : `${prefix}: ${describeError(e)}`,
    );
  }

  /** 车头 Print 打开 Relay list 只看这一台：有没存的改动先问要不要存（整份的 Relay List 键在 Assign 顶上，置顶 70）。 */
  const relayList = useRelayListOpener({
    date,
    dirty,
    cars: unsavedCars,
    onSave,
  });
  const openRelayList = relayList.open;

  async function pull() {
    setPulling(true);
    setError(null);
    try {
      const raw = await fetchRelayPull(date);
      const got = unmarkTours(raw, await loadHoover(raw));
      setData(got);
      onPulled?.(got);
      // 每次拉名单都从默认开始：没发过的全勾、Send anyway 全不勾（同其他发送页每次预览）。
      setGuestOff(new Set());
      setGuestAgain(new Set());
      setCrewAgain(new Set());
      setManual(new Set());
    } catch (e) {
      fail(e, "Could not load the guests");
    } finally {
      setPulling(false);
    }
  }

  /** 每轮没车停的酒店（同 Assign 红字 / Schedule check 的口径：need_a_look「No relay car stops…」带 round，按酒店合人数，A–Z）。 */
  const noCarByRound = data ? relayNoCarByRound(data) : {};

  function roundTitle(code: string): string {
    const l = data?.round_labels[code];
    return `${(l?.name ?? code).replace(/^Morning Relay · /, "")}${l?.when ? ` · ${l.when}` : ""}`;
  }

  /**
   * 先问服务端现在谁已经发过（拉名单之后别人可能发了），再按勾的人确认一次。
   * 只发勾的单；发过的只有勾了 Send anyway 才发。
   */
  async function askRound(code: string, sec?: TourSection) {
    // 131：Tour bus pick up 按团发，只看这个团的车和客人。
    const blocks = sec ? sec.blocks : (data?.rounds[code] ?? []);
    const guests = blocks.flatMap((b) => b.guests);
    const unit = sec ? sectionUnit(sec) : code;
    const what = sec ? sec.name : roundTitle(code);
    setLastUnit(unit);
    const fresh = uniq(
      guests
        .filter((g) => !g.sent && guestPick.chosen(g))
        .map((g) => g.order_number),
    );
    const again = uniq(
      guests.filter((g) => guestPick.again(g)).map((g) => g.order_number),
    );
    const crewNow = sec ? crewOf(sec) : null;
    const withCrew = !!crewNow?.some(crewPick.chosen);
    if (!fresh.length && !again.length && !withCrew) {
      setError(
        crewNow
          ? "Tick at least one guest, driver or guide."
          : "Tick at least one guest.",
      );
      return;
    }
    setChecking(unit);
    setError(null);
    try {
      const notices =
        sec && sec.tour !== null && crewNow
          ? await fetchHooverNotices(date, sec.tour)
          : null;
      // 只勾了司机 / 导游：客人那边不用问。
      const p: Partial<Awaited<ReturnType<typeof fetchRelaySendPreview>>> =
        fresh.length || again.length
          ? await fetchRelaySendPreview(date, code, sec?.tour)
          : {};
      const sentNow = new Set(p.already_sent_orders ?? []);
      const sentSincePull = fresh.filter((o) => sentNow.has(o));
      const wanted = [...fresh.filter((o) => !sentNow.has(o)), ...again];
      // 缺司机 / 没站点的车整车不发（后端 G108）：这些车上的客人不进「会发」，单独列在「不会发」里。
      const blockedOrders = new Set(
        (p.blocked_cars ?? []).flatMap((c) => c.orders),
      );
      const orders = wanted.filter((o) => !blockedOrders.has(o));
      const info = new Map<string, ConfirmGuest>();
      for (const b of blocks)
        for (const g of b.guests)
          info.set(g.order_number, {
            order: g.order_number,
            name: g.name,
            pax: g.pax,
            pickup: [g.pickup_time, g.pickup_location]
              .filter(Boolean)
              .join(" · "),
            car:
              [b.car.van, b.car.driver].filter(Boolean).join(" · ") ||
              "No vehicle",
            again: again.includes(g.order_number),
          });
      const rowOf = (o: string): ConfirmGuest =>
        info.get(o) ?? {
          order: o,
          name: "",
          pax: null,
          pickup: "",
          car: "",
          again: false,
        };
      const blocked = (p.blocked_cars ?? []).map((c) => ({
        car: c.car,
        problems: c.problems,
        rows: c.orders.filter((o) => wanted.includes(o)).map(rowOf),
      }));
      // 勾的客人全在被挡的车上：不弹确认框，写原因（Annie 2026-10-19「还是保留以前的写法吧」，没有 Send anyway 的入口）。
      // 131 按团发例外：没排车的团整节都在占位块上，不弹框就永远勾不到 Send anyway（节头写着「勾 Send anyway 才发」），
      // 所以照样弹，框里只有「Will NOT be sent」和 Send anyway；一个都没勾时发送键会报错、不发。
      const blockedOnly = !!sec && blocked.some((c) => c.rows.length);
      let crew: CrewConfirmPart | undefined;
      if (sec && sec.tour !== null && notices) {
        // 按重读的名单算：期间有人 / 自动发过的变成已发、默认不勾；换了司机的新人默认勾上。
        const now = crewOf(sec, notices) ?? [];
        const show = (l: CrewPerson[]) =>
          JSON.stringify(l.map((x) => [x.id, x.cars, x.why, x.sent_at]));
        setHoover((prev) => ({ ...prev, [sec.tour as number]: notices }));
        crew = {
          tour: sec.tour,
          notices,
          will: now.filter(crewPick.chosen),
          wont: now.filter((x) => !x.sent_at && !crewPick.chosen(x)),
          changed: show(now) !== show(crewNow ?? []),
        };
      }
      if (!orders.length && !blockedOnly && !crew?.will.length) {
        setError(
          blocked.length
            ? `None of the ticked guests in ${what} can be texted. ${blocked
                .map((c) => `${c.car}: ${c.problems.join("; ")}.`)
                .join(
                  " ",
                )} Fix the cars on the Assign tab and save, then send again.`
            : crew
              ? `No one ticked in ${what} can be sent to now. Check the list.`
              : `The ticked guests in ${what} were already sent by someone else. Click Refresh to see who sent them.`,
        );
        return;
      }
      const sentOrders = uniq(
        guests.filter((g) => g.sent && pickable(g)).map((g) => g.order_number),
      );
      setBlockAny(new Set());
      setConfirm({
        kind: "round",
        code,
        unit,
        tour: sec?.tour ?? null,
        perTour: !!sec,
        title: what,
        orders,
        sendRows: orders.map(rowOf),
        blocked,
        again: again.filter((o) => !blockedOrders.has(o)),
        alreadySent: sentOrders.length - again.length,
        sentSincePull,
        crew,
      });
      setCrewExtra("");
    } catch (e) {
      fail(e, "Could not check the round");
    } finally {
      setChecking(null);
    }
  }

  async function sendRound(
    code: string,
    orders: string[],
    again: string[],
    /** G129：勾了 Send anyway 的、被挡的车上的订单号（也在 orders 里）；anyAgain = 其中以前发过的。 */
    overridden: string[] = [],
    anyAgain: string[] = [],
    unit: string = code,
    tour: number | null = null,
    /** G491：Hoover 的司机 / 导游已经发出去了，客人这边被拒也不能写 Nothing was sent。 */
    crewSent = false,
  ): Promise<ActionResult> {
    // 131：按团发、整节都在被挡的车上又一个 Send anyway 都没勾：不发空名单（后端 400 Pick at least one guest）。
    if (!orders.length) {
      return {
        status: "error",
        message:
          "Tick Send anyway for at least one guest, or fix the bus on the Assign tab first.",
      };
    }
    try {
      // Send anyway 只重发「最近一次发送不晚于拉名单那一刻」的（拉名单之后别人又发过的照样跳过）。
      const resend = again.length && data?.checked_at ? again : [];
      const sendAnyway = uniq([...resend, ...overridden]);
      const res = await sendRelayRound(date, code, {
        order_numbers: orders,
        ...confirmDateField(date),
        // 131：tour_car 按团发只带这个团（勾的单 + tour）；orders 永远不空（askRound 先挡了）。
        ...(tour !== null ? { tour } : {}),
        ...(sendAnyway.length
          ? {
              send_anyway: sendAnyway,
              ...((resend.length || anyAgain.length) && data?.checked_at
                ? { preview_at: data.checked_at }
                : {}),
            }
          : {}),
      });
      setResults((r) => ({ ...r, [unit]: res }));
      setConfirm(null);
      await pull();
      return { status: "ok" };
    } catch (e) {
      if (isStatus(e, 401)) {
        onUnauthorized();
        return { status: "redirecting" };
      }
      // 400 / 409：服务端在发第一条之前就拒了，弹窗里写原因，可以再点。
      if (isStatus(e, 400) || isStatus(e, 409)) {
        if (crewSent) {
          setConfirm(null);
          await pull();
          setError(`${describeError(e)} The guests were not sent.`);
          return { status: "ok" };
        }
        return {
          status: "error",
          message: `${describeError(e)} Nothing was sent.`,
        };
      }
      // 断开 / 5xx：可能发了一部分。关掉弹窗、重拉一次看谁是 Sent；再发要重新点发送键（先问服务端几位）。
      setConfirm(null);
      await pull();
      setError(
        `${e instanceof TypeError ? "Lost contact with the server." : describeError(e)} Some messages may already have gone out — check which guests show Sent before sending again.`,
      );
      return { status: "ok" };
    }
  }

  /**
   * G491 Hoover Dam：先司机、再导游、最后客人，三份各自记结果，一份没发成不影响别的。
   * 一条都没发出去（都被后端拒了）才留在确认框里；已经发出去的不能写 Nothing was sent。
   */
  async function sendHoover(
    crew: CrewConfirmPart,
    unit: string,
    /** 发客人那一份；没勾客人 = null。 */
    guests: ((crewSent: boolean) => Promise<ActionResult>) | null,
  ): Promise<ActionResult> {
    const out: CrewResult = {};
    const refused: string[] = [];
    let sent = false;
    for (const kind of ["driver", "guide"] as const) {
      const keys = crew.will.filter((p) => p.kind === kind).map((p) => p.key);
      if (!keys.length) continue;
      const at =
        crew.notices[kind === "driver" ? "drivers" : "guides"].checked_at;
      const only = { tour: crew.tour, ...(at ? { preview_at: at } : {}) };
      const day = confirmDateField(date);
      try {
        out[kind] = {
          res:
            kind === "driver"
              ? await sendDriverNotice(date, keys, day, only)
              : await sendGuideNotice(date, keys, crewExtra.trim(), day, only),
        };
        sent = true;
      } catch (e) {
        if (isStatus(e, 401)) {
          onUnauthorized();
          return { status: "redirecting" };
        }
        const no = isStatus(e, 400) || isStatus(e, 409);
        const why =
          e instanceof TypeError
            ? "Lost contact with the server."
            : describeError(e);
        out[kind] = {
          error: no
            ? `${why} No ${kind}s were texted.`
            : `${why} Some ${kind}s may already have been texted. Check who shows Sent before sending again.`,
        };
        if (no) refused.push(why);
        else sent = true;
      }
    }
    if (!guests && !sent)
      return {
        status: "error",
        message: `${uniq(refused).join(" ")} Nothing was sent.`,
      };
    if (guests) {
      const g = await guests(sent);
      if (g.status === "error" && !sent)
        return {
          status: "error",
          message: uniq([...refused, g.message]).join(" "),
        };
      if (g.status === "redirecting") return g;
    }
    setCrewResults((r) => ({ ...r, [unit]: out }));
    setConfirm(null);
    if (!guests) await pull();
    return { status: "ok" };
  }

  /** keepError：发完重拉名单时别把「没发到谁」那句清掉。 */
  async function loadDrivers(keepError = false) {
    setLoadingDrivers(true);
    if (!keepError) setDriverError(null);
    try {
      const d = await fetchDriverNotice(date);
      setDrivers(d);
      setHint(d);
      // 每次列出名单（打开 Send、点 ↻ Refresh、发完重拉）都从默认开始：开 relay 车的人勾上、只开 Tour / Private 的不勾；
      // 只有 Send texts now 前的那次重读（askDrivers）保留这次的勾选。
      setSkipped(defaultSkipped(d.people));
    } catch (e) {
      fail(e, "Could not load the drivers", setDriverError);
    } finally {
      setLoadingDrivers(false);
    }
  }

  /**
   * 点 Send texts now：先重读名单（服务端按当时存好的排车发），确认框按重读的写；
   * 名单变了就把表换成新的，并在确认框里说一句。
   */
  async function askDrivers() {
    if (!drivers) return;
    setCheckingDrivers(true);
    setDriverError(null);
    try {
      const fresh = await fetchDriverNotice(date);
      const changed = driversKey(fresh) !== driversKey(drivers);
      setDrivers(fresh);
      setHint(fresh);
      // 列名单之后有人把司机页关了：Send 键跟着灰掉、旁边出那句，不弹确认框。
      if (fresh.page_open === false) return;
      // CCL 去掉、还没处理的车（Q1 B）：红框跟着出来，不弹确认框。
      if (fresh.ccl_removed?.length) return;
      const people = stepPeople(fresh.people, movedDrivers);
      const canSend = people.filter((p) => p.can_send && !personHeld(p)).length;
      if (!canSend) {
        setDriverError(
          changed
            ? "The driver list changed and no driver can be texted now. Check the table."
            : "No driver can be texted for this day.",
        );
        return;
      }
      // 重读后新出现的人按默认勾（别的人保留这次的勾选）。
      const known = new Set(drivers.people.map((p) => p.key));
      const dflt = defaultSkipped(fresh.people);
      const skipNow = new Set(skipped);
      for (const p of fresh.people)
        if (!known.has(p.key) && dflt.has(p.key)) skipNow.add(p.key);
      setSkipped(skipNow);
      const picked = pickedPeople(people, skipNow, personHeld);
      if (!picked.length) {
        setDriverError("No drivers selected.");
        return;
      }
      setConfirm({
        kind: "drivers",
        who: splitNotice(people, picked, personHolds),
        keys: picked.map((p) => p.key),
        changed,
        previewAt: fresh.checked_at,
      });
    } catch (e) {
      fail(e, "Could not check the drivers", setDriverError);
    } finally {
      setCheckingDrivers(false);
    }
  }

  async function sendDrivers(
    keys: string[],
    previewAt?: string,
  ): Promise<ActionResult> {
    try {
      const res = await sendDriverNotice(
        date,
        keys,
        confirmDateField(date),
        previewAt ? { preview_at: previewAt } : undefined,
      );
      setConfirm(null);
      setDriverNoContact(skippedLine(res));
      // G368：勾了但车不齐、没发的人（发送那一刻才发现，例如别人刚改过）也写进红字。
      const notSent = [
        res.failed.length
          ? `Not delivered to: ${res.failed.map((f) => `${f.name} (${f.error})`).join(", ")}`
          : null,
        blockedLine(res.blocked),
      ].filter(Boolean);
      if (notSent.length) setDriverError(notSent.join(" "));
      await loadDrivers(true);
      return { status: "ok" };
    } catch (e) {
      if (isStatus(e, 401)) {
        onUnauthorized();
        return { status: "redirecting" };
      }
      // 后端挡下（CCL 去掉的车还没处理，Q1 B）：关掉确认框、重读名单，红框出来。
      // 后端挡下（CCL 去掉的车还没处理，Q1 B）：关掉确认框、重读名单，红框出来。
      if (isStatus(e, 400) && errorCode(e) === CCL_REMOVED_CODE) {
        setConfirm(null);
        await loadDrivers(true);
        return { status: "ok" };
      }
      if (isStatus(e, 400) || isStatus(e, 409)) {
        return {
          status: "error",
          message: `${describeError(e)} Nothing was sent.`,
        };
      }
      // 断开 / 5xx：司机可能已经收到了（后端这里不查重，再点就再发一遍）。关掉弹窗、重拉名单看 Last sent。
      setConfirm(null);
      await loadDrivers(true);
      setDriverError(
        `${e instanceof TypeError ? "Lost contact with the server." : describeError(e)} Some drivers may already have been texted — check “Last sent” before sending again.`,
      );
      return { status: "ok" };
    }
  }

  // G215：司机页开关关着（只有明确 false 才算；旧后端不带这个字段照旧能发）。
  // G491：Hoover 那一份挪到 Tour bus pick up，这里只剩别的车；没挪成的照旧在这里。
  const driverList = stepPeople(drivers?.people ?? [], movedDrivers);
  const pageOff = drivers?.page_open === false;
  const driverCclGone = drivers?.ccl_removed ?? [];
  const driverIncomplete = drivers?.incomplete ?? [];
  const lastText = drivers ? lastSentText(drivers) : null;
  const canText = driverList.filter((p) => p.can_send && !personHeld(p));
  const picked = pickedPeople(driverList, skipped, personHeld);
  const driverHolds = holdsOfPeople(driverList, personHolds);
  const allPicked = canText.length > 0 && picked.length === canText.length;
  const driverMarks = !!drivers && hasMarks(drivers.people);

  function toggleDriver(key: string, on: boolean) {
    setSkipped((s) => {
      const next = new Set(s);
      if (on) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  /** 表头全选：只动能发的人（发不了的那几格本来就灰着、不勾）。 */
  function toggleAll(on: boolean) {
    setSkipped(on ? new Set() : new Set(canText.map((p) => p.key)));
  }

  /** 一次发送的结果（全站发送页的格式：结果数字 + 逐单表 + 被挡的车 / 跳过的）。unit = 存在 results 的哪一格。 */
  function resultView(unit: string, label: string, res: RoundResult) {
    return (
      // 发送结果照全站发送页的格式（同 Morning Pickup 发送页：结果数字 + 逐单表）。
      <div
        role="status"
        className="border-b-[0.5px] border-black/[.08] px-4 pt-3"
      >
        {/* 整轮只有被挡的车时 sent 是 0、results 空：不画「0 位」的结果卡，只写没发的车。 */}
        {res.results?.length || !res.blocked_cars?.length ? (
          <MorningResults
            sending={false}
            sendType={RELAY_SEND_TYPE}
            orders={(res.results ?? []).map((r) => r.order)}
            results={res.results ?? []}
            alreadySent={res.already_sent}
            label={label}
            stop={null}
            onClose={() =>
              setResults((r) => {
                const next = { ...r };
                delete next[unit];
                return next;
              })
            }
          />
        ) : null}
        {res.blocked_cars?.length ? (
          <div data-relay-blocked className={cn(RED_BOX, "max-w-none")}>
            <b className="block">
              {res.results?.length
                ? "These cars were not sent"
                : "Nothing was sent for these cars"}
            </b>
            {res.blocked_cars.map((c, i) => (
              // 占位块（没排车的团）car_id 是 null：同一天两个这样的团不能撞 key。
              <div key={`${c.car_id ?? "nocar"}-${i}`}>
                {c.car}: {c.problems.join("; ")} —{" "}
                {c.orders.length
                  ? `orders ${c.orders.join(", ")}`
                  : "no guests"}
              </div>
            ))}
            <div className="text-[11.5px]">
              Fix the car on the Assign tab and save, then send this round.
            </div>
            {!res.results?.length ? (
              <button
                type="button"
                onClick={() =>
                  setResults((r) => {
                    const next = { ...r };
                    delete next[unit];
                    return next;
                  })
                }
                className="mt-1 text-[12px] underline"
              >
                Dismiss
              </button>
            ) : null}
          </div>
        ) : null}
        {res.failed ? (
          <p className="-mt-2 mb-3 text-[12px] text-[#b3261e]">
            The booking team gets an email about the failed ones.
          </p>
        ) : null}
        {res.already_sent_orders?.length || res.resent?.length ? (
          <div data-relay-skipped className={YELLOW_BOX}>
            {res.already_sent_orders?.length ? (
              <div>
                Skipped, already sent: {res.already_sent_orders.join(", ")}.
              </div>
            ) : null}
            {res.resent?.length ? (
              <div>Sent again (Send anyway): {res.resent.join(", ")}.</div>
            ) : null}
          </div>
        ) : null}
        {res.not_on_round?.length ? (
          <div data-relay-not-on-round className={cn(RED_BOX, "max-w-none")}>
            Not on this round any more, not sent: {res.not_on_round.join(", ")}.
          </div>
        ) : null}
      </div>
    );
  }

  // G129：确认框里被挡的车上勾了 Send anyway 的客人（会跟着发出去）。
  const anyRows =
    confirm?.kind === "round"
      ? confirm.blocked
          .flatMap((c) => c.rows)
          .filter((r) => blockAny.has(r.order))
      : [];
  /** 「2 drivers, 1 guide, 3 orders, 7 pax」；没有司机 / 导游时照旧「3 guests」。 */
  const sendCount =
    confirm?.kind !== "round"
      ? ""
      : confirm.crew?.will.length
        ? peopleCount(
            confirm.crew.will,
            confirm.orders.length + anyRows.length,
            [...confirm.sendRows, ...anyRows].reduce(
              (k, r) => k + (r.pax || 0),
              0,
            ),
          )
        : plural(confirm.orders.length + anyRows.length, "guest");
  const crewExtraMax =
    confirm?.kind === "round"
      ? confirm.crew?.notices.guides.extra_max
      : undefined;
  const crewExtraOff =
    confirm?.kind === "round" &&
    !!confirm.crew?.will.some((p) => p.kind === "guide") &&
    guideExtraState(crewExtra, crewExtraMax).blocked;

  /** Tour bus pick up / Sent automatically 里的一个团。 */
  function tourSection(sec: TourSection) {
    const unit = sectionUnit(sec);
    const r = results[unit];
    return (
      <TourSectionRows
        key={unit}
        sec={sec}
        cars={tourCars}
        color={resolveTourColor(
          sec.tour !== null ? tourColors?.[sec.tour] : null,
          sec.name,
        )}
        pick={guestPick}
        hoover={sec.tour !== null && hooverIds.has(sec.tour)}
        auto={noteOf(sec)}
        own={
          isAutoSec(sec)
            ? {
                open: autoOpen.has(unit),
                onOpen: (on) => toggleIn(setAutoOpen)(unit, on),
                manual: manual.has(unit),
                onManual: (on) => toggleIn(setManual)(unit, on),
                error: lastUnit === unit ? error : null,
              }
            : null
        }
        crew={crewOf(sec)}
        crewError={sec.tour !== null ? hooverErrors[sec.tour] : undefined}
        crewPick={crewPick}
        crewResult={
          crewResults[unit] ? (
            <CrewResultView
              result={crewResults[unit]}
              onClose={() =>
                setCrewResults((x) => {
                  const next = { ...x };
                  delete next[unit];
                  return next;
                })
              }
            />
          ) : null
        }
        checking={checking === unit}
        held={sectionHolds(sec)}
        canSend={checking === null && !disabled}
        onSend={() => void askRound("tour_car", sec)}
        result={r ? resultView(unit, `${sec.name} · ${date}`, r) : null}
      />
    );
  }

  return (
    <>
      {autoSecs.map((sec) => (
        <AutoAlert
          key={sectionUnit(sec)}
          name={sec.name}
          lines={noteOf(sec)?.lines ?? []}
          onGo={goHoover}
        />
      ))}
      {needLook}
      <StepBox
        n={1}
        // Send to guide（Annie 2026-10-30「1. 动手」，preview Q1 A）：导游放进 Step 1，司机那块下面。
        title="Send to drivers & guides"
        desc={
          <>
            <p>
              <b>What they get:</b> one text message with a link. The link opens{" "}
              <b>their own page on their phone</b>: the bus they are on and the
              guests on it for this day.
            </p>
            <p>
              Drivers get the driver page, guides get the guide page. Guests get
              nothing from this step. The lists below show who will get it
              before anything is sent.
            </p>
          </>
        }
      >
        {drivers ? (
          <NotTextedLine
            people={driverList}
            who="driver"
            holdsOf={personHolds}
          />
        ) : null}
        {guideHint ? (
          <NotTextedLine
            people={stepPeople(guideHint.people, movedGuides)}
            who="guide"
            holdsOf={personHolds}
          />
        ) : null}
        {hint ? (
          <OutgoingTexts text={hint.text} guideText={guideHint?.text} />
        ) : null}
        <div className="flex flex-wrap items-baseline gap-3">
          {/* 打开就列好（题 7 A）；↻ Refresh 重读司机、导游两份名单，不发。真正发送是下面的 Send texts now。 */}
          <button
            type="button"
            data-refresh-lists
            disabled={loadingDrivers || disabled}
            onClick={refreshLists}
            className={RP_BTN_WHITE}
          >
            {loadingDrivers ? "Loading…" : "↻ Refresh"}
          </button>
        </div>
        {loadingDrivers && !drivers ? (
          <p className={cn(RP_HINT, "m-0")}>Loading the drivers…</p>
        ) : null}

        <details className={RP_HOWTO}>
          <summary className={HOWTO_SUMMARY}>
            📖 How to use — Send to drivers &amp; guides
          </summary>
          <ol className={HOWTO_OL}>
            <li>
              The drivers and the guides are listed in two tables. Each table
              has its own Send texts now. Click Refresh to read the lists again.
            </li>
            <li>
              Drivers with a Morning Relay car are ticked; tick or untick
              anyone. All guides who can be texted are ticked.
            </li>
            {hooverReady ? (
              <>
                <li data-howto-hoover>
                  Hoover Dam drivers and guides are not in these tables. They
                  are listed with the Hoover Dam guests in {hooverPlace} below.
                </li>
                <li data-howto-hoover>
                  Someone who has a Morning Relay and a Hoover Dam car the same
                  day is in both places. Send the relay text from here as usual.
                  The Hoover Dam text goes out from {hooverPlace}.
                </li>
              </>
            ) : null}
            <li>
              A driver or guide with no mobile number is listed with the reason.
              On Assign, add their name and number in Drivers &amp; guides, then
              click Refresh.
            </li>
            <li>
              Guides: you can add a short line after the link. It must fit in
              one text message and use plain English letters.
            </li>
            {/* G368（后端 2c 契约 2026-12-02）：缺司机 / Bus # / 导游的车上的人不发，别人照发。 */}
            <li data-howto-incomplete>
              Every vehicle needs a driver and a bus number, and a Bus Tour
              vehicle also needs a guide; if the driver guides too, pick Driver
              &amp; Guide. An empty guide box counts as no guide. A red box
              lists the vehicles that aren&rsquo;t complete. The drivers and
              guides on them can&rsquo;t be ticked and aren&rsquo;t texted until
              you fill them in; everyone else is texted as usual.
            </li>
            {/* 2026-12-22 方案 A（Annie「dispatch同意推荐，动手」）：没存只挡那个团的人。 */}
            <li data-howto-send-hold>
              A driver or guide on a tour with unsaved changes on the Assign tab
              can&rsquo;t be ticked until you save that tour; the red note takes
              you to the vehicle. Everyone else can be texted.
            </li>
            <li>You can only send for today or tomorrow.</li>
            <li data-howto-other-day>
              If the day you are sending for is not today (Los Angeles time), a
              box shows that day in large red letters. Click &ldquo;Yes, I need
              to send for …&rdquo; only if you really mean to send for that day;
              Cancel sends nothing.
            </li>
            {/* G266 preview 题 5 A（第 9 条 Notes 等 ② 上了再加）。 */}
            {driverMarks ? (
              <>
                <li data-howto-sent-marks>
                  Each driver and guide shows &ldquo;Sent by Annie on Oct 5,
                  9:53 PM&rdquo; once a text went out to them for this day, or
                  &ldquo;Not sent&rdquo;.
                </li>
                <li>
                  Only the people you ticked and texted are marked Sent. To text
                  someone you missed, tick only that person and click Send texts
                  now.
                </li>
                <li>
                  If a text failed, that person stays &ldquo;Not sent&rdquo;.
                  Check their mobile number in Human Resource, then send to them
                  again.
                </li>
              </>
            ) : null}
          </ol>
        </details>

        {driverError ? (
          <p role="alert" className={cn(DARK_ERR, "m-0")}>
            {driverError}
          </p>
        ) : null}
        {driverNoContact ? (
          <p data-driver-no-contact className="m-0 text-[12.5px] text-white/60">
            {driverNoContact}
          </p>
        ) : null}

        {drivers ? (
          <Box
            label="Send to driver"
            title="Send to driver"
            sub={`${plural(picked.length, "driver")} selected. ${lastText ?? "Not sent yet for this day."}`}
            action={
              <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                {pageOff ? (
                  <span
                    data-driver-page-off
                    className="text-[12.5px] text-[#6b7280]"
                  >
                    {drivers.page_off_text}
                  </span>
                ) : null}
                <button
                  type="button"
                  disabled={
                    pageOff ||
                    driverCclGone.length > 0 ||
                    !picked.length ||
                    checkingDrivers ||
                    waitHoover(drivers.people) ||
                    disabled
                  }
                  onClick={() => void askDrivers()}
                  className={RP_BTN_SEND}
                >
                  {checkingDrivers ? "Checking…" : "Send texts now"}
                </button>
              </span>
            }
          >
            <PeopleHoldNote units={driverHolds} who="drivers" />
            <CclRemovedBlock cars={driverCclGone} />
            <IncompleteBlock cars={driverIncomplete} />
            {/* Relay 助理（后端 migrate_v206）：勾了没选人的车，只提示、不拦 Send。 */}
            {drivers.assistant_missing?.length ? (
              <div data-assistant-missing className="px-[18px] pt-3">
                <div className={cn(YELLOW_BOX, "mb-0")}>
                  {drivers.assistant_missing.map((c) => (
                    <div key={c.assignment_id}>{assistantMissingText(c)}</div>
                  ))}
                </div>
              </div>
            ) : null}
            {driverList.length ? (
              <Table
                head={
                  driverMarks
                    ? ["Driver", "Sent", "Mobile", "Runs", "Can text?"]
                    : ["Driver", "Mobile", "Runs", "Can text?"]
                }
                lead={
                  <input
                    type="checkbox"
                    aria-label="Select all drivers"
                    checked={allPicked}
                    disabled={!canText.length}
                    onChange={(e) => toggleAll(e.target.checked)}
                  />
                }
              >
                {driverList.map((p) => {
                  const held = p.can_send ? personHolds(p) : [];
                  const ok = p.can_send && !held.length;
                  return (
                    <tr
                      key={p.key}
                      data-key={p.key}
                      data-held={held.length ? "" : undefined}
                      // 旧 `.rp-t tr.off td`：发不了的那行灰字。G266：发过的整行淡黄。
                      className={cn(
                        ok ? "" : "text-[#9ca3af]",
                        driverMarks && p.sent_at && SENT_ROW,
                      )}
                    >
                      <td className={cn(TD, RP_PAD, CHK_CELL)}>
                        <input
                          type="checkbox"
                          aria-label={`Text ${p.name}`}
                          checked={ok && !skipped.has(p.key)}
                          disabled={!ok}
                          onChange={(e) =>
                            toggleDriver(p.key, e.target.checked)
                          }
                        />
                      </td>
                      <td className={cn(TD, RP_PAD)}>{p.name}</td>
                      {driverMarks ? (
                        <td className={cn(TD, RP_PAD)}>
                          <SentMark p={p} />
                        </td>
                      ) : null}
                      <td className={cn(TD, RP_PAD, MONO)}>{p.phone || "—"}</td>
                      <td className={cn(TD, RP_PAD)}>
                        {p.cars.map((c, j) => (
                          <div key={j}>{driverRunText(c)}</div>
                        ))}
                      </td>
                      <td
                        className={cn(
                          TD,
                          held.length
                            ? "text-[12px] font-semibold text-[#b3261e]"
                            : p.can_send
                              ? ""
                              : "text-[12px] text-[#8a5a00]",
                        )}
                      >
                        {held.length ? (
                          <HoldCell units={held} />
                        ) : p.can_send ? (
                          "Yes"
                        ) : (
                          p.why
                        )}
                      </td>
                    </tr>
                  );
                })}
              </Table>
            ) : (
              <p className={RP_EMPTY}>
                {movedDrivers.size
                  ? "No other drivers on the schedule for this day."
                  : "No drivers on the schedule for this day."}
              </p>
            )}
            {movedDrivers.size ? pointer("drivers") : null}
          </Box>
        ) : null}

        <GuideBox
          date={date}
          listKey={guideListKey}
          disabled={disabled}
          holdsOf={personHolds}
          moved={movedGuides}
          pointer={pointer("guides")}
          waiting={waitHoover}
          onUnauthorized={onUnauthorized}
          onLoaded={setGuideHint}
        />
      </StepBox>

      <StepBox
        n={2}
        title="Morning Relay — send to guests"
        desc="Send hotel guests their morning pickup reminder by SMS and email. Guests go to the 1st or 2nd Round by their tour, on the car that stops at their hotel."
      >
        <div className="flex flex-wrap items-baseline gap-3">
          {/* 打开就取（题 8 A）；↻ Refresh 再取一次（只读，不发）。 */}
          <button
            type="button"
            data-refresh-guests
            disabled={pulling || disabled}
            onClick={() => void pull()}
            className={RP_BTN_WHITE}
          >
            {pulling ? "Loading…" : "↻ Refresh"}
          </button>
          <span className={RP_SUB}>
            {dirty
              ? `${notSavedCount(unsavedCars)}. This list is the saved schedule.`
              : "From the Morning Relay cars and hotels saved on the Assign tab."}
          </span>
        </div>

        {/* 第 7 件 ①（Annie 2026-12-04「改完动手」）：勾的意思写明白，三轮共用一句；手机一行 + More。 */}
        <p data-relay-tick-note className="m-0 text-[13px] text-[#e2e8f0]">
          <PhoneOneLine>
            Ticked guests get the morning pickup reminder (text and email) when
            you click Preview &amp; send. Nothing goes out until you confirm in
            the preview. Untick anyone who should not get it. Guests already
            sent are not ticked: tick Send anyway to send it again.
          </PhoneOneLine>
        </p>

        <details className={RP_HOWTO}>
          <summary className={HOWTO_SUMMARY}>
            📖 How to use — Morning Relay
          </summary>
          <ol className={HOWTO_OL}>
            <li>
              The guests are listed from the saved schedule and today&rsquo;s
              tour manifests. First fix the guests in Need a look at the top,
              then Preview &amp; send for the 1st or 2nd Round — only ticked
              guests are sent. Click Refresh after changing the Assign tab. A
              car needs a driver, a bus number and at least one pickup stop (a
              Bus Tour car also needs a guide or Driver &amp; Guide), or its
              guests are not sent the reminder.
            </li>
            <li data-howto-need-look>
              Need a look: these guests will NOT get the reminder until the
              problem is fixed. The What to do column says what to fix for each
              guest. No car at the hotel: add the hotel to a car of that round
              on the Assign tab and Save; the list loads again. Hotel not
              recognised: add the spelling to that hotel&rsquo;s Aliases in
              Settings › Pickup Locations, then click Refresh here; if the guest
              wrote a place we don&rsquo;t pick up from, call the guest and
              correct the pickup location on the booking in Rezdy. Pickup time
              missing: correct the pickup time on the booking in Rezdy. After a
              change in Rezdy, reload the Dispatch page so the guest list syncs
              again from Main manifest.
            </li>
            <li>
              Tour bus pick up is sent one tour at a time. Each tour has its own
              section in its Bus Manifest colour and its own Preview &amp; send,
              which sends only the ticked guests of that tour. Send each tour
              when it is due.
            </li>
            {hooverReady ? (
              <>
                <li data-howto-hoover>
                  {autoSecs.length
                    ? "Hoover Dam is in Sent automatically, at the bottom of this page. Click its name to see the list. "
                    : "Hoover Dam is the last tour in Tour bus pick up. "}
                  Its drivers (blue) and guides (purple) are listed under their
                  bus, above the guests. Someone who is both is on one line,
                  Driver &amp; Guide, and gets one text with the link to the
                  driver page. Guests get the morning pickup reminder (text and
                  email). Drivers and guides get a text with the link to their
                  page.
                </li>
                <li data-howto-hoover>
                  The line next to or under the name says when it sends by
                  itself. If it is red, fix what it says.
                </li>
                <li data-howto-hoover>
                  To send it yourself,{" "}
                  {autoSecs.length ? "tick Send manually, then " : ""}click
                  Preview &amp; send. It goes to everyone ticked in the list:
                  guests, drivers and guides. People already sent are skipped at
                  the automatic time. Tick Send anyway to send to someone again.
                </li>
                <li data-howto-hoover>
                  To add a line to the guides&rsquo; text, type it in the
                  preview box before you send. It must fit in one text message
                  and use plain English letters. Only guides get it, not drivers
                  or Driver &amp; Guide. The automatic text goes out without it.
                </li>
                <li data-howto-hoover>
                  If you change a Hoover Dam driver or guide after the automatic
                  time, send to the new person manually.
                </li>
              </>
            ) : null}
            {/* 2026-12-22 方案 A（Annie「dispatch同意推荐，动手」）：没存只挡涉及的团 / 轮。放在第 1、2 条之后（第 7 件 ④ 的检查认前两条的位置）。 */}
            <li data-howto-send-hold>
              Sending uses the saved schedule. If a tour or the Morning Relay
              has unsaved changes on the Assign tab, only the sends that include
              it are off, with a red note saying which one: a tour&rsquo;s own
              Preview &amp; send, and the whole round if any tour in that round
              (or the Morning Relay cars) is not saved. Save it on the Assign
              tab; everything else can still be sent. The yellow bar at the top
              lists each vehicle that isn&rsquo;t saved: click one (or Back to
              Assign) to go straight to it on the Assign tab, where a note on
              the vehicle says what changed or why it couldn&rsquo;t be saved.
              The links in the red notes go there too.
            </li>
            <li data-howto-other-day>
              If the day you are sending for is not today (Los Angeles time),
              Preview &amp; send shows a box with that day in large red letters.
              Click &ldquo;Yes, I need to send for …&rdquo; only if you really
              mean to send for that day; Cancel sends nothing.
            </li>
            <li>
              Guests who already got the reminder are skipped. Tick Send anyway
              to send it again (for example Changed after sent).
            </li>
            <li>
              Driver changed after guests got the reminder? Change the driver on
              the Assign tab and Save. Their tracking links then follow the new
              driver, so you don&rsquo;t need to send it again. Their row says
              &ldquo;Driver changed after send — link now follows …&rdquo;.
              Guest links use the driver saved in Dispatch, so make sure each
              car has the right driver.
            </li>
            <li>
              A car marked No tracking has no live GPS. Its guests still get the
              reminder and the link to check in; the SMS and email don&rsquo;t
              mention live tracking. Nothing is blocked.
            </li>
            <li>
              Under each car, guests are grouped by hotel. Use the button on a
              hotel&rsquo;s bar to select or deselect everyone not sent yet at
              that hotel. For guests already sent at that hotel, Send anyway
              (all) ticks them all to send to them again. Select all never ticks
              guests who were already sent.
            </li>
          </ol>
        </details>

        {error ? (
          <p role="alert" className={cn(DARK_ERR, "m-0")}>
            {error}
          </p>
        ) : null}

        {data ? (
          <>
            {/* 第 7 件 ⑤（Annie 2026-12-04「Need a look的位置太底了…应该在发送之前解决…放在最高处。改完动手」）：
                整块挪到各轮框上面；② 每单加 What to do；⑥ 0 单收成一行（框头 Nothing to check.，不出空表）。
                Send 标签最顶上的 G307 提醒（dispatch-view）照旧：只写单数 + View ›，不列单，不重复。 */}
            <Box
              label="Need a look"
              title="Need a look"
              sub={
                data.need_a_look.length
                  ? `${plural(data.need_a_look.length, "order")} · these guests will not get the reminder until you fix what the last column says`
                  : "Nothing to check."
              }
              phoneSub={
                data.need_a_look.length
                  ? `${plural(data.need_a_look.length, "order")} · not sent until fixed`
                  : undefined
              }
            >
              {data.need_a_look.length ? (
                <>
                  <div className="max-sm:hidden">
                    <Table
                      head={[...GUEST_HEAD.slice(0, 6), "Why", "What to do"]}
                    >
                      {data.need_a_look.map((g, i) => (
                        <GuestRow key={i} g={g} why={g.reason} todo />
                      ))}
                    </Table>
                  </div>
                  <div data-need-look-cards className="sm:hidden">
                    {data.need_a_look.map((g, i) => (
                      <NeedLookCard key={i} g={g} />
                    ))}
                  </div>
                </>
              ) : null}
            </Box>
            {ROUNDS.map(([code, label]) => {
              // 会自动发的团挪到最下面 Sent automatically，这里不算它的单数。
              const cars =
                code === "tour_car"
                  ? byTour.flatMap((sec) => sec.blocks)
                  : (data.rounds[code] ?? []);
              const all = cars.flatMap((b) => b.guests);
              const badCars = cars.filter((b) => b.car.problems?.length);
              const waiting = all.filter((g) => !g.sent).length;
              const fresh = all.filter((g) => pickable(g) && !g.sent);
              const done = all.filter((g) => pickable(g) && g.sent);
              const ticked = all.some((g) => guestPick.chosen(g));
              const allFresh =
                fresh.length > 0 && fresh.every((g) => guestPick.chosen(g));
              const allAgain =
                done.length > 0 && done.every((g) => guestPick.again(g));
              const res = results[code];
              // 2026-12-22 方案 A：这一轮涉及的单元（Morning Relay + 这轮客人的团）有没存的就灰这一轮；Tour bus pick up 按团在节头看。
              const held = code !== "tour_car" ? roundHolds(code) : [];
              // Annie 12-24「send页面也用红框…亮红框，红字提醒，然后点击fix it直接跳到assign页面红字提醒那里」→「可以把这个红框放到那个round的上面么」：
              // 这一轮有客人、没车停的酒店（同一次 relay-pull 的 need_a_look，按已存的排车；Assign 上没存的改动不算），放在这一轮的框上面。
              // 不拦发送；一家都没有不出。手机上全文显示（报错类不收）。
              const noCar =
                code !== "tour_car" ? (noCarByRound[code] ?? []) : [];
              return (
                <Fragment key={code}>
                  {noCar.length ? (
                    <div
                      role="alert"
                      data-send-nocar={code}
                      className={cn(
                        NOCAR_BOX,
                        "flex flex-wrap items-center gap-x-3 gap-y-2",
                      )}
                    >
                      <span className="mr-auto min-w-0">
                        Hotels with guests but no relay car:{" "}
                        {noCar.map((h) => `${h.name} (${h.pax})`).join(", ")}.
                        These guests will not get the morning reminder.
                      </span>
                      {onFixNoCar ? (
                        <button
                          type="button"
                          data-send-nocar-fix={code}
                          onClick={() => onFixNoCar(code)}
                          className={TM_BTN}
                        >
                          Fix it
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  <Box
                    label={roundTitle(code)}
                    title={roundTitle(code)}
                    sub={`${plural(all.length, "order")}, ${paxOf(all)} pax · ${waiting} not sent the morning reminder yet`}
                    action={
                      <span className="flex flex-wrap items-center gap-2.5">
                        {code === "relay_2" && onCopyFirstRound ? (
                          // 第 2 轮还没排车：同 Assign 那里的 Copy 1st Round（白键，不是提交）。
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={onCopyFirstRound}
                            className={ADDVAN}
                          >
                            Copy 1st Round
                          </button>
                        ) : null}
                        {/* 131：Tour bus pick up 没有整轮的键，每个团在自己那一节发。 */}
                        {code !== "tour_car" ? (
                          <button
                            type="button"
                            data-round-send={code}
                            disabled={
                              !ticked ||
                              checking !== null ||
                              disabled ||
                              held.length > 0
                            }
                            onClick={() => void askRound(code)}
                            className={RP_BTN_GREEN}
                          >
                            {checking === code ? "Checking…" : label}
                          </button>
                        ) : null}
                      </span>
                    }
                  >
                    {/* v3：红字从卡头挪到卡头下面单独一行，放进红框。 */}
                    {held.length ? (
                      <div className="border-b border-[#e5e7eb] px-[18px] pt-2.5 pb-0.5">
                        <p role="alert" data-send-hold className={HOLD_BOX}>
                          <HoldLine units={held} />
                        </p>
                      </div>
                    ) : null}
                    {res && code !== "tour_car"
                      ? resultView(code, `${roundTitle(code)} · ${date}`, res)
                      : null}
                    {cars.length ? (
                      <Table
                        head={GUEST_HEAD}
                        lead={
                          // 131：Tour bus pick up 各团分开发，整轮的全选没意义：每一节的节头各有一个。
                          code === "tour_car" ? (
                            <span aria-hidden />
                          ) : (
                            <input
                              type="checkbox"
                              aria-label={`Select all not sent in ${roundTitle(code)}`}
                              checked={allFresh}
                              disabled={!fresh.length}
                              onChange={(e) =>
                                guestPick.setChosen(fresh, e.target.checked)
                              }
                            />
                          )
                        }
                        tail={
                          done.length ? (
                            <label className={SEND_ANYWAY_ALL}>
                              <input
                                type="checkbox"
                                aria-label={`Send anyway to everyone already sent in ${roundTitle(code)}`}
                                checked={allAgain}
                                onChange={(e) =>
                                  guestPick.setAgain(done, e.target.checked)
                                }
                              />
                              Send anyway (all)
                            </label>
                          ) : (
                            ""
                          )
                        }
                      >
                        {code === "tour_car"
                          ? byTour.map(tourSection)
                          : cars.map((b) => (
                              <CarRows
                                // 2026-11-12 TI：没排车的团是占位块（car.id null），用团的 manifest_id 区分。
                                key={
                                  b.car.id ??
                                  `nocar-${b.car.manifest_id ?? b.car.tour_name ?? ""}`
                                }
                                car={b.car}
                                guests={b.guests}
                                pick={guestPick}
                                prefix={
                                  code === "tour_car"
                                    ? tourCarPrefix(b, cars)
                                    : ""
                                }
                                // Relay list 只排两轮（Hoover 的 Tour bus pick up 不印，Annie「用他的bus manifest就好了」）。
                                onPrint={
                                  code !== "tour_car" &&
                                  b.car.id &&
                                  b.guests.length
                                    ? () => openRelayList(b.car.id)
                                    : undefined
                                }
                              />
                            ))}
                      </Table>
                    ) : (
                      <p className={RP_EMPTY}>No cars in this round.</p>
                    )}
                    {badCars.length ? (
                      <p
                        data-relay-blocked-note
                        className="m-0 px-[18px] py-2 text-[12.5px] text-[#b3261e]"
                      >
                        {plural(badCars.length, "car")} blocked (
                        {badCars
                          .map(
                            (b) =>
                              b.car.van ||
                              (b.car.id != null
                                ? `#${b.car.id}`
                                : b.car.tour_name ||
                                  b.guests[0]?.tour ||
                                  "This tour"),
                          )
                          .join(", ")}
                        ): their guests will not get the reminder. Fix them on
                        the Assign tab and save.
                      </p>
                    ) : null}
                  </Box>
                </Fragment>
              );
            })}
            {data.departure ? (
              <p className={cn(RP_SUB, "m-0")}>
                {plural(data.departure, "order")} board at the tour bus
                departure point and are not in the relay.
              </p>
            ) : null}
          </>
        ) : null}
      </StepBox>

      {/* 那天没有 Hoover Dam ⇒ 整节不出；有、但开关关着 ⇒ 只写一句，它照旧在 Tour bus pick up。 */}
      {data?.hoover_auto && hooverIds.size ? (
        <AutoSection>
          {autoSecs.length ? autoSecs.map(tourSection) : <NoAutoTours />}
        </AutoSection>
      ) : null}

      {relayList.dialog}

      {confirm?.kind === "round" ? (
        <ConfirmDialog
          title={
            confirm.perTour
              ? `Send ${confirm.title} · ${sendCount}`
              : `Preview & send · ${confirm.title}`
          }
          confirmLabel={`Send to ${sendCount}`}
          confirmDisabled={crewExtraOff}
          submit
          busyLabel="Sending…"
          wide
          sendFor={{
            date,
            what: confirm.crew?.will.length
              ? `the ${confirm.title} messages to ${sendCount}`
              : `the ${confirm.title} reminder to ${sendCount}`,
          }}
          onClose={() => setConfirm(null)}
          onConfirm={() => {
            const guests = (crewSent = false) =>
              sendRound(
                confirm.code,
                [...confirm.orders, ...anyRows.map((r) => r.order)],
                confirm.again,
                anyRows.map((r) => r.order),
                anyRows.filter((r) => r.again).map((r) => r.order),
                confirm.unit,
                confirm.tour,
                crewSent,
              );
            return confirm.crew?.will.length
              ? sendHoover(
                  confirm.crew,
                  confirm.unit,
                  confirm.orders.length + anyRows.length > 0 ? guests : null,
                )
              : guests();
          }}
        >
          {confirm.crew ? (
            <>
              {confirm.crew.changed ? (
                <p className="font-medium text-[#8a5a00]">
                  The driver or guide list changed since it was shown. This is
                  the current list.
                </p>
              ) : null}
              <p>
                For <b>{date}</b>. Check who gets it:
              </p>
              <CrewConfirm kind="driver" crew={confirm.crew.will} />
              <CrewConfirm kind="guide" crew={confirm.crew.will}>
                {crewExtraMax != null ? (
                  <GuideExtraField
                    id={`hoover-guide-extra-${date}`}
                    value={crewExtra}
                    onChange={setCrewExtra}
                    max={crewExtraMax}
                  />
                ) : null}
                <p
                  data-guide-sms-preview
                  className="rounded-[8px] border border-black/10 bg-[#f8fafc] px-3 py-2 text-[12.5px] night:text-[#1a1a1a]"
                >
                  <b>Text:</b>{" "}
                  {confirm.crew.notices.guides.preview_text ??
                    confirm.crew.notices.guides.text}
                  {crewExtra.trim() ? ` ${crewExtra.trim()}` : ""}
                </p>
                {confirm.crew.will.some((p) => p.both) ? (
                  <p data-crew-both-note>
                    {andList(
                      confirm.crew.will
                        .filter((p) => p.both)
                        .map((p) => p.name),
                    )}{" "}
                    (Driver &amp; Guide) gets the driver text, without this
                    line.
                  </p>
                ) : null}
              </CrewConfirm>
              <CrewWont crew={confirm.crew.wont} />
              {confirm.crew.will.some((p) => p.sent_at) ? (
                <p data-crew-again-note>
                  Already texted, will get it again:{" "}
                  {confirm.crew.will
                    .filter((p) => p.sent_at)
                    .map((p) => p.name)
                    .join(", ")}
                  .
                </p>
              ) : null}
              {confirm.sendRows.length ? (
                <p>Guests get the Morning Pickup reminder (SMS + Email):</p>
              ) : null}
            </>
          ) : (
            <p>
              Send the Morning Pickup reminder (SMS + Email) for <b>{date}</b>.
              Check who gets it:
            </p>
          )}
          {/* 131：整节都在被挡的车上时没有「会发」的人，不画空表。 */}
          {confirm.sendRows.length ? (
            <div data-will-send>
              <b className="mb-1 block text-[#14532d]">
                Will be sent ·{" "}
                {plural(confirm.sendRows.length + anyRows.length, "guest")}
              </b>
              <ConfirmTable rows={confirm.sendRows} showCar />
            </div>
          ) : null}
          {confirm.blocked.length ? (
            <div data-will-not-send className={cn(RED_BOX, "max-w-none")}>
              <b className="block">
                Will NOT be sent ·{" "}
                {plural(
                  confirm.blocked.reduce((n, c) => n + c.rows.length, 0) -
                    anyRows.length,
                  "guest",
                )}{" "}
                ({plural(confirm.blocked.length, "car")} blocked)
              </b>
              {confirm.blocked.map((c, i) => (
                <div key={i} className="mt-1.5">
                  <div className="font-semibold">
                    {c.car}: {c.problems.join("; ")}
                  </div>
                  {c.rows.length ? (
                    <ConfirmTable
                      rows={c.rows}
                      anyway={{
                        checked: blockAny,
                        onChange: (orders, on) =>
                          setBlockAny((s) => {
                            const n = new Set(s);
                            for (const o of orders) {
                              if (on) n.add(o);
                              else n.delete(o);
                            }
                            return n;
                          }),
                      }}
                    />
                  ) : (
                    <div className="text-[11.5px]">No guests on this car.</div>
                  )}
                </div>
              ))}
            </div>
          ) : null}
          {anyRows.length ? (
            <div data-send-anyway-note className={cn(YELLOW_BOX, "max-w-none")}>
              <b>{plural(anyRows.length, "guest")}</b> will go out even though
              their car is blocked:{" "}
              {confirm.blocked
                .flatMap((c) => {
                  const orders = c.rows
                    .filter((r) => blockAny.has(r.order))
                    .map((r) => r.order);
                  return orders.length
                    ? [
                        `${c.car}: ${c.problems.join("; ")} (${orders.join(", ")})`,
                      ]
                    : [];
                })
                .join(" · ")}
              . This is recorded in Send Log.
            </div>
          ) : null}
          {confirm.again.length ? (
            <p>
              {confirm.orders.length - confirm.again.length} not sent yet ·{" "}
              <b>{confirm.again.length} again</b> (Send anyway:{" "}
              {confirm.again.join(", ")}).
            </p>
          ) : null}
          {confirm.alreadySent ? (
            <p>{confirm.alreadySent} already sent before will be skipped.</p>
          ) : null}
          {confirm.sentSincePull.length ? (
            <p className="font-medium text-[#8a5a00]">
              Sent by someone else since you pulled, skipped:{" "}
              {confirm.sentSincePull.join(", ")}.
            </p>
          ) : null}
          <p>
            Messages go out to real {confirm.crew ? "people" : "guests"} and
            cannot be recalled.
          </p>
        </ConfirmDialog>
      ) : confirm?.kind === "drivers" ? (
        <ConfirmDialog
          title="Text the drivers?"
          confirmLabel={`Text ${plural(confirm.keys.length, "driver")}`}
          submit
          wide
          busyLabel="Sending…"
          sendFor={{
            date,
            what: `the driver text to ${plural(confirm.keys.length, "driver")}`,
          }}
          onClose={() => setConfirm(null)}
          onConfirm={() => sendDrivers(confirm.keys, confirm.previewAt)}
        >
          {confirm.changed ? (
            <p className="font-medium text-[#8a5a00]">
              The driver list changed since it was shown (the schedule was
              saved). The table now shows the current list.
            </p>
          ) : null}
          <p>
            For <b>{date}</b>. Check who gets it:
          </p>
          <NoticeWho split={confirm.who} who="driver" />
        </ConfirmDialog>
      ) : null}
    </>
  );
}

/** 带 tour 读 Hoover 团的司机、导游两份名单。 */
async function fetchHooverNotices(
  date: string,
  tour: number,
): Promise<HooverNotices> {
  const [drivers, guides] = await Promise.all([
    fetchDriverNotice(date, tour),
    fetchGuideNotice(date, tour),
  ]);
  return { drivers, guides };
}

/** Step 1 两份名单下面：Hoover 的人去哪了，点了跳到那一节。 */
function HooverPointer({
  who,
  place,
  onGo,
}: {
  who: "drivers" | "guides";
  /** 现在在哪一块：Sent automatically，开关关着 / 读不到时是 Tour bus pick up。 */
  place: string;
  onGo: () => void;
}) {
  return (
    <p
      data-hoover-pointer={who}
      className="m-0 border-t border-[#e5e7eb] px-[18px] py-2.5 text-[12.5px] text-[#374151]"
    >
      Hoover Dam {who} are not listed here. They are with the Hoover Dam guests:{" "}
      <button
        type="button"
        onClick={onGo}
        className="cursor-pointer text-[#1d4ed8] underline"
      >
        go to {place}
      </button>
    </p>
  );
}

/**
 * Send to guide（G75 后端早有；Annie 2026-10-30 对 preview https://claude.ai/artifact/4hC4p7DrrwmEhNPsSFHwNB 5 处「同意推荐」，
 * 之后「1. 动手」）：Step 1 司机那块下面，同一次列名单（打开 Send、↻ Refresh）列出，自己一个 Send texts now。
 * - 能发的导游默认全勾；发不了的整行灰字、写原因。一个导游带两台车只收一条（后端合好的）。
 * - 导游页开关（guide_page）关着：Send 灰掉，旁边灰字照后端 page_off_text（同 G215 司机那块）。
 * - 框头写「Last sent 时间 by 谁（…）」，再发时确认框按名字写「Already texted, will get it again」（2026-12-28，照司机那块）。
 * - 链接后面 staff 可以加一句（Annie「最好可以在text里的链接后面可以让staff自己增加一点内容，但是限制在一条短信的长度」，
 *   选 A 缩短固定段）：实时显示还剩几个字；超了、或有非 GSM 字符（中文、表情、弯引号、长破折号）时红字、Send 不能按。
 *   确认框里预览整条短信。后端没带 extra_max（还不收 extra）时不出输入框。
 * ⚠️ Send 是真发（ops 连生产后端）。第一次真发给导游前要 Annie 点头。
 */
function GuideBox({
  date,
  listKey,
  disabled,
  holdsOf,
  moved,
  pointer,
  waiting,
  onUnauthorized,
  onLoaded,
}: {
  date: string;
  /** 父组件每列一次名单（打开 Send、↻ Refresh）就 +1：0 = 还没列过。 */
  listKey: number;
  disabled: boolean;
  /** 这位导游被哪些没存的团挡住（2026-12-22 方案 A，同司机那块）：挡住的不能勾，别人照发。 */
  holdsOf: (p: GuideNotice["people"][number]) => UnsavedUnit[];
  /** G491：列进 Hoover 那一节的「谁|哪台车」，这里不列。 */
  moved: ReadonlySet<string>;
  /** 名单下面那句「Hoover Dam guides are not listed here…」。 */
  pointer: React.ReactNode;
  /** 还不知道 Hoover 的导游要不要挪：发送键先等一下。 */
  waiting: (people: GuideNotice["people"]) => boolean;
  onUnauthorized: () => void;
  /** 读到名单就报给父组件（Text to guides 那格的原文）。 */
  onLoaded: (g: GuideNotice) => void;
}) {
  const [guides, setGuides] = useState<GuideNotice | null>(null);
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [okText, setOkText] = useState<string | null>(null);
  /** 置顶 109 Q6：这次没号码、没发的导游（灰字，不算失败）。 */
  const [noContactText, setNoContactText] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [extra, setExtra] = useState("");
  const [confirm, setConfirm] = useState<{
    who: NoticeSplit;
    keys: string[];
    changed: boolean;
    sms: string;
    previewAt?: string;
  } | null>(null);

  const keyOf = (g: GuideNotice) =>
    JSON.stringify(
      g.people.map((p) => [p.key, p.name, p.phone, p.can_send, p.why, p.cars]),
    );

  async function load(keepMessages = false) {
    setLoading(true);
    if (!keepMessages) {
      setError(null);
      setOkText(null);
    }
    try {
      const g = await fetchGuideNotice(date);
      setGuides(g);
      onLoaded(g);
      setSkipped(new Set());
    } catch (e) {
      if (isStatus(e, 401)) onUnauthorized();
      else setError(`Could not load the guides: ${describeError(e)}`);
    } finally {
      setLoading(false);
    }
  }

  // listKey 变了（打开 Send、↻ Refresh）才列名单。
  useEffect(() => {
    if (listKey > 0) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listKey]);

  if (!guides) {
    return error ? (
      <p role="alert" data-guide-error className={cn(DARK_ERR, "m-0")}>
        {error}
      </p>
    ) : loading ? (
      <p className={cn(RP_HINT, "m-0")}>Loading the guides…</p>
    ) : null;
  }

  const pageOff = guides.page_open === false;
  const cclGone = guides.ccl_removed ?? [];
  const incomplete = guides.incomplete ?? [];
  const held = (p: GuideNotice["people"][number]) => holdsOf(p).length > 0;
  const people = stepPeople(guides.people, moved);
  const guideHolds = holdsOfPeople(people, holdsOf);
  const canText = people.filter((p) => p.can_send && !held(p));
  const picked = canText.filter((p) => !skipped.has(p.key));
  const allPicked = canText.length > 0 && picked.length === canText.length;
  const lastText = lastSentText(guides);
  const guideMarks = hasMarks(guides.people);
  const extraMax = guides.extra_max;
  const { text: extraText, blocked: extraBlocked } = guideExtraState(
    extra,
    extraMax,
  );
  const smsOf = (g: GuideNotice) =>
    `${g.preview_text ?? g.text}${extraText ? ` ${extraText}` : ""}`;

  function toggle(key: string, on: boolean) {
    setSkipped((s) => {
      const next = new Set(s);
      if (on) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  /** 点 Send texts now：先重读名单（期间存过排车就换成新的并说一句），再确认。 */
  async function ask() {
    if (!guides) return;
    setChecking(true);
    setError(null);
    setOkText(null);
    try {
      const fresh = await fetchGuideNotice(date);
      const changed = keyOf(fresh) !== keyOf(guides);
      setGuides(fresh);
      onLoaded(fresh);
      if (fresh.page_open === false) return;
      if (fresh.ccl_removed?.length) return;
      const list = stepPeople(fresh.people, moved);
      const can = list.filter((p) => p.can_send && !holdsOf(p).length);
      if (!can.length) {
        setError(
          changed
            ? "The guide list changed and no guide can be texted now. Check the table."
            : "No guide can be texted for this day.",
        );
        return;
      }
      const chosen = can.filter((p) => !skipped.has(p.key));
      if (!chosen.length) {
        setError("No guides selected.");
        return;
      }
      setConfirm({
        who: splitNotice(list, chosen, holdsOf),
        keys: chosen.map((p) => p.key),
        changed,
        sms: smsOf(fresh),
        previewAt: fresh.checked_at,
      });
    } catch (e) {
      if (isStatus(e, 401)) onUnauthorized();
      else setError(`Could not check the guides: ${describeError(e)}`);
    } finally {
      setChecking(false);
    }
  }

  async function send(
    keys: string[],
    previewAt?: string,
  ): Promise<ActionResult> {
    try {
      const res = await sendGuideNotice(
        date,
        keys,
        extraText,
        confirmDateField(date),
        previewAt ? { preview_at: previewAt } : undefined,
      );
      setConfirm(null);
      setNoContactText(skippedLine(res));
      setOkText(
        res.sent.length
          ? `✓ Texted ${plural(res.sent.length, "guide")}: ${res.sent.join(", ")}.`
          : null,
      );
      const notSent = [
        res.failed.length
          ? `Not delivered to: ${res.failed.map((f) => `${f.name} (${f.error})`).join(", ")}`
          : null,
        blockedLine(res.blocked),
      ].filter(Boolean);
      setError(notSent.length ? notSent.join(" ") : null);
      await load(true);
      return { status: "ok" };
    } catch (e) {
      if (isStatus(e, 401)) {
        onUnauthorized();
        return { status: "redirecting" };
      }
      if (isStatus(e, 400) && errorCode(e) === CCL_REMOVED_CODE) {
        setConfirm(null);
        await load(true);
        return { status: "ok" };
      }
      if (isStatus(e, 400) || isStatus(e, 409)) {
        return {
          status: "error",
          message: `${describeError(e)} Nothing was sent.`,
        };
      }
      // 断开 / 5xx：导游可能已经收到了。关掉弹窗、重拉名单看 Last sent。
      setConfirm(null);
      await load(true);
      setError(
        `${e instanceof TypeError ? "Lost contact with the server." : describeError(e)} Some guides may already have been texted — check “Last sent” before sending again.`,
      );
      return { status: "ok" };
    }
  }

  return (
    <>
      {error ? (
        <p role="alert" data-guide-error className={cn(DARK_ERR, "m-0")}>
          {error}
        </p>
      ) : null}
      {okText ? (
        <p data-guide-ok className="m-0 text-[12.5px] text-[#4ade80]">
          {okText}
        </p>
      ) : null}
      {noContactText ? (
        <p data-guide-no-contact className="m-0 text-[12.5px] text-white/60">
          {noContactText}
        </p>
      ) : null}
      <Box
        label="Send to guide"
        title="Send to guide"
        sub={`${plural(picked.length, "guide")} selected. ${lastText ?? "Not sent yet for this day."}`}
        action={
          <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
            {pageOff ? (
              <span
                data-guide-page-off
                className="text-[12.5px] text-[#6b7280]"
              >
                {guides.page_off_text}
              </span>
            ) : null}
            <button
              type="button"
              data-guide-send
              disabled={
                pageOff ||
                cclGone.length > 0 ||
                extraBlocked ||
                !picked.length ||
                checking ||
                waiting(guides.people) ||
                disabled
              }
              onClick={() => void ask()}
              className={RP_BTN_SEND}
            >
              {checking ? "Checking…" : "Send texts now"}
            </button>
          </span>
        }
      >
        <PeopleHoldNote units={guideHolds} who="guides" />
        <CclRemovedBlock cars={cclGone} />
        <IncompleteBlock cars={incomplete} />
        {extraMax != null ? (
          <GuideExtraField
            id={`guide-extra-${date}`}
            value={extra}
            onChange={setExtra}
            max={extraMax}
            className="border-b border-[#e5e7eb] px-[18px] py-2.5"
          />
        ) : null}
        {people.length ? (
          <Table
            head={
              guideMarks
                ? ["Guide", "Sent", "Mobile", "Buses", "Can text?"]
                : ["Guide", "Mobile", "Buses", "Can text?"]
            }
            lead={
              <input
                type="checkbox"
                aria-label="Select all guides"
                checked={allPicked}
                disabled={!canText.length}
                onChange={(e) =>
                  setSkipped(
                    e.target.checked
                      ? new Set()
                      : new Set(canText.map((p) => p.key)),
                  )
                }
              />
            }
          >
            {people.map((p) => {
              const hold = p.can_send ? holdsOf(p) : [];
              const ok = p.can_send && !hold.length;
              return (
                <tr
                  key={p.key}
                  data-guide-key={p.key}
                  data-held={hold.length ? "" : undefined}
                  className={cn(
                    ok ? "" : "text-[#9ca3af]",
                    guideMarks && p.sent_at && SENT_ROW,
                  )}
                >
                  <td className={cn(TD, RP_PAD, CHK_CELL)}>
                    <input
                      type="checkbox"
                      aria-label={`Text ${p.name}`}
                      checked={ok && !skipped.has(p.key)}
                      disabled={!ok}
                      onChange={(e) => toggle(p.key, e.target.checked)}
                    />
                  </td>
                  <td className={cn(TD, RP_PAD)}>{p.name}</td>
                  {guideMarks ? (
                    <td className={cn(TD, RP_PAD)}>
                      <SentMark p={p} />
                    </td>
                  ) : null}
                  <td className={cn(TD, RP_PAD, MONO)}>{p.phone || "—"}</td>
                  <td className={cn(TD, RP_PAD)}>
                    {p.cars.map((c, j) => (
                      <div key={j}>
                        {[c.tour, c.van].filter(Boolean).join(" · ")}
                      </div>
                    ))}
                  </td>
                  <td
                    className={cn(
                      TD,
                      hold.length
                        ? "text-[12px] font-semibold text-[#b3261e]"
                        : p.can_send
                          ? ""
                          : "text-[12px] text-[#8a5a00]",
                    )}
                  >
                    {hold.length ? (
                      <HoldCell units={hold} />
                    ) : p.can_send ? (
                      "Yes"
                    ) : (
                      p.why
                    )}
                  </td>
                </tr>
              );
            })}
          </Table>
        ) : (
          <p className={RP_EMPTY}>
            {moved.size
              ? "No other guides on the schedule for this day."
              : "No guides on the schedule for this day."}
          </p>
        )}
        {moved.size ? pointer : null}
      </Box>
      {confirm ? (
        <ConfirmDialog
          title="Text the guides?"
          confirmLabel={`Text ${plural(confirm.keys.length, "guide")}`}
          submit
          wide
          busyLabel="Sending…"
          sendFor={{
            date,
            what: `the guide text to ${plural(confirm.keys.length, "guide")}`,
          }}
          onClose={() => setConfirm(null)}
          onConfirm={() => send(confirm.keys, confirm.previewAt)}
        >
          {confirm.changed ? (
            <p className="font-medium text-[#8a5a00]">
              The guide list changed since it was shown (the schedule was
              saved). The table now shows the current list.
            </p>
          ) : null}
          <p>
            For <b>{date}</b>. Check who gets it:
          </p>
          <NoticeWho split={confirm.who} who="guide">
            <p
              data-guide-sms-preview
              className="rounded-[8px] border border-black/10 bg-[#f8fafc] px-3 py-2 text-[12.5px]"
            >
              <b>Text:</b> {confirm.sms}
            </p>
          </NoticeWho>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

const GUEST_HEAD = [
  "Order #",
  "Pickup",
  "Location",
  "Guest",
  "Pax",
  "Tour",
  "Status",
];

/**
 * Send to driver / guide 顶上的红框（Annie 2026-11-27 Q1 选 B）：这一天还有 CCL 去掉、没删 / 没换车号的车 ⇒ 列出来，
 * Send texts now 灰掉。后端 send 也拒（400 CCL_REMOVED，lib/ccl-removed.ts）。
 */
function CclRemovedBlock({ cars }: { cars: CclRemovedCar[] }) {
  if (!cars.length) return null;
  const [first, ...rest] = cclRemovedSendText(cars.length).split(". ");
  return (
    <div data-ccl-removed-block className="px-[18px] pt-3">
      <div role="alert" className={cn(ERRBAR, "px-3.5 py-2.5")}>
        <b>{first}.</b> {rest.join(". ")}
        <ul className="mt-1 mb-0 pl-[18px]">
          {cars.map((c, i) => (
            <li key={i}>{cclRemovedCarText(c)}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/**
 * G368：Send to driver / guide 顶上的红框，样子同 CclRemovedBlock：这一天有车缺司机 / Bus # / 导游 ⇒ 列出来。
 * 只挡这些车上的人（表里 Can text? 写原因、不能勾），别人照发（lib/dispatch-incomplete.ts）。
 */
function IncompleteBlock({ cars }: { cars: IncompleteCar[] }) {
  if (!cars.length) return null;
  const [first, ...rest] = incompleteSendText(cars.length).split(". ");
  return (
    <div data-incomplete-block className="px-[18px] pt-3">
      <div role="alert" className={cn(ERRBAR, "px-3.5 py-2.5")}>
        <b>{first}.</b> {rest.join(". ")}
        <ul className="mt-1 mb-0 pl-[18px]">
          {cars.map((c) => (
            <li key={c.assignment_id}>{incompleteCarText(c)}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function Box({
  label,
  title,
  sub,
  phoneSub,
  note,
  action,
  children,
}: {
  label: string;
  title: string;
  sub: string;
  /** 手机上换一句短的（< 640px）；不给就照 sub。 */
  phoneSub?: string;
  /** 灰字右边的一句（手机放不下就换到下一行）。 */
  note?: React.ReactNode;
  action?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div
      aria-label={label}
      role="region"
      // 旧 `.rp-box`：白框，头 = 粗体标题 + 灰字 + 右边按钮。
      className="max-w-full overflow-hidden rounded-xl border-[0.5px] border-black/10 bg-paper text-[#1a1a1a]"
    >
      <div
        className={cn(
          "flex flex-wrap items-center gap-3 bg-paper px-[18px] py-3",
          children ? "border-b border-[#e5e7eb]" : null,
        )}
      >
        <b className="text-[15px] text-[#111827]">{title}</b>
        {phoneSub ? (
          <>
            <span
              data-box-sub
              className="text-[12.5px] text-[#1a1a1a] max-sm:hidden"
            >
              {sub}
            </span>
            <span className="text-[12.5px] text-[#1a1a1a] sm:hidden">
              {phoneSub}
            </span>
          </>
        ) : (
          <span data-box-sub className="text-[12.5px] text-[#1a1a1a]">
            {sub}
          </span>
        )}
        {note}
        {action ? <span className="ml-auto">{action}</span> : null}
      </div>
      {children}
    </div>
  );
}

function Table({
  head,
  lead,
  tail,
  children,
}: {
  head: string[];
  /** 表头最前面的一格（全选框）；没有就不加这一列。 */
  lead?: React.ReactNode;
  /** 表头最后一格（Send anyway (all)）；undefined 就不加这一列，"" = 有这一列但表头空着。 */
  tail?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[820px] border-collapse text-[13px] tabular-nums">
        <thead>
          <tr>
            {lead ? (
              <th className={cn(TH, "py-1.5", CHK_CELL)}>{lead}</th>
            ) : null}
            {head.map((h) => (
              <th
                key={h}
                className={cn(TH, "py-1.5", h === "Pax" && "text-right")}
              >
                {h}
              </th>
            ))}
            {tail !== undefined ? (
              <th className={cn(TH, "py-1.5 normal-case")}>{tail}</th>
            ) : null}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** 确认框里的逐单名单（会发 / 不会发共用，格式同全站发送页的表）。 */
function ConfirmTable({
  rows,
  showCar = false,
  anyway,
}: {
  rows: ConfirmGuest[];
  showCar?: boolean;
  /** G129：「不会发」表里每单旁的 Send anyway 勾选；没有就不加这一列。 */
  anyway?: {
    checked: Set<string>;
    onChange: (orders: string[], on: boolean) => void;
  };
}) {
  const head = [
    "Order #",
    "Guest",
    "Pax",
    "Pickup",
    ...(showCar ? ["Car"] : []),
  ];
  const allOn = !!anyway && rows.every((r) => anyway.checked.has(r.order));
  return (
    <div className={SEND_TABLE_WRAP}>
      <table className={SEND_TABLE}>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} className={SEND_TH}>
                {h}
              </th>
            ))}
            {anyway ? (
              <th className={SEND_TH}>
                <label className={SEND_ANYWAY_ALL}>
                  <input
                    type="checkbox"
                    data-send-anyway-all
                    checked={allOn}
                    onChange={(e) =>
                      anyway.onChange(
                        rows.map((r) => r.order),
                        e.target.checked,
                      )
                    }
                  />
                  Send anyway (all)
                </label>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.order}
              data-confirm-order={r.order}
              // 发过、勾了 Send anyway 重发的整行淡黄（同全站发送表格）；被挡的车上勾了 Send anyway 的也是。
              className={cn(
                SEND_TR,
                (r.again || anyway?.checked.has(r.order)) && "bg-[#fff8e1]",
              )}
            >
              <td className={cn(SEND_TD, MONO)}>{r.order}</td>
              <td className={SEND_TD}>{r.name}</td>
              <td className={SEND_TD}>{r.pax ?? ""}</td>
              <td className={SEND_TD}>{r.pickup}</td>
              {showCar ? (
                <td className={SEND_TD}>
                  {r.car}
                  {r.again ? (
                    <span className={cn(DUP_BADGE, "ml-1.5 inline-block")}>
                      Sent before, sending again
                    </span>
                  ) : null}
                </td>
              ) : null}
              {anyway ? (
                <td className={SEND_TD}>
                  <label className={SEND_ANYWAY_LABEL}>
                    <input
                      type="checkbox"
                      data-send-anyway={r.order}
                      checked={anyway.checked.has(r.order)}
                      onChange={(e) =>
                        anyway.onChange([r.order], e.target.checked)
                      }
                    />
                    Send anyway
                  </label>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * 酒店小组的键和标题（后端 2026-10-19，Annie「relay 酒店可以动手」）：有 location_id 就按它分（同一家酒店 Rezdy 里可能写成好几种），
 * 没有（null / 旧后端）退回原始 pickup_location 文字，空的写 Unknown。分组只在一台车里面做，不改车头。
 */
function hotelOf(g: RelayGuest): { key: string; title: string } {
  const raw = (g.pickup_location ?? "").trim();
  if (g.location_id != null) {
    return { key: `id:${g.location_id}`, title: g.hotel || raw || "Unknown" };
  }
  return { key: `raw:${raw.toLowerCase()}`, title: raw || "Unknown" };
}

/** 一台车里的客人按酒店分组（组按第一次出现的顺序，组内保持原顺序）。 */
function groupByHotel(guests: RelayGuest[]) {
  const groups: { key: string; title: string; guests: RelayGuest[] }[] = [];
  const at = new Map<string, number>();
  for (const g of guests) {
    const h = hotelOf(g);
    const i = at.get(h.key);
    if (i === undefined) {
      at.set(h.key, groups.length);
      groups.push({ ...h, guests: [g] });
    } else {
      groups[i].guests.push(g);
    }
  }
  return groups;
}

/** 整组按钮：黑描边（蓝色只给提交键）；Send anyway 沿用现有橙色。 */
const HOTEL_BTN =
  "rounded-[5px] border-[0.5px] bg-white px-2.5 py-[3px] text-[11px] whitespace-nowrap hover:bg-[#f3f4f6]";

/**
 * 酒店小组头（夹在车头和客人行之间）。左边整组勾选只管这一组没发过的人（同旧 Morning 发送页：Select all 选不中已发过的）；
 * 右边 Send anyway (all N) 只管这一组已发过的人，绝不碰没发过的。
 */
function HotelRow({
  title,
  guests,
  pick,
}: {
  title: string;
  guests: RelayGuest[];
  pick: Pick;
}) {
  const fresh = guests.filter((g) => pickable(g) && !g.sent);
  const done = guests.filter((g) => pickable(g) && g.sent);
  const fc = fresh.filter((g) => pick.chosen(g)).length;
  const dc = done.filter((g) => pick.again(g)).length;
  return (
    <tr data-hotel-group={title}>
      <td
        colSpan={9}
        className={cn(
          TD,
          "border-t-[0.5px] border-black/[.06] bg-[#f7f9fc] px-4 py-1.5",
        )}
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="flex-1 text-[12px] font-semibold text-[#334155]">
            📍 {title}{" "}
            <small className="font-medium text-[#1a1a1a]">
              · {plural(guests.length, "order")}
              {fresh.length !== guests.length
                ? ` · ${fresh.length} not sent`
                : ""}
            </small>
          </span>
          {fresh.length ? (
            <button
              type="button"
              data-hotel-toggle
              onClick={() => pick.setChosen(fresh, fc === 0)}
              className={cn(
                HOTEL_BTN,
                fc === 0
                  ? "border-[#bbb] text-[#6b7280]"
                  : "border-black/30 text-[#1a1a1a]",
              )}
            >
              {fc === 0
                ? "Select all"
                : fc === fresh.length
                  ? "Deselect all"
                  : `${fc}/${fresh.length} selected`}
            </button>
          ) : null}
          {done.length ? (
            <button
              type="button"
              data-hotel-anyway
              onClick={() => pick.setAgain(done, dc === 0)}
              className={cn(
                HOTEL_BTN,
                "border-[#BA7517] text-[#BA7517] hover:bg-[#FAEEDA]",
              )}
            >
              {dc === 0
                ? `Send anyway (all ${done.length})`
                : dc === done.length
                  ? `Cancel all ${done.length}`
                  : `${dc}/${done.length} will resend`}
            </button>
          ) : null}
        </div>
      </td>
    </tr>
  );
}

type RelayCarBlock = RelayPull["rounds"][string][number];

/**
 * Tour bus pick up 轮（tour_car）车头前面的团名（Annie 2026-10-27：团名当车名，同 Assign 团卡片）：
 * 团名优先读后端的 car.tour_name，没有就取这台车第一位客人的 Tour；占位车（没排车、没客人）取不到就不写。
 * 同一个团排了几台车才加字母（Bus A / Bus B，同 Assign）；只有一台不写。
 */
function tourCarPrefix(b: RelayCarBlock, cars: RelayCarBlock[]): string {
  const tourOf = (x: RelayCarBlock) =>
    x.car.tour_name || x.guests[0]?.tour || "";
  const tour = tourOf(b);
  if (!tour) return "";
  const many = cars.filter((x) => tourOf(x) === tour).length > 1;
  return many && b.car.bus_label ? `${tour} · Bus ${b.car.bus_label}` : tour;
}

/** 131：Tour bus pick up 的一节 = 一个团（可能几台车 / 占位块）。 */
interface TourSection {
  key: string;
  /** 团的 manifest_id；旧后端没给 = null（发的时候不带 tour，整块发）。 */
  tour: number | null;
  name: string;
  blocks: RelayCarBlock[];
}

/** 按团分节（manifest_id，没有就按团名），保持后端给的顺序（1st Round 的团 → 2nd Round 的团 → Hoover）。 */
function tourSections(cars: RelayCarBlock[]): TourSection[] {
  const out: TourSection[] = [];
  const byKey = new Map<string, TourSection>();
  for (const b of cars) {
    const name = b.car.tour_name || b.guests[0]?.tour || "Tour";
    const mid =
      typeof b.car.manifest_id === "number" ? b.car.manifest_id : null;
    const key = mid !== null ? `m${mid}` : `n${name}`;
    let sec = byKey.get(key);
    if (!sec) {
      sec = { key, tour: mid, name, blocks: [] };
      byKey.set(key, sec);
      out.push(sec);
    }
    sec.blocks.push(b);
  }
  return out;
}

const sectionUnit = (sec: TourSection) => `tour_car:${sec.key}`;

/** 「Nov 13, 3:02 AM」（洛杉矶）。 */
function sentWhen(at: string): string {
  const d = new Date(at);
  return Number.isNaN(d.getTime())
    ? at
    : LAST_FORMAT.format(d).replace(/\s/g, " ");
}

/**
 * 131：Tour bus pick up 的一节（Annie 2026-11-12「只要整节，也就是那个团的全部」，Q1 A / Q2 A + 团色）：
 * 节头用这个团在 Bus Manifest 的颜色（字白 / 黑看对比），勾选框全选这个团没发的、团名、几单几人几单没发，
 * 右边绿色 Preview & send 只发这一节勾的。发完 / 有问题写在节头下面一行（彩色底上绿字红字看不清）。
 */
function TourSectionRows({
  sec,
  cars,
  color,
  pick,
  hoover,
  auto,
  own,
  crew,
  crewError,
  crewPick,
  crewResult,
  checking,
  held,
  canSend,
  onSend,
  result,
}: {
  sec: TourSection;
  cars: RelayCarBlock[];
  color: string;
  pick: Pick;
  /** G491：Hoover Dam 那一节（Step 1 的「go to」跳到这里）。 */
  hoover: boolean;
  /** Hoover：几点自动发 / 谁没发到（Annie 2027-01-01）。没排齐、没存的已经写在里面 ⇒ 下面两行红字不重复。 */
  auto: SectionNote | null;
  /** 在最下面 Sent automatically 里：一行、名单收起、勾 Send manually 才能发。null = 在 Tour bus pick up 里，照旧。 */
  own: {
    open: boolean;
    onOpen: (on: boolean) => void;
    manual: boolean;
    onManual: (on: boolean) => void;
    /** 点 Preview & send 出的错。 */
    error: string | null;
  } | null;
  /** 这一节的司机、导游；null = 不列（别的团、旧后端）。 */
  crew: CrewPerson[] | null;
  /** 这个团的司机、导游名单没读到（人还在 Step 1）。 */
  crewError?: string;
  crewPick: CrewPick;
  crewResult: React.ReactNode;
  checking: boolean;
  /** 这个团没存（2026-12-22 方案 A）：Preview & send 灰、节头下面红字。 */
  held: UnsavedUnit[];
  canSend: boolean;
  onSend: () => void;
  result: React.ReactNode;
}) {
  const all = sec.blocks.flatMap((b) => b.guests);
  const fresh = all.filter((g) => pickable(g) && !g.sent);
  const sent = all.filter((g) => pickable(g) && g.sent);
  const waiting = all.filter((g) => !g.sent).length;
  const crewWaiting = (crew ?? []).filter((p) => !p.sent_at);
  const crewFresh = crewWaiting.filter((p) => !p.why);
  const ticked =
    all.some((g) => pick.chosen(g)) || !!crew?.some(crewPick.chosen);
  // Hoover：这一格管这一节所有还没发的人，客人、司机、导游一起。
  const allFresh =
    fresh.length + crewFresh.length > 0 &&
    fresh.every((g) => pick.chosen(g)) &&
    crewFresh.every(crewPick.chosen);
  const ink = inkOnSolid(color);
  const last = [...sent].sort((a, b) =>
    (b.sent_at ?? "").localeCompare(a.sent_at ?? ""),
  )[0];
  const problems = [
    ...new Set(sec.blocks.flatMap((b) => b.car.problems ?? [])),
  ];
  const noBus = sec.blocks.some((b) => b.car.id === null);
  // 手机上表格左右滑：节头的字和键钉在左边，不跟着滑出屏幕。
  const pin = "max-sm:sticky max-sm:left-3 max-sm:w-[300px]";
  const counts = `${plural(all.length, "order")}, ${paxOf(all)} pax · ${waiting} not sent yet${
    crewWaiting.length ? ` · ${peopleCount(crewWaiting)} not texted yet` : ""
  }`;
  const selectAll = (
    <input
      type="checkbox"
      aria-label={`Select all not sent in ${sec.name}`}
      checked={allFresh}
      disabled={!fresh.length && !crewFresh.length}
      onChange={(e) => {
        pick.setChosen(fresh, e.target.checked);
        crewPick.setChosen(crewFresh, e.target.checked);
      }}
      className="size-[15px]"
    />
  );
  /** 发完的绿字、没排齐的红字。 */
  const notes = (
    <>
      {!waiting && !crewWaiting.length && last ? (
        <tr data-tour-sent>
          <td
            colSpan={9}
            className={cn(
              TD,
              "bg-[#f0fdf4] px-3.5 py-1.5 text-[12.5px] font-semibold text-[#15803d]",
            )}
          >
            <div className={pin}>
              {crew?.length ? (
                // 客人、司机、导游可能是不同人、不同时间发的，这里只写几位；谁几点发的看每一行。
                `✓ Sent ${peopleCount(crew, sent.length, paxOf(sent))}`
              ) : (
                <>
                  ✓ Sent {sent.length} ·{" "}
                  {isAutoSender(last.sent_by)
                    ? "automatically"
                    : `by ${last.sent_by || "staff"}`}
                  {last.sent_at ? `, ${sentWhen(last.sent_at)}` : ""}
                </>
              )}
            </div>
          </td>
        </tr>
      ) : null}
      {problems.length && !auto?.problems ? (
        <tr data-tour-problem>
          <td
            colSpan={9}
            className={cn(
              TD,
              "bg-[#fdeceb] px-3.5 py-1.5 text-[12.5px] font-semibold text-[#b3261e]",
            )}
          >
            <div className={pin}>
              {problems.join("; ")}.{" "}
              {noBus
                ? `On Assign, give the ${sec.name} tour card a bus and a driver, then Save.`
                : "Fix it on the Assign tab and save."}{" "}
              Until then its guests are only sent if you tick Send anyway in the
              confirm box.
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
  /** 每台车：司机、导游、客人。 */
  const list = sec.blocks.map((b) => (
    <CarRows
      key={b.car.id ?? `nocar-${b.car.manifest_id ?? sec.name}`}
      car={b.car}
      guests={b.guests}
      pick={pick}
      prefix={tourCarPrefix(b, cars)}
      whyAbove={auto?.problems}
      crewRows={
        crew ? (
          <CrewRows
            crew={crew}
            carId={b.car.id}
            pick={crewPick}
            sentMark={(p) => <SentMark p={p} />}
          />
        ) : null
      }
    />
  ));
  if (own) {
    const line = "m-0 text-[12.5px] font-semibold text-[#b3261e]";
    return (
      <AutoTourCard
        name={sec.name}
        tour={sec.tour}
        color={color}
        lines={auto?.lines ?? []}
        empty={counts}
        open={own.open}
        onOpen={own.onOpen}
        manual={own.manual}
        onManual={own.onManual}
        // 全发完了没有勾；名单里勾了 Send anyway 又有了（要能再发一次）。
        showManual={fresh.length + crewFresh.length > 0 || ticked}
        held={held.length > 0}
        busy={!canSend}
        canSend={ticked}
        checking={checking}
        onSend={onSend}
        below={
          <>
            {(held.length && !auto?.held) || crewError || own.error ? (
              <div className="flex flex-col gap-1.5 px-5 pb-2.5">
                {held.length && !auto?.held ? (
                  <p role="alert" data-send-hold className={HOLD_BOX}>
                    <HoldLine units={held} />
                  </p>
                ) : null}
                {crewError ? (
                  <p role="alert" data-hoover-error className={line}>
                    {crewError}
                  </p>
                ) : null}
                {own.error ? (
                  <p role="alert" data-auto-error className={line}>
                    {own.error}
                  </p>
                ) : null}
              </div>
            ) : null}
            {crewResult}
            {result}
          </>
        }
      >
        <p
          data-auto-counts
          className="m-0 bg-[#f7f9fc] px-3.5 py-2 text-[12.5px]"
        >
          {counts}
        </p>
        <Table
          head={GUEST_HEAD}
          lead={selectAll}
          tail={
            sent.length ? (
              <label className={SEND_ANYWAY_ALL}>
                <input
                  type="checkbox"
                  aria-label={`Send anyway to everyone already sent in ${sec.name}`}
                  checked={sent.every((g) => pick.again(g))}
                  onChange={(e) => pick.setAgain(sent, e.target.checked)}
                />
                Send anyway (all)
              </label>
            ) : (
              ""
            )
          }
        >
          {notes}
          {list}
        </Table>
      </AutoTourCard>
    );
  }
  return (
    <>
      <tr
        data-tour-section={sec.name}
        data-hoover-section={hoover ? "" : undefined}
      >
        <td
          colSpan={9}
          style={{ background: color, color: ink }}
          className={cn(TD, "border-t-[6px] border-t-[#f3f1ec] px-3.5 py-2")}
        >
          <div
            className={cn("flex flex-wrap items-center gap-x-3 gap-y-1.5", pin)}
          >
            {selectAll}
            <b className="text-[14px]">{sec.name}</b>
            <span className="text-[12.5px] opacity-90">{counts}</span>
            <span className="ml-auto max-sm:ml-0 max-sm:basis-full" />
            <button
              type="button"
              data-tour-send
              disabled={!ticked || !canSend || held.length > 0}
              onClick={onSend}
              className={cn(RP_BTN_GREEN, "shadow-[0_0_0_1.5px_#fff]")}
            >
              {checking ? "Checking…" : "Preview & send"}
            </button>
          </div>
        </td>
      </tr>
      {auto ? (
        <HooverAutoRow
          lines={auto.lines}
          tour={sec.tour}
          color={color}
          pin={pin}
        />
      ) : null}
      {held.length && !auto?.held ? (
        <tr data-send-hold-row>
          <td colSpan={9} className={cn(TD, "bg-paper px-3.5 pt-2 pb-0")}>
            <div className={pin}>
              <p role="alert" data-send-hold className={HOLD_BOX}>
                <HoldLine units={held} />
              </p>
            </div>
          </td>
        </tr>
      ) : null}
      {crewError ? (
        <tr>
          <td colSpan={9} className={cn(TD, "bg-paper px-3.5 py-2")}>
            <p
              role="alert"
              data-hoover-error
              className={cn(
                "m-0 text-[12.5px] font-semibold text-[#b3261e]",
                pin,
              )}
            >
              {crewError}
            </p>
          </td>
        </tr>
      ) : null}
      {notes}
      {crewResult ? (
        <tr>
          <td colSpan={9} className="p-0">
            {crewResult}
          </td>
        </tr>
      ) : null}
      {result ? (
        <tr>
          <td colSpan={9} className="p-0">
            {result}
          </td>
        </tr>
      ) : null}
      {list}
    </>
  );
}

function CarRows({
  car,
  guests,
  pick,
  prefix,
  whyAbove,
  crewRows,
  onPrint,
}: {
  car: {
    van: string | null;
    driver: string | null;
    has_tracking?: boolean;
    problems?: string[];
  };
  guests: RelayGuest[];
  pick: Pick;
  /** 车头最前面的字（Tour bus pick up 轮写团名）；relay / relay_2 的车不属于单个团，不传。 */
  prefix?: string;
  /** 原因已经写在色条下面那一行（Hoover Dam）⇒ 车头不再重复。 */
  whyAbove?: boolean;
  /** G491：这台车的司机、导游行（Hoover Dam），放在客人上面。 */
  crewRows?: React.ReactNode;
  /** 车头的 Print：Relay list 只看 / 只印这一台。没有 = 不出这个键。 */
  onPrint?: () => void;
}) {
  // 缺司机 / 没排接客站点：这台车整车不发（后端 G108），车头标红写原因。
  const bad = !!car.problems?.length;
  return (
    <>
      <tr data-car-blocked={bad ? "" : undefined}>
        <td
          colSpan={9}
          className={cn(
            TD,
            RP_PAD,
            "font-[650]",
            bad ? "bg-[#fdeceb] text-[#b3261e]" : "bg-[#eef4fb]",
          )}
        >
          {prefix ? <>{prefix} · </> : null}
          {car.van || "No vehicle"}
          {/* 没定位的车：同 Assign 车号下面的红点标，只标不拦（Annie 2026-11-03 No tracking 题 3 选 A）。 */}
          {car.van && car.has_tracking === false ? (
            <span
              data-no-tracking
              className="mx-2 inline-flex items-center gap-[5px] rounded-full bg-[#fdeceb] px-2 py-0.5 align-middle text-[11px] font-semibold whitespace-nowrap text-[#b3261e]"
            >
              <span aria-hidden className="size-1.5 rounded-full bg-current" />
              No tracking
            </span>
          ) : null}{" "}
          · {car.driver || "No driver"} · {plural(guests.length, "order")},{" "}
          {paxOf(guests)} pax
          {onPrint ? (
            <button
              type="button"
              data-relay-car-print
              onClick={onPrint}
              className="ml-2.5 inline-flex h-6 cursor-pointer items-center rounded-md border border-black/25 bg-paper px-2.5 align-middle text-[11.5px] font-bold text-[#111]"
            >
              Print
            </button>
          ) : null}
          {bad && !whyAbove ? (
            <span className="block text-[12px] font-medium">
              {car.problems?.join(" · ")}
            </span>
          ) : null}
        </td>
      </tr>
      {crewRows}
      {guests.length ? (
        groupByHotel(guests).map((h) => (
          <Fragment key={h.key}>
            <HotelRow title={h.title} guests={h.guests} pick={pick} />
            {h.guests.map((g, i) => (
              <GuestRow key={i} g={g} pick={pick} />
            ))}
          </Fragment>
        ))
      ) : (
        <tr>
          <td
            colSpan={9}
            className={cn(TD, "px-4 py-2.5 text-[12.5px] text-[#1a1a1a]")}
          >
            No guests for this car.
          </td>
        </tr>
      )}
    </>
  );
}

/**
 * 第 7 件 ②（Annie 2026-12-04 同意 preview 的英文）：Need a look 每种原因该做什么。
 * 按后端原句对（app/services/relay_pull.py:49-55 REASON_*，不用后端改）；对不上的（后端以后加了新原因）写 Ask the office manager.
 * 依据：No car → Assign 的 Add hotel（vehicle-row.tsx）、存好 Send 自动重读；No hotel → Settings › Pickup Locations 的 Aliases
 * （pickup_lookup.py 只认清单 + Aliases，每次 relay-pull 现读）；No time / 地点 = Rezdy 原值（dispatch_sync.py），Send 的 Refresh 不重新同步。
 */
const WHAT_TO_DO: Record<string, { desk: React.ReactNode; phone: string }> = {
  "No relay car stops at this hotel in this round": {
    desk: (
      <>
        <b>Assign tab:</b> add this hotel to a Morning Relay car of this
        tour&rsquo;s round (Add hotel), then <b>Save</b>. The list reloads and
        the guest moves into that car.
      </>
    ),
    phone:
      "Assign tab: add this hotel to a car of this round (Add hotel), then Save.",
  },
  "Pickup location does not match a hotel": {
    desk: (
      <>
        If it is one of our hotels spelled differently:{" "}
        <b>Settings › Pickup Locations</b>, edit that hotel, add this spelling
        to <b>Aliases</b>, Save, then click <b>↻ Refresh</b> here. If it is not
        a hotel we pick up from: call the guest, then correct the pickup
        location on the booking <b>in Rezdy</b> and reload this page.
      </>
    ),
    phone:
      "Our hotel spelled differently? Add it to Aliases in Settings › Pickup Locations, then Refresh. Otherwise call the guest and fix the hotel in Rezdy.",
  },
  "Pickup time could not be worked out from the time in Rezdy": {
    desk: (
      <>
        The booking has no pickup time in Rezdy (or it is not a time like 5:05
        AM). Correct the pickup time on the booking <b>in Rezdy</b>, then{" "}
        <b>reload this page</b> so the guest list syncs again from Main
        manifest.
      </>
    ),
    phone:
      "No pickup time in Rezdy. Fix it on the booking in Rezdy, then reload this page.",
  },
  "This tour's Tour bus pick up round could not be matched to a car": {
    desk: (
      <>
        This should not happen. Report it in <b>Bug Reports</b> with the order
        number. Until it is fixed this guest does not get the reminder.
      </>
    ),
    phone: "Should not happen: report it in Bug Reports with the order number.",
  },
};
const WHAT_TO_DO_OTHER = "Ask the office manager.";

function whatToDo(reason: string | null | undefined) {
  return WHAT_TO_DO[(reason ?? "").trim()] ?? null;
}

/** 手机上的 Need a look：每单一张小卡，Why 下面接 What to do。 */
function NeedLookCard({ g }: { g: RelayGuest & { reason: string } }) {
  const todo = whatToDo(g.reason);
  return (
    <div
      data-order={g.order_number}
      className="border-b border-[#eef2f7] px-2.5 py-2 text-[12.5px] last:border-b-0"
    >
      <div className="flex justify-between gap-2">
        <span className="font-semibold tabular-nums">{g.order_number}</span>
        <span>
          {g.pickup_time || "—"} · {g.pax ?? 0} pax
        </span>
      </div>
      {g.pickup_location} · {g.name}
      <div className="text-[12px] text-[#8a5a00]">{g.reason}</div>
      <div data-what-to-do className="mt-0.5 text-[12px] text-[#1a1a1a]">
        <b>What to do:</b> {todo ? todo.phone : WHAT_TO_DO_OTHER}
      </div>
    </div>
  );
}

/** Need a look 的行没有 pick（不发，Why 格写原因、todo 再加 What to do 格）；两轮的行有勾选框和 Send anyway。 */
function GuestRow({
  g,
  why,
  todo,
  pick,
}: {
  g: RelayGuest;
  why?: string;
  todo?: boolean;
  pick?: Pick;
}) {
  const sent = !!pick && g.sent && pickable(g);
  return (
    <tr
      data-order={g.order_number}
      // 发过的整行淡黄（同全站发送表格）。
      className={sent ? "bg-[#fff8e1]" : undefined}
    >
      {pick ? (
        <td className={cn(TD, RP_PAD, CHK_CELL)}>
          <input
            type="checkbox"
            data-pick={g.order_number}
            aria-label={`Text ${g.order_number}`}
            checked={pick.chosen(g)}
            // 发过的由 Send anyway 决定，这个框只跟着显示；No show 不发。
            disabled={g.sent || !pickable(g)}
            onChange={(e) => pick.setChosen([g], e.target.checked)}
          />
        </td>
      ) : null}
      <td className={cn(TD, RP_PAD, MONO)}>{g.order_number}</td>
      <td className={cn(TD, RP_PAD, MONO)}>{g.pickup_time}</td>
      <td className={cn(TD, RP_PAD)}>{g.pickup_location}</td>
      <td className={cn(TD, RP_PAD)}>{g.name}</td>
      <td className={cn(TD, RP_PAD, "text-right")}>{g.pax ?? ""}</td>
      <td className={cn(TD, RP_PAD)}>{g.tour}</td>
      {why !== undefined ? (
        <td className={cn(TD, RP_PAD, "text-[12px] text-[#8a5a00]")}>
          {why}
          {g.driver_followed ? (
            <span
              data-driver-followed
              className="mt-0.5 block text-[11px] text-[#6b7280]"
            >
              {driverFollowedText(g.driver_followed)}
            </span>
          ) : null}
        </td>
      ) : (
        <td className={cn(TD, RP_PAD)}>
          <Status g={g} />
        </td>
      )}
      {todo ? (
        <td
          data-what-to-do
          className={cn(TD, RP_PAD, "min-w-[260px] text-[12px] text-[#1a1a1a]")}
        >
          {whatToDo(why)?.desk ?? WHAT_TO_DO_OTHER}
        </td>
      ) : null}
      {pick ? (
        <td className={cn(TD, RP_PAD)}>
          {sent ? (
            <label className={SEND_ANYWAY_LABEL}>
              <input
                type="checkbox"
                data-again={g.order_number}
                checked={pick.again(g)}
                onChange={(e) => pick.setAgain([g], e.target.checked)}
              />
              Send anyway
            </label>
          ) : null}
        </td>
      ) : null}
    </tr>
  );
}

/** 旧 `.rp-pill`（只剩 No show 用）。 */
const PILL =
  "inline-block rounded-full px-2 py-px text-[11px] font-[650] whitespace-nowrap";

/**
 * 没发过的空着；发过的用全站发送表格的黄标签「Sent by 谁 on 时间」，发过之后改了的下面橙字写改了什么。
 * G234（题 1 A、3 A、4 B）：发过后换了司机、链接已跟新司机的，Sent by 下面、橙字上面一行灰字（不用做什么）。
 */
function Status({ g }: { g: RelayGuest }) {
  if (g.relay_status === "no_show") {
    return (
      <span className={cn(PILL, "bg-[#fdeceb] text-[#b3261e]")}>No show</span>
    );
  }
  if (!g.sent) return null;
  return (
    <>
      <span data-sent-label className={cn(DUP_BADGE, "inline-block")}>
        {sentLabel(g)}
      </span>
      {g.driver_followed ? (
        <span
          data-driver-followed
          className="mt-0.5 block text-[11px] text-[#6b7280]"
        >
          {driverFollowedText(g.driver_followed)}
        </span>
      ) : null}
      {g.changed?.length ? (
        <span data-changed className="mt-0.5 block text-[11px] text-[#8a5a00]">
          Changed after sent: {g.changed.join("; ")}
        </span>
      ) : null}
    </>
  );
}
