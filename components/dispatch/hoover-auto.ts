/**
 * Hoover Dam 那一节色条下面、Assign 车卡里的自动发送提示（Annie 2027-01-01「Hoover dam这里还是没有提示系统会自动发送啊」，
 * 同日看过图「动手，检查和核对都通过后直接上线」）。这里只有纯函数：写哪几句、什么颜色、跳到哪台车。
 *
 * 数据从哪来：relay-pull 的 hoover_auto（开关、时间）和 rounds.tour_car（存着的车、客人、后端判的 problems），
 * driver-notice / guide-notice 带 tour 的名单（CrewPerson），页面上没存的车（UnsavedVehicle）。
 * 到哪去：只显示，不发、不存任何东西。
 *
 * ⛔ 自动发读的是**存着的排车**（后端 hoover_auto_send.py）：会不会发、发给谁，一律看 relay-pull / 名单，
 * 页面上没存的只用来写「没存会怎样」。
 */
import type { RelayPull } from "@/lib/dispatch-api";
import { LA_TIME_ZONE } from "@/lib/la-date";

import { fmtShort } from "./config";
import { clock, type CrewPerson } from "./hoover-crew";
import { endDot, type CarCrew, type UnsavedVehicle } from "./unsaved-vehicles";

type Auto = NonNullable<RelayPull["hoover_auto"]>;
export type AutoBlock = RelayPull["rounds"][string][number];

/** 跳到哪里：没存的那台车；或存着的排车行（null = 这个团还没有车，跳到团）。 */
export type AutoGo = { label: string } & (
  { vehicle: UnsavedVehicle } | { carId: number | null; field: string }
);

export interface AutoLine {
  tone: "blue" | "green" | "red" | "plain";
  text: string;
  go?: AutoGo;
}

export interface AutoNow {
  /** 洛杉矶今天 YYYY-MM-DD。 */
  today: string;
  /** 洛杉矶现在几点（分钟）。 */
  minute: number;
}

/** 到点后这么多分钟内还可能在发（后端每 30 秒再试，最多 10 分钟）。 */
const DUE_MINUTES = 10;

const s = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;
const join = (l: string[], w: string) =>
  l.length < 2 ? (l[0] ?? "") : `${l.slice(0, -1).join(", ")} ${w} ${l.at(-1)}`;
const and = (l: string[]) => join(l, "and");
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const uniq = (l: string[]) => [...new Set(l.filter(Boolean))];

/** 自动发的记录：客人记 scheduler，司机、导游记 Scheduled sending。 */
export const isAutoSender = (by: string | undefined) =>
  by === "scheduler" || by === "Scheduled sending";

/** 这个团今天归「Sent automatically」那一节：开关开着、指的是它、时间读得懂。关着 / 读不到 ⇒ 照旧留在 Tour bus pick up。 */
export const isAutoTour = (pull: RelayPull, tour: number | null): boolean => {
  const a = pull.hoover_auto;
  return (
    !!a?.enabled &&
    tour !== null &&
    (a.manifest_id == null || a.manifest_id === tour) &&
    !!clock(a.time)
  );
};

/** 排车还缺什么（后端判的 problems）。 */
export interface Missing {
  bus: boolean;
  driver: boolean;
  guide: boolean;
  /** 后端以后加的别的原因（原句）。 */
  other: string[];
}

/** 后端的 problems（dispatch_required.PROBLEMS）→ 缺哪几样。 */
export function missingOf(problems: string[]): Missing {
  const m: Missing = { bus: false, driver: false, guide: false, other: [] };
  for (const p of problems) {
    if (/has no driver/i.test(p)) m.driver = true;
    else if (/has no guide/i.test(p)) m.guide = true;
    else if (/has no bus number/i.test(p)) m.bus = true;
    else m.other.push(p.replace(/\.$/, ""));
  }
  return m;
}

/** 「no driver or guide」；认不出的原因照后端原句。 */
export function missingText(m: Missing): string {
  const own = [
    m.bus && "bus number",
    m.driver && "driver",
    m.guide && "guide",
  ].filter((x): x is string => !!x);
  return [own.length ? `no ${join(own, "or")}` : "", ...m.other]
    .filter(Boolean)
    .join("; ");
}
const fieldOf = (m: Missing) =>
  m.driver ? "driver" : m.guide ? "guide" : m.bus ? "vehicle" : "driver";

/** 这台车怎么叫（同 Assign 卡片）：有字母「Bus A」，没字母写车号。 */
function busName(b: AutoBlock): string {
  const { bus_label, van, id } = b.car;
  return bus_label ? `Bus ${bus_label}` : van ? `Bus ${van}` : `Bus #${id}`;
}

const pickable = (g: AutoBlock["guests"][number]) =>
  g.relay_status !== "no_show";

interface When {
  at: string;
  /** 「at 8:30 AM」「on Sat, Jan 2 at 8:30 AM」。 */
  on: string;
  /** 「8:30 AM text」「text on Sat, Jan 2 at 8:30 AM」。 */
  text: string;
  /** before 还没到点 / due 到点 10 分钟内 / after 过了 / past 以前的日子。 */
  phase: "before" | "due" | "after" | "past";
}

/** 自动发那一刻和现在比；时间读不懂 = null。 */
export function autoWhen(a: Auto, date: string, now: AutoNow): When | null {
  const at = clock(a.time);
  if (!at) return null;
  const today = date === now.today;
  return {
    at: at.text,
    on: today ? `at ${at.text}` : `on ${fmtShort(date)} at ${at.text}`,
    text: today ? `${at.text} text` : `text on ${fmtShort(date)} at ${at.text}`,
    phase:
      date < now.today
        ? "past"
        : !today || now.minute < at.minute
          ? "before"
          : now.minute < at.minute + DUE_MINUTES
            ? "due"
            : "after",
  };
}

/** 没存的这台车会影响自动发给谁吗（只改备注、酒店、座位、字母不影响）。 */
export const changesCrew = (v: UnsavedVehicle) =>
  v.kind !== "changed" ||
  v.changes.some((c) =>
    ["driver", "guide", "vehicle", "farm out"].includes(c.item),
  );

/** 没存的话，到点会怎样（半句，接在「not saved:」后面）。saved = 后端存着的司机、导游；willSend = 存着的那份排齐了。 */
export function ifNotSaved(
  v: UnsavedVehicle,
  saved: CarCrew,
  willSend: boolean,
  when: When,
  /** 前面已经写了换成谁 ⇒ 不再写「, not DAN」。 */
  short = false,
): string {
  if (!willSend) return `will NOT send ${when.on}`;
  if (v.kind === "removed" || !v.now) {
    const who = uniq([saved.driver, saved.guide]);
    return who.length ? `${when.text} still goes to ${and(who)}` : "";
  }
  const was: string[] = [];
  const now: string[] = [];
  for (const k of ["driver", "guide"] as const)
    // 名字两边写法可能不一样：页面上真的换了这一项才算。
    if (v.changes.some((c) => c.item === k) && saved[k] !== v.now[k]) {
      was.push(saved[k]);
      now.push(v.now[k]);
    }
  if (uniq(was).length) {
    const to = uniq(now).filter((n) => !was.includes(n));
    return `${when.text} goes to ${and(uniq(was))}${to.length && !short ? `, not ${join(to, "or")}` : ""}`;
  }
  return `${when.text} uses the old schedule`;
}

export interface SectionInput {
  pull: RelayPull;
  date: string;
  tour: number | null;
  name: string;
  blocks: AutoBlock[];
  /** 这一节的司机、导游；null = 名单没读到。 */
  crew: CrewPerson[] | null;
  /** 这个团没存的车。 */
  unsaved: UnsavedVehicle[];
  now: AutoNow;
}

export interface SectionNote {
  lines: AutoLine[];
  /** 没排齐的车已经写在 lines 里 ⇒ 原来那行红字不重复出。 */
  problems: boolean;
  /** 没存的车已经写在 lines 里 ⇒ 原来那个红框不重复出。 */
  held: boolean;
}

/**
 * 后端存着的这台车（删掉的一组可能几台）：到点会不会发、发给谁。读后端给的，读不到才用页面上次读的那份。
 * 没排齐的车到点不发，不管页面上是改了还是删了。
 */
function savedState(
  v: UnsavedVehicle,
  blocks: AutoBlock[],
  crew: CrewPerson[] | null,
): { saved: CarCrew; willSend: boolean } {
  const mine = blocks.filter(
    (b) => b.car.id !== null && v.savedIds.includes(b.car.id),
  );
  const ready = mine.filter((b) => !b.car.problems?.length);
  if (mine.length && !ready.length)
    return { saved: { driver: "", guide: "" }, willSend: false };
  const ids = ready.map((b) => b.car.id);
  const on = (role: (r: string) => boolean) =>
    uniq(
      (crew ?? [])
        .filter((p) => p.cars.some((c) => ids.includes(c.id) && role(c.role)))
        .map((p) => p.name),
    ).join(", ");
  const saved = {
    driver:
      uniq(ready.map((b) => b.car.driver ?? "")).join(", ") ||
      v.saved?.driver ||
      "",
    guide: on((r) => r !== "Driver") || v.saved?.guide || "",
  };
  return {
    saved,
    willSend: mine.length
      ? true
      : !!v.savedIds.length && !!saved.driver && !!saved.guide,
  };
}

/** 接在「Can’t text RICK: 」后面（原因已经写了去哪里补，hoover-crew.ts crewWhy）。 */
function cantText(why: string): string {
  if (CAR_HELD.test(why))
    return `${endDot(why.replace(CAR_HELD, "vehicle not complete"))} Fix it on Assign, then Save.`;
  return endDot(why.replace(/^No /, "no "));
}

const RED_CARD = /^Removed by CCL/;
/** 车没排齐，后端把车上的人整个挡住（dispatch_required.blocked_why）。 */
const CAR_HELD = /^Vehicle not complete/;

/** Send 页 Hoover 那一节色条下面的几句；null = 不出（旧后端、不是自动发的那个团、没有客人）。 */
export function hooverAutoNote(x: SectionInput): SectionNote | null {
  const a = x.pull.hoover_auto;
  const guests = x.blocks.flatMap((b) => b.guests).filter(pickable);
  if (a === undefined || !guests.length) return null;
  const only = (lines: AutoLine[]): SectionNote => ({
    lines,
    problems: false,
    held: false,
  });
  const waitingAny =
    guests.some((g) => !g.sent) || !!x.crew?.some((p) => !p.sent_at && !p.why);
  if (a === null)
    return x.date >= x.now.today && waitingAny
      ? only([
          {
            tone: "red",
            text: "Can’t check automatic sending. Refresh, or click Preview & send.",
          },
        ])
      : null;
  if (a.manifest_id != null && a.manifest_id !== x.tour) return null;
  const when = autoWhen(a, x.date, x.now);
  if (!when) return null;

  const sent = sentLines(x, when);
  if (!a.enabled)
    return only(
      when.phase !== "past" && waitingAny
        ? [
            {
              tone: "red",
              text: "Automatic sending is off. Click Preview & send.",
            },
          ]
        : sent,
    );
  if (when.phase === "past") return only(sent);

  const before = when.phase === "before";
  const lanes = [
    a.send_guests !== false && "guests",
    a.send_drivers !== false && "drivers",
    a.send_guides !== false && "guides",
  ].filter((l): l is string => !!l);
  const some = lanes.length < 3 ? ` (${and(lanes)} only)` : "";
  const unsaved =
    before && (a.send_drivers !== false || a.send_guides !== false)
      ? x.unsaved.filter(changesCrew)
      : [];
  const unsavedIds = new Set(unsaved.flatMap((v) => v.savedIds));
  const waitingIn = (b: AutoBlock) =>
    b.guests.some((g) => pickable(g) && !g.sent) ||
    !!x.crew?.some(
      (p) => !p.sent_at && !p.why && p.cars.some((c) => c.id === b.car.id),
    );

  const left = x.blocks.filter(
    (b) => b.car.id === null || !unsavedIds.has(b.car.id),
  );
  const good = left.filter((b) => !b.car.problems?.length);
  const goodWaiting = good.filter(waitingIn);
  // 过点以后，员工已经手动发完的车不再说没发；客人发了、司机导游被这台车挡着没发的照说。
  const notReady = left.filter(
    (b) =>
      b.car.problems?.length &&
      (before ||
        waitingIn(b) ||
        x.crew?.some(
          (p) =>
            !p.sent_at &&
            CAR_HELD.test(p.why) &&
            p.cars.some((c) => c.id === b.car.id),
        )),
  );
  const single = left.length === 1 && !unsaved.length;
  const bad = notReady.map((b): AutoLine => {
    const noBus = b.car.id === null;
    const bus = noBus ? x.name : busName(b);
    const m = missingOf(b.car.problems ?? []);
    const what = noBus ? "no bus" : missingText(m);
    // 有蓝字那一行写了时间，这里就不重复写。
    const wont = before
      ? `will NOT send${goodWaiting.length ? "" : ` ${when.on}`}`
      : "not sent";
    return {
      tone: "red",
      text: endDot(
        single
          ? `${cap(wont)}: ${bus} ${what.startsWith("no ") ? "has " : "– "}${what}`
          : `${bus} ${wont}: ${what}`,
      ),
      go: { label: `Go to ${bus} ›`, carId: b.car.id, field: fieldOf(m) },
    };
  });

  const lines: AutoLine[] = [];
  if (before) {
    if (goodWaiting.length)
      lines.push({
        tone: "blue",
        text:
          bad.length || unsaved.length
            ? `${and(goodWaiting.map(busName))} ${goodWaiting.length === 1 ? "sends" : "send"} automatically ${when.on}${some}`
            : `Sends automatically ${when.on}${some}`,
      });
    else if (!bad.length && !unsaved.length) lines.push(...sent);
  } else if (when.phase === "due" && goodWaiting.length)
    lines.push({
      tone: "blue",
      text: `Sending now (${when.at}). Refresh to check.`,
    });
  else {
    const rest = waitingNames(x, good);
    if (rest)
      lines.push({
        tone: "red",
        text: `Not sent: ${endDot(rest)} Tick Send manually, then click Preview & send.`,
      });
    else if (!bad.length) lines.push(...sent);
  }
  lines.push(...bad);

  // 红卡：客人照发，那台车的司机、导游不发（Annie 12-29 第 6 题）。
  const red = new Map<number, string[]>();
  for (const p of x.crew ?? [])
    if (!p.sent_at && RED_CARD.test(p.why))
      for (const c of p.cars)
        if (!unsavedIds.has(c.id))
          red.set(c.id, [...(red.get(c.id) ?? []), p.name]);
  for (const [id, names] of red) {
    const b = x.blocks.find((k) => k.car.id === id);
    const bus = b ? busName(b) : "This bus";
    lines.push({
      tone: "red",
      text: endDot(
        before
          ? `${bus} red card: text goes to guests, not ${join(uniq(names), "or")}`
          : `${bus} red card: ${and(uniq(names))} not texted`,
      ),
      go: { label: `Go to ${bus} ›`, carId: id, field: "vehicle" },
    });
  }

  for (const v of unsaved) {
    const { saved, willSend } = savedState(v, x.blocks, x.crew);
    lines.push({
      tone: "red",
      text: notSavedLine(v, ifNotSaved(v, saved, willSend, when)),
      go: { label: goLabel(v), vehicle: v },
    });
  }

  // 别的原因发不了的人（没号码、不在 HR……）：同一个原因一行，写去哪里补。
  // 红卡、没排齐的车、没存的车，上面那台车自己那一行已经写了。
  const saidCars = new Set([...unsavedIds, ...notReady.map((b) => b.car.id)]);
  const said = (p: CrewPerson) =>
    RED_CARD.test(p.why) ||
    (CAR_HELD.test(p.why) && p.cars.some((c) => saidCars.has(c.id)));
  const cant = new Map<string, string[]>();
  for (const p of x.crew ?? [])
    if (!p.sent_at && p.why && !said(p)) {
      const why = cantText(p.why);
      cant.set(why, [...(cant.get(why) ?? []), p.name]);
    }
  for (const [why, names] of cant)
    lines.push({ tone: "red", text: `Can’t text ${and(uniq(names))}: ${why}` });
  return {
    lines,
    problems: bad.length > 0,
    held: unsaved.length > 0 && x.unsaved.every((v) => unsaved.includes(v)),
  };
}

/** 「Bus A not saved: text on … goes to RICK, not DAN.」 */
export function notSavedLine(v: UnsavedVehicle, then: string): string {
  const state = v.error
    ? "save failed"
    : v.kind === "removed"
      ? "removed, not saved"
      : "not saved";
  return endDot(`${cap(v.name)} ${state}${then ? `: ${then}` : ""}`);
}

/** 键上的字：「Go to Bus A ›」。 */
export const goLabel = (v: UnsavedVehicle) =>
  `Go to ${v.kind === "removed" ? v.unitName : v.name} ›`;

/** 真正发出去的洛杉矶时间「8:34 AM」。 */
const laClock = (iso: string) =>
  new Date(iso)
    .toLocaleTimeString("en-US", {
      timeZone: LA_TIME_ZONE,
      hour: "numeric",
      minute: "2-digit",
    })
    .replace(/\s/g, " ");

/**
 * 发过的写一句：「Sent 8:30 AM」；员工手动发的「Sent manually」。谁发的、几点，每个人自己那一行有。
 * 以前的日子自动发了、还有人没发到：写没发到谁（不叫人去手动发）。
 */
function sentLines(x: SectionInput, when: When): AutoLine[] {
  const by = [
    ...x.blocks.flatMap((b) => b.guests).filter((g) => g.sent),
    ...(x.crew ?? []).filter((p) => p.sent_at),
  ].map((p) => isAutoSender(p.sent_by));
  if (!by.length) return [];
  const autoAt = [
    ...x.blocks.flatMap((b) => b.guests).filter((g) => g.sent),
    ...(x.crew ?? []),
  ]
    .filter((p) => isAutoSender(p.sent_by) && p.sent_at)
    .map((p) => p.sent_at!)
    .sort((p, q) => Date.parse(p) - Date.parse(q))[0];
  if (!by.includes(true)) return [{ tone: "plain", text: "Sent manually" }];
  const rest = when.phase === "past" ? waitingNames(x, x.blocks) : "";
  return [
    {
      tone: "green",
      text: `Sent ${autoAt ? laClock(autoAt) : when.at}${by.includes(false) ? ", some manually" : ""}`,
    },
    ...(rest
      ? [{ tone: "plain" as const, text: `Not sent: ${endDot(rest)}` }]
      : []),
  ];
}

/** 还没发到的人：「guide GWEN, order HB1」；三个以内写名字 / 单号，多了写数目。 */
function waitingNames(x: SectionInput, blocks: AutoBlock[]): string {
  const orders = blocks
    .flatMap((b) => b.guests)
    .filter((g) => pickable(g) && !g.sent)
    .map((g) => g.order_number);
  // 有一台没排齐的车，那个人整个不发（后端同样），写在那台车那一行。
  const ids = new Set(blocks.map((b) => b.car.id));
  const crew = (x.crew ?? []).filter(
    (p) => !p.sent_at && !p.why && p.cars.every((c) => ids.has(c.id)),
  );
  const names = (kind: CrewPerson["kind"]) =>
    crew.filter((p) => p.kind === kind).map((p) => p.name);
  const part = (l: string[], w: string) =>
    !l.length
      ? ""
      : l.length > 3
        ? s(l.length, w)
        : `${w}${l.length === 1 ? "" : "s"} ${and(l)}`;
  return [
    part(names("driver"), "driver"),
    part(names("guide"), "guide"),
    part(orders, "order"),
  ]
    .filter(Boolean)
    .join(", ");
}

export interface CardInput {
  pull: RelayPull;
  date: string;
  tour: number | null;
  /** 存过的排车行 id；新车、补开的空车 null。 */
  id: number | null;
  /** 页面上这台车还缺什么。 */
  missing: Pick<Missing, "driver" | "guide" | "bus">;
  /** 这台车没存的改动；存好了 = undefined。 */
  unsaved: UnsavedVehicle | undefined;
  redCard: boolean;
  now: AutoNow;
}

/** 「both」「a guide」「a driver, a guide and a vehicle」。 */
function pickWhat(m: CardInput["missing"]): string {
  if (m.driver && m.guide && !m.bus) return "both";
  return and(
    [m.driver && "a driver", m.guide && "a guide", m.bus && "a vehicle"].filter(
      (w): w is string => !!w,
    ),
  );
}

/** Assign 上 Hoover 车卡里的一句；null = 不出（没客人、关着、读不到、过点了又没什么要做的）。 */
export function hooverCardNote(x: CardInput): AutoLine | null {
  const a = x.pull.hoover_auto;
  if (!a?.enabled || (a.manifest_id != null && a.manifest_id !== x.tour))
    return null;
  const blocks = (x.pull.rounds.tour_car ?? []).filter(
    (b) => b.car.hoover === true && b.car.manifest_id === x.tour,
  );
  const waiting = (l: AutoBlock[]) =>
    l.some((b) => b.guests.some((g) => pickable(g) && !g.sent));
  if (!blocks.some((b) => b.guests.some(pickable))) return null;
  const when = autoWhen(a, x.date, x.now);
  if (!when || when.phase === "past" || when.phase === "due") return null;
  const v = x.unsaved;
  // 存不上的车：后端退回的原话更要紧，照旧出那一句。
  if (v?.error) return null;
  const mine = blocks.find((b) => b.car.id !== null && b.car.id === x.id);
  // 按人数多开的空车：团里已经有存好的车，这台还不算数。
  if (!mine && !v && blocks.some((b) => b.car.id !== null)) return null;
  const pick = pickWhat(x.missing);
  const todo = pick ? `pick ${pick} and press Save.` : "press Save.";

  if (when.phase === "after") {
    // 存着的那份没排齐（或还没有车）、还有人没发 ⇒ 存好以后要自己去发。没排齐的车，上面的司机、导游一定没发到。
    const m = missingOf(mine?.car.problems ?? []);
    const held = !!mine?.car.problems?.length && !(m.driver && m.guide);
    const notReady = !mine || !!mine.car.problems?.length;
    if (!notReady || (!pick && !v)) return null;
    if (!held && !waiting(mine ? [mine] : blocks)) return null;
    return {
      tone: "red",
      text: `Not sent: ${pick ? `pick ${pick}, press Save` : "press Save"}, then send on the Send tab.`,
    };
  }
  const willSend = !!mine && !mine.car.problems?.length;
  const crewLane = a.send_drivers !== false || a.send_guides !== false;
  if (v && willSend && crewLane && changesCrew(v)) {
    const then = ifNotSaved(v, savedState(v, blocks, null).saved, true, when);
    return { tone: "red", text: `Not saved: ${endDot(then)} ${cap(todo)}` };
  }
  if (!willSend && pick)
    return { tone: "red", text: `Will NOT send ${when.on}: ${todo}` };
  if (!willSend && v)
    return {
      tone: "red",
      text: `Not saved: will NOT send ${when.on}. Press Save.`,
    };
  // 只改了备注、酒店这类：照旧出黄条。红卡：那台车的人不发，卡上已经写了。
  if (v || x.redCard || !willSend) return null;
  return { tone: "blue", text: `Sends automatically ${when.on}` };
}

/** 点 Send 的弹窗里，Hoover 那一行后面的红字：没存的话到点会怎样；null = 不写（别的团、只改了备注、过点了）。 */
export function hooverPopupNote(
  v: UnsavedVehicle,
  pull: RelayPull,
  date: string,
  now: AutoNow,
): string | null {
  const a = pull.hoover_auto;
  if (!a?.enabled || (a.send_drivers === false && a.send_guides === false))
    return null;
  const tour = v.unit.startsWith("tour:") ? Number(v.unit.slice(5)) : null;
  if (a.manifest_id != null && a.manifest_id !== tour) return null;
  const blocks = (pull.rounds.tour_car ?? []).filter(
    (b) => b.car.hoover === true && b.car.manifest_id === tour,
  );
  if (!blocks.some((b) => b.guests.some(pickable))) return null;
  const when = autoWhen(a, date, now);
  if (when?.phase !== "before" || !changesCrew(v)) return null;
  const { saved, willSend } = savedState(v, blocks, null);
  return endDot(cap(ifNotSaved(v, saved, willSend, when, true)));
}
