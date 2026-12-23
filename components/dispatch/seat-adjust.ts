/**
 * 临时调座位数的规则（Annie 2026-10-17；后端 `dispatch.py` 保存时校验，口径同）：
 * 只改这一天这台车，不改 Vehicles 里的固定座位数。
 * - 座位数 ≥ 54（full size）：只能 0 或 +1，所以只有它显示 +；
 * - 其他车（后端 ≤ 40 只能减，41–53 其实也让加，Annie 定「除了 full size，其他车都只有 −」）：只有 −；
 * - 通用上下限 −10..+10，有效座位数最少 1；没填座位数的车不给调。
 * Caps（Annie 2026-12-22「staff可以在dispatch的bus assignment上调节+增加到caps的数额」，样稿 TbAEXEeUz3mV69ayEQ82Xd
 * v1797965448-9a4b ④）：Vehicles 填了 Caps 的车一律有 +（小车也有），加到 Caps 为止；− 照上面；没填 Caps 完全照上面。
 * 后端保存时按 Caps 校验（dispatch.py）。
 */
export const LARGE_BUS_SEATS = 54;
export const SEAT_ADJUST_MIN = -10;
export const SEAT_ADJUST_MAX = 10;

export const isLargeBus = (base: number) => base >= LARGE_BUS_SEATS;

/** 有没有 + 键：有 Caps 的车都有；没 Caps 只有大车有。 */
export const hasSeatUp = (base: number, caps?: number | null) =>
  caps != null || isLargeBus(base);

export function canSeatUp(
  base: number,
  adj: number,
  caps?: number | null,
): boolean {
  if (caps != null) return base + adj < caps;
  return isLargeBus(base) && adj < 1;
}

export function canSeatDown(base: number, adj: number): boolean {
  if (isLargeBus(base)) return adj > 0;
  return adj > SEAT_ADJUST_MIN && base + adj > 1;
}

/** 这台车今天实际能坐几位。 */
export const effectiveSeats = (base: number, adj: number) =>
  Math.max(1, base + adj);

/** 今天的座位比 Caps 还多（Settings 后来把 Caps 改小了）：+ 灰、小字变红「Over Caps N」，后端存这天时报错。 */
export const overCaps = (base: number, adj: number, caps?: number | null) =>
  caps != null && effectiveSeats(base, adj) > caps;
