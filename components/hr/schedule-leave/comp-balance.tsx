"use client";

import { useEffect, useState } from "react";

import { type CompBalance, compDays, fetchCompBalance } from "@/lib/holiday-comp-api";

/*
 * G429 请假框里的调休余额（preview v1 第 4 节）：类别是调休时，Type 下面一行余额；超了红框、提交键灰掉（后端也拦，红字原样）。
 * 审批框用队列里带的 comp_balance；主管录假用 GET holiday-comp/{id}。
 */

/** 主管录假 / 改假：读这个人的额度（compKind 没有 = 这组没用公司假日，不读）。 */
export function useCompBalance(employeeId: number, compKind: string | null | undefined): CompBalance | null {
  const [b, setB] = useState<CompBalance | null>(null);
  useEffect(() => {
    if (!compKind) return;
    const ac = new AbortController();
    fetchCompBalance(employeeId, ac.signal)
      .then((x) => !ac.signal.aborted && setB(x))
      .catch(() => {});
    return () => ac.abort();
  }, [employeeId, compKind]);
  return compKind ? b : null;
}

/**
 * before = 这次之前还剩几天（审批框：available 已经扣了这张 pending，所以 before = available + 这张原本的天数）；
 * n = 这次要用几天。
 */
export function compCheck(
  b: CompBalance,
  name: string,
  before: number,
  n: number,
): { line: string; over: string | null } {
  const left = before - n;
  const line =
    `Comp days: ${b.earned} earned · ${b.used} used` +
    (b.pending ? ` · ${b.pending} waiting` : "") +
    ` · this request ${n} day${n === 1 ? "" : "s"} ⇒ ${left} left.`;
  const over =
    n > 0 && left < 0
      ? `${name} has ${compDays(before)} left, and this request is ${n} day${n === 1 ? "" : "s"}. Change the dates, or pick another type.`
      : null;
  return { line, over };
}

export const COMP_WHOLE_DAYS = "Comp days are for whole days only.";

export function CompLine({ text }: { text: string }) {
  return (
    <div data-comp-balance className="text-[12.5px] text-[#1a1a1a]">
      {text}
    </div>
  );
}
