/**
 * Hoover Dam 的司机、导游跟客人一起发（G491，Annie 2027-01-01「上线，发送块加团名，动手」；
 * 样稿 docs/previews/hoover-send-block）。这里只有纯函数：谁列在 Hoover 那一节、谁留在 Step 1、几点自动发。
 *
 * 数据从哪来：relay-pull 的车（car.hoover）+ driver-notice / guide-notice 带 tour 再读一份（只看这个团的车）。
 * 到哪去：Tour bus pick up 里 Hoover 那一节；Step 1 两份名单只去掉真的列进那一节的那一份。
 *
 * ⛔ 认 Hoover 只看后端的 `hoover` 和 assignment_id，不看团名。没带这些键（旧后端）、对不上车、读不到 ⇒
 * 人留在 Step 1，不能两边都没有。
 */
import type { DriverNotice, GuideNotice, RelayPull } from "@/lib/dispatch-api";
import { laMinuteOfDay } from "@/lib/la-date";
import { sendToday } from "@/lib/other-day";

export type CrewKind = "driver" | "guide";

/** 一个 Hoover 团带 tour 读回来的两份名单。 */
export interface HooverNotices {
  drivers: DriverNotice;
  guides: GuideNotice;
}

/** Hoover 那一节里的一个人（开两台车也是一个，勾选和短信都只有一份）。 */
export interface CrewPerson {
  /** `driver:hr:12` / `guide:hr:12`。 */
  id: string;
  kind: CrewKind;
  key: string;
  name: string;
  phone: string;
  cars: { id: number; van: string; role: string }[];
  /** 司机兼导游：只发司机那一条（Annie「司机兼导游只用一条信息就够了吧」）。 */
  both: boolean;
  sent_at: string | null;
  sent_by: string;
  /** 发不了的原因；"" = 能发。 */
  why: string;
}

interface NoticeCar {
  assignment_id?: number | null;
  hoover?: boolean;
  van: string | null;
  sent_at?: string | null;
  sent_by?: string;
}
interface NoticeLike {
  key: string;
  name: string;
  phone: string;
  can_send: boolean;
  why: string;
  cars: NoticeCar[];
}

/** relay-pull 里 Hoover 的车：manifest_id → 排车行 id。 */
export function hooverCars(pull: RelayPull | null): Map<number, Set<number>> {
  const out = new Map<number, Set<number>>();
  for (const { car } of pull?.rounds.tour_car ?? []) {
    if (car.hoover !== true || typeof car.manifest_id !== "number") continue;
    const ids = out.get(car.manifest_id) ?? new Set<number>();
    if (car.id !== null) ids.add(car.id);
    out.set(car.manifest_id, ids);
  }
  return out;
}

/**
 * 后端说不是 Tour bus pick up 的团（带 tour 读名单回 400）⇒ 它的车不当 Hoover：不出蓝字、不算 Hoover 那一节。
 * 2026-12 起别的团的 TI 客人也排在这一块，旧后端（f3c32ce7）把这些车也标了 hoover: true。
 */
export function unmarkTours(pull: RelayPull, tours: number[]): RelayPull {
  if (!tours.length) return pull;
  return {
    ...pull,
    rounds: {
      ...pull.rounds,
      tour_car: (pull.rounds.tour_car ?? []).map((b) =>
        typeof b.car.manifest_id === "number" &&
        tours.includes(b.car.manifest_id)
          ? { ...b, car: { ...b.car, hoover: false } }
          : b,
      ),
    },
  };
}

const carsIn = (p: NoticeLike, ids: ReadonlySet<number>) =>
  p.cars.filter(
    (c): c is NoticeCar & { assignment_id: number } =>
      c.hoover === true &&
      typeof c.assignment_id === "number" &&
      ids.has(c.assignment_id),
  );

const WHY_RED =
  "Removed by CCL (red card). Remove the vehicle or change it in Assign.";

/** 这个团的司机、导游（司机在前）。 */
export function hooverCrew(
  n: HooverNotices,
  ids: ReadonlySet<number>,
): CrewPerson[] {
  const driven = new Map<string, Set<number>>();
  for (const p of n.drivers.people)
    driven.set(p.key, new Set(carsIn(p, ids).map((c) => c.assignment_id)));
  // 他带的 Hoover 车全是自己开的才算司机兼导游；有一台是别人开的，导游那条照发（后端 d4 2027-01-01）。
  const both = new Map<string, Set<number>>();
  for (const p of n.guides.people) {
    const led = carsIn(p, ids).map((c) => c.assignment_id);
    const own = driven.get(p.key);
    if (!led.length || !own?.size) continue;
    // 后端直接说了就听它的；没说才自己比。
    if (
      p.driver_guide ??
      (p.key.startsWith("hr:") && led.every((id) => own.has(id)))
    )
      both.set(p.key, new Set(led));
  }
  const rows = (kind: CrewKind, list: DriverNotice | GuideNotice) => {
    const red = list.ccl_removed ?? [];
    const off =
      list.page_open === false
        ? list.page_off_text || "This page is turned off."
        : "";
    return (list.people as NoticeLike[]).flatMap((p): CrewPerson[] => {
      const cars = carsIn(p, ids);
      if (!cars.length || (kind === "guide" && both.has(p.key))) return [];
      const sent = cars.find((c) => c.sent_at);
      // 红卡只挡那一台车上的人（Annie 12-29 第 6 题）；后端没说是哪一台 ⇒ 都先挡着。
      const isRed = red.some(
        (r) =>
          r.assignment_id == null ||
          cars.some((c) => c.assignment_id === r.assignment_id),
      );
      const led = kind === "driver" ? both.get(p.key) : undefined;
      return [
        {
          id: `${kind}:${p.key}`,
          kind,
          key: p.key,
          name: p.name,
          phone: p.phone,
          cars: cars.map((c) => ({
            id: c.assignment_id,
            van: c.van ?? "",
            role: led?.has(c.assignment_id)
              ? "Driver & Guide"
              : kind === "driver"
                ? "Driver"
                : "Guide",
          })),
          both: !!led,
          sent_at: sent?.sent_at ?? null,
          sent_by: sent?.sent_by ?? "",
          why: off || (isRed ? WHY_RED : p.can_send ? "" : p.why),
        },
      ];
    });
  };
  return [...rows("driver", n.drivers), ...rows("guide", n.guides)];
}

/** 真的列进 Hoover 那一节的「谁 + 哪台车」，Step 1 只去掉这些。 */
export function movedCars(
  kind: CrewKind,
  n: HooverNotices,
  ids: ReadonlySet<number>,
): string[] {
  const list = kind === "driver" ? n.drivers : n.guides;
  return (list.people as NoticeLike[]).flatMap((p) =>
    carsIn(p, ids).map((c) => `${p.key}|${c.assignment_id}`),
  );
}

/** Step 1 的名单：去掉列进 Hoover 那一节的那一份；同一天还有别的车的人照旧留着（只写别的车）。 */
export function stepPeople<
  P extends { key: string; cars: { assignment_id?: number | null }[] },
>(people: P[], moved: ReadonlySet<string>): P[] {
  if (!moved.size) return people;
  return people.flatMap((p) => {
    const cars = p.cars.filter(
      (c) => !moved.has(`${p.key}|${c.assignment_id}`),
    );
    if (cars.length === p.cars.length) return [p];
    return cars.length ? [{ ...p, cars }] : [];
  });
}

const n = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;

/** 「2 drivers, 1 guide, 3 guests」（0 的不写；司机兼导游算司机）。 */
export function peopleCount(crew: CrewPerson[], guests = 0): string {
  const d = crew.filter((p) => p.kind === "driver").length;
  const g = crew.length - d;
  return [d && n(d, "driver"), g && n(g, "guide"), guests && n(guests, "guest")]
    .filter(Boolean)
    .join(", ");
}

/** "08:30" → "8:30 AM"；读不懂 = null。 */
function clock(hm: string): { text: string; minute: number } | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hm);
  const h = Number(m?.[1]);
  const min = Number(m?.[2]);
  if (!m || h > 23 || min > 59) return null;
  return {
    text: `${h % 12 || 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`,
    minute: h * 60 + min,
  };
}

/** 洛杉矶现在几点（分钟）；检查脚本可以设 window.__laMinute 固定（同 sendToday 的 __laToday）。 */
function nowMinute(): number {
  const fixed =
    typeof window !== "undefined"
      ? (window as unknown as { __laMinute?: unknown }).__laMinute
      : undefined;
  return typeof fixed === "number" ? fixed : laMinuteOfDay();
}

/**
 * Tour bus pick up 标题旁边那句蓝字。开关关着、读不到、这一天没有 Hoover、时间已经过了 ⇒ null，不显示。
 * 时间读 hoover_auto，不写死；只发一部分人时写明发给谁。
 */
export function hooverAutoText(pull: RelayPull, date: string): string | null {
  const a = pull.hoover_auto;
  if (!a?.enabled) return null;
  const block = (pull.rounds.tour_car ?? []).find(
    ({ car }) =>
      car.hoover === true &&
      (a.manifest_id == null || car.manifest_id === a.manifest_id),
  );
  const at = clock(a.time);
  const who = [
    a.send_guests !== false && "guests",
    a.send_drivers !== false && "drivers",
    a.send_guides !== false && "guides",
  ].filter(Boolean);
  if (!block || !at || !who.length) return null;
  const today = sendToday();
  if (date < today || (date === today && nowMinute() >= at.minute)) return null;
  return `${block.car.tour_name || "Hoover Dam"} will send automatically at ${at.text}${
    who.length < 3 ? ` (${who.join(" and ")} only)` : ""
  }`;
}
