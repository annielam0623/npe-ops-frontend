"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { isStatus } from "@/lib/api-errors";
import { fieldError, fieldErrorCode } from "@/lib/field-api";
import { type DriverDay, fetchDriverDay } from "@/lib/field-driver-api";
import { buildChangePasswordRedirectUrl } from "@/lib/safe-redirect";

import { DriverBody } from "./driver-body";
import { FieldFrame, FieldNotice } from "./field-frame";

type State =
  | { kind: "loading" }
  | { kind: "ready"; day: DriverDay; readAt: number }
  | { kind: "expired" }
  | { kind: "closed" }
  | { kind: "error"; message: string };

/**
 * 司机手机页（旧后台 /driver，app/templates/field/driver_home.html），原样搬。读名单、过期、关页、存好没刷新的写法同导游页
 * （guide-view.tsx）；Messages 在 DriverBody 里单独读，晚到或失败都不挡名单。
 */
export function DriverView({ date }: { date: string | null }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  /** 已经存好、但重读名单没成功：名单留着，只说明数字可能是旧的。 */
  const [stale, setStale] = useState(false);
  const latest = useRef(0);

  const load = useCallback(
    async (refresh: boolean) => {
      const mine = ++latest.current;
      const readAt = performance.now();
      try {
        const day = await fetchDriverDay(date);
        if (mine !== latest.current) return;
        setState({ kind: "ready", day, readAt });
        setStale(false);
      } catch (e) {
        if (mine !== latest.current) return;
        if (isStatus(e, 401)) setState({ kind: "expired" });
        else if (fieldErrorCode(e) === "page_closed")
          setState({ kind: "closed" });
        else if (fieldErrorCode(e) === "password_change")
          // 用密码登录、还没改初始密码：同旧页，先去改密码再回来。
          window.location.href = buildChangePasswordRedirectUrl(
            window.location.href,
          );
        else if (refresh) setStale(true);
        else {
          setState({
            kind: "error",
            message: fieldError(e, "Could not load your guest list."),
          });
        }
      }
    },
    [date],
  );

  useEffect(() => {
    setState({ kind: "loading" });
    void load(false);
    return () => {
      latest.current += 1;
    };
  }, [load]);

  const refresh = useCallback(() => void load(true), [load]);

  if (state.kind === "expired") {
    const here = `/field/driver${date ? `?date=${encodeURIComponent(date)}` : ""}`;
    return (
      <FieldNotice
        state="expired"
        signInHref={`/auth/login?next=${encodeURIComponent(here)}`}
      />
    );
  }
  if (state.kind === "closed") return <FieldNotice state="closed" />;
  if (state.kind === "loading") {
    return (
      <FieldFrame roleLabel="Driver">
        <p className="empty-l" role="status">
          Loading…
        </p>
      </FieldFrame>
    );
  }
  if (state.kind === "error") {
    return (
      <FieldFrame roleLabel="Driver">
        <p className="gl-err" role="alert">
          {state.message}
        </p>
        <button
          type="button"
          className="retry"
          onClick={() => {
            setState({ kind: "loading" });
            void load(false);
          }}
        >
          Try again
        </button>
      </FieldFrame>
    );
  }

  const { day } = state;
  return (
    <FieldFrame roleLabel={day.role_label}>
      {stale ? (
        <div className="stale-note" role="alert">
          <p className="gl-err">
            Your change was saved, but the page could not refresh. The totals
            may be old.
          </p>
          <button type="button" className="retry" onClick={refresh}>
            Refresh
          </button>
        </div>
      ) : null}
      <div className="drv">
        <section className="hello">
          <h1>{`Good morning, ${day.name}`}</h1>
          <p className="date">{day.today_label}</p>
          {day.show_availability ? (
            <p className="avail-link">
              {/* 后端的页面，点了要用自己的账号登录（短信链接打不开它）。 */}
              <a href="/my-availability">My availability</a>
            </p>
          ) : null}
          {day.is_today ? null : (
            <p className="date-note">
              This is your plan for {day.today_label}.
              {day.can_mark_relay ? "" : " You can mark guests on the day."}
            </p>
          )}
        </section>
        <DriverBody day={day} readAt={state.readAt} onChanged={refresh} />
      </div>
    </FieldFrame>
  );
}
