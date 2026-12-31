"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { isStatus } from "@/lib/api-errors";
import {
  fetchGuideDay,
  fieldError,
  type GuideDay,
  fieldErrorCode,
} from "@/lib/field-api";
import { buildChangePasswordRedirectUrl } from "@/lib/safe-redirect";

import { FieldFrame, FieldNotice } from "./field-frame";
import { GUIDE_HOWTO } from "./guide-howto";
import { GuideRun } from "./guide-run";

type State =
  | { kind: "loading" }
  | { kind: "ready"; day: GuideDay; readAt: number }
  | { kind: "expired" }
  | { kind: "closed" }
  | { kind: "error"; message: string };

const LOAD_FAILED = "Could not load your guest list.";

/**
 * 导游手机页（旧后台 /guide，app/templates/field/guide_home.html），原样搬。跟旧页不同的只有：
 * 旧页存好后整页重新载入，这里在原地重读一次；读不到名单时写红字 + Try again（旧页会写成「No bus today」）。
 */
export function GuideView({ date }: { date: string | null }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  /** 已经存好、但重读名单没成功：名单留着，只说明数字可能是旧的。 */
  const [stale, setStale] = useState(false);
  const latest = useRef(0);

  const load = useCallback(
    async (refresh: boolean) => {
      const mine = ++latest.current;
      const readAt = performance.now();
      try {
        const day = await fetchGuideDay(date);
        if (mine !== latest.current) return;
        setState({ kind: "ready", day, readAt });
        setStale(false);
      } catch (e) {
        if (mine !== latest.current) return;
        if (isStatus(e, 401)) setState({ kind: "expired" });
        else if (fieldErrorCode(e) === "page_closed")
          setState({ kind: "closed" });
        else if (fieldErrorCode(e) === "password_change")
          // 用密码登录、还没改初始密码的导游：同旧页，先去改密码再回来。
          window.location.href = buildChangePasswordRedirectUrl(
            window.location.href,
          );
        else if (refresh) setStale(true);
        else setState({ kind: "error", message: fieldError(e, LOAD_FAILED) });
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
    const here = `/field/guide${date ? `?date=${encodeURIComponent(date)}` : ""}`;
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
      <FieldFrame roleLabel="Guide">
        <p className="empty-l" role="status">
          Loading…
        </p>
      </FieldFrame>
    );
  }
  if (state.kind === "error") {
    return (
      <FieldFrame roleLabel="Guide">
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
      <section className="hello">
        <h1>Hello, {day.name}</h1>
        <p className="date">{day.today_label}</p>
        {/* 后端的页面，点了要先登录（短信链接打不开它）。 */}
        {day.show_availability ? (
          <p className="avail-link">
            <a href="/my-availability">My availability</a>
          </p>
        ) : null}
      </section>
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
      <GuideRuns day={day} readAt={state.readAt} onChanged={refresh} />
    </FieldFrame>
  );
}

/** 名单 + How to use；只读预览（guide-preview.tsx）共用。 */
export function GuideRuns({
  day,
  preview = false,
  readAt,
  onChanged,
}: {
  day: GuideDay;
  preview?: boolean;
  readAt: number;
  onChanged: () => void;
}) {
  return (
    <>
      {day.runs.length ? (
        day.runs.map((run) => (
          <GuideRun
            key={run.id}
            run={run}
            showTitle={day.runs.length > 1}
            isToday={day.is_today}
            preview={preview}
            opensNote={day.opens_note}
            readAt={readAt}
            onChanged={onChanged}
          />
        ))
      ) : (
        <section className="placeholder">
          <div className="ph-title">No bus today</div>
          <p className="ph-body">
            You are not on a bus tour today. If that looks wrong, call dispatch.
          </p>
        </section>
      )}
      <details className="howto">
        <summary>📖 How to use — Guide</summary>
        <ol>
          {GUIDE_HOWTO.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
      </details>
    </>
  );
}
