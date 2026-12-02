/**
 * G368 Dispatch 必填（后端 2c 契约 docs/interfaces/g368-dispatch-required-2026-12-02.md）：
 * - 一台车 = Dispatch 上存了的一行，Farm out 不查。Morning Relay 要司机 + Bus #；Bus Tour / Private Tour 再要导游（或 Driver & Guide）。
 *   导游栏空着以前默认算 Driver & Guide，现在算缺导游。
 * - driver-notice / guide-notice 的 GET 带 `incomplete[]`：有 ⇒ Send texts now 灰掉、出红框（同 CCL 红卡的做法）。
 * - send 时后端硬挡整天：400 `{detail: {detail, code: "DISPATCH_INCOMPLETE", vehicles}}`，没有 Send anyway。
 * - 客人早班短信（relay-send）照旧按车软挡：blocked_cars 多一个 `missing`，problems 是后端原话，前端照写。
 */
export const DISPATCH_INCOMPLETE_CODE = "DISPATCH_INCOMPLETE";

export type IncompleteMissing = "driver" | "bus_no" | "guide";

/** driver-notice / guide-notice 的 `incomplete[]`、400 DISPATCH_INCOMPLETE 的 `vehicles[]` 里一台不齐的车。 */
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

export function incompleteSendText(n: number): string {
  return `Can’t send yet: ${n} vehicle${n === 1 ? " is" : "s are"} missing a driver, bus number or guide. Fill ${n === 1 ? "it" : "them"} in on the Assign tab, Save, then Refresh.`;
}
