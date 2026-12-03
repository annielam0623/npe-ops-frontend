/**
 * G368 Dispatch 必填（后端 2c 契约 docs/interfaces/g368-dispatch-required-2026-12-02.md）：
 * - 一台车 = Dispatch 上存了的一行，Farm out 不查。Morning Relay 要司机 + Bus #；Bus Tour 再要导游（或 Driver & Guide）。
 *   导游栏空着以前默认算 Driver & Guide，现在算缺导游。
 * - 司机 / 导游通知按车挡人（2c 更正，d6：「按车挡、别的车照发」，没有 Send anyway）：GET 带 `incomplete[]`（出红框列车），
 *   people[] 里在不齐车上的人 can_send = false、why 写原因、blocked_vehicles 列车；别的人照常能勾能发。
 *   send 照旧 200，多 `blocked[]` = 这次勾了但没发的人。
 * - Private Tour 暂时不查导游（后端开关，d6 在问 Annie）。
 * - 客人早班短信（relay-send）照旧按车软挡：blocked_cars 多一个 `missing`，problems 是后端原话，前端照写。
 */
export type IncompleteMissing = "driver" | "bus_no" | "guide";

/** driver-notice / guide-notice 的 `incomplete[]`、people[].blocked_vehicles、send 的 blocked[].vehicles 里一台不齐的车。 */
export interface IncompleteCar {
  assignment_id: number;
  shift: string;
  /** 班次显示名（Morning Relay 1st Round / Bus Tour …）。 */
  shift_name?: string | null;
  /** 团名（Morning Relay 没有 = null）。 */
  tour: string | null;
  bus_label: string | null;
  van: string | null;
  driver: string | null;
  missing: IncompleteMissing[];
  /** 后端英文原话（No driver / No bus number / No guide (pick a guide or Driver & Guide)）。 */
  labels: string[];
}

/** 红框里一台车一行：「Bus A (West Rim Bus Tour) · FREDDY · 2056 — No guide (pick a guide or Driver & Guide)」。 */
export function incompleteCarText(c: IncompleteCar): string {
  const who = c.bus_label
    ? `Bus ${c.bus_label}`
    : c.van
      ? `vehicle ${c.van}`
      : c.driver
        ? `${c.driver}’s vehicle`
        : "a vehicle";
  const head = [
    `${who} (${c.tour || c.shift_name || c.shift})`,
    c.driver || null,
    c.bus_label ? c.van : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return c.labels.length ? `${head} — ${c.labels.join("; ")}` : head;
}

/** 红框的话（第一句加粗）。 */
export function incompleteSendText(n: number): string {
  const it = n === 1 ? "it" : "them";
  return `${n} vehicle${n === 1 ? " is" : "s are"} missing a driver, bus number or guide. The drivers and guides on ${it} won’t be texted until you fill ${it} in on the Assign tab, Save, then Refresh. Everyone else is texted as usual.`;
}

/** send 返回的 blocked[] 里一位（这次勾了、在不齐的车上、没发）。 */
export interface BlockedPerson {
  key: string;
  name: string;
  /** 后端原话：Vehicle not complete: Bus 2621 — No guide (pick a guide or Driver & Guide)。 */
  why: string;
  vehicles: IncompleteCar[];
}

/** 发送结果里没发的人（红字）；没有 = null。 */
export function blockedLine(list: BlockedPerson[] | undefined): string | null {
  if (!list?.length) return null;
  return `Not texted: ${list.map((p) => `${p.name} (${p.why})`).join(", ")}.`;
}
