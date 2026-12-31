/**
 * 同一块数据同一时刻只留一个请求（Live drivers 慢的时候每 30 秒叠一个，永远等不到结果，2026-12-30）。
 *
 * - "now"：马上发，还在跑的那个取消（换日期、Retry、打开页签、写完后重拉）；
 * - "poll"：自动刷新，同一个 key 还在跑就跳过这一轮；
 * - "after"：同一个 key 还在跑就等它回来后补一次（几次只补一次），没在跑就马上发。
 *
 * 出错、取消都会放开，下一轮照常能发。超过 STALE_MS 还没回来当作断了（电脑睡眠、断网），下一轮取消它重发。
 */
export type FlightMode = "now" | "poll" | "after";

/** Cloudflare 等源站最多约 100 秒，过了这个时间不会再有回包。 */
const STALE_MS = 120_000;

type Work = (signal: AbortSignal) => Promise<void>;

interface Flight {
  key: string;
  controller: AbortController;
  startedAt: number;
  done: Promise<void>;
  again: Work | null;
}

export class SingleFlight {
  private current: Flight | null = null;

  /** work 自己处理报错；被取消（signal.aborted）时不要再改页面。 */
  run(key: string, mode: FlightMode, work: Work): Promise<void> {
    const running = this.current;
    if (
      running &&
      mode !== "now" &&
      running.key === key &&
      Date.now() - running.startedAt < STALE_MS
    ) {
      if (mode === "after") running.again = work;
      return running.done;
    }
    this.cancel();
    const flight: Flight = {
      key,
      controller: new AbortController(),
      startedAt: Date.now(),
      done: Promise.resolve(),
      again: null,
    };
    this.current = flight;
    flight.done = work(flight.controller.signal).finally(() => {
      if (this.current !== flight) return;
      this.current = null;
      if (flight.again) void this.run(key, "now", flight.again);
    });
    return flight.done;
  }

  cancel(): void {
    const running = this.current;
    this.current = null;
    running?.controller.abort();
  }
}
