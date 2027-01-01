"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { isStatus } from "@/lib/api-errors";
import {
  fetchGuidePreviewDay,
  fetchGuidePreviewList,
  fieldError,
  type GuidePreviewDay,
  type GuidePreviewList,
} from "@/lib/field-api";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";

import { FieldFrame } from "./field-frame";
import { GuideRuns } from "./guide-view";
import { CONFIRM_LUNCH_ON } from "./lunch-switch";

const PATH = "/field/preview/guide";

type State =
  | { kind: "loading" }
  | { kind: "list"; list: GuidePreviewList }
  | { kind: "day"; day: GuidePreviewDay }
  | { kind: "error"; message: string };

/**
 * 办公室看的只读预览（旧 guide_preview_pick.html + guide_home.html 的 preview 分支）：
 * 不带 hr_id = 选一天、选一位导游；带 hr_id = 那位导游手机上的页面，所有键灰掉、点不了，也不会存任何东西。
 */
export function GuidePreview({
  date,
  hrId,
}: {
  date: string | null;
  hrId: string | null;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState({ kind: "loading" });
    const read = hrId
      ? fetchGuidePreviewDay(hrId, date, controller.signal).then(
          (day): State => ({ kind: "day", day }),
        )
      : fetchGuidePreviewList(date, controller.signal).then((list): State => ({
          kind: "list",
          list,
        }));
    read.then(
      (next) => {
        if (!controller.signal.aborted) setState(next);
      },
      (e: unknown) => {
        if (controller.signal.aborted) return;
        if (isStatus(e, 401)) {
          window.location.href = buildLegacyLoginRedirectUrl(
            window.location.href,
          );
          return;
        }
        setState({
          kind: "error",
          message: fieldError(e, "Could not load the guide page."),
        });
      },
    );
    return () => controller.abort();
  }, [date, hrId, attempt]);

  const roleLabel = hrId ? "Guide" : "Guide preview";
  if (state.kind === "loading") {
    return (
      <FieldFrame roleLabel={roleLabel} preview>
        <p className="empty-l" role="status">
          Loading…
        </p>
      </FieldFrame>
    );
  }
  if (state.kind === "error") {
    return (
      <FieldFrame roleLabel={roleLabel} preview>
        <p className="gl-err" role="alert">
          {state.message}
        </p>
        <button
          type="button"
          className="retry"
          onClick={() => setAttempt((n) => n + 1)}
        >
          Try again
        </button>
      </FieldFrame>
    );
  }
  if (state.kind === "list") {
    return (
      <FieldFrame roleLabel={roleLabel} preview>
        <Pick list={state.list} />
      </FieldFrame>
    );
  }
  const { day } = state;
  return (
    <FieldFrame roleLabel={day.role_label} preview live={day.live_preview}>
      <section className="hello">
        <h1>Hello, {day.name}</h1>
        <p className="date">{day.today_label}</p>
        <p className="lock-note" role="status">
          Preview as {day.name} — read-only.{" "}
          <Link href={`${PATH}?date=${encodeURIComponent(day.view_date)}`}>
            Pick another guide
          </Link>
        </p>
      </section>
      <GuideRuns day={day} preview readAt={0} onChanged={() => {}} />
    </FieldFrame>
  );
}

function Pick({ list }: { list: GuidePreviewList }) {
  return (
    <>
      <h1 className="pv-h">Guide page preview</h1>
      <p className="pv-d">
        {list.today_label} — read-only. You see what the guide sees, with every
        button greyed out.
      </p>
      <form className="pv-date" method="get" action={PATH}>
        <input
          key={list.view_date}
          type="date"
          name="date"
          defaultValue={list.view_date}
          aria-label="Day"
        />
        <button type="submit">Show</button>
      </form>
      {list.guides.length ? (
        <ul className="pv-list">
          {list.guides.map((g) => (
            <li key={g.hr_id}>
              <Link
                href={`${PATH}?hr_id=${g.hr_id}&date=${encodeURIComponent(list.view_date)}`}
              >
                <span>{g.name}</span>
                <span className="r">
                  {g.runs} bus{g.runs === 1 ? "" : "es"}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="pv-empty">No guide has a bus tour on this day.</p>
      )}
      <details className="pv-howto">
        <summary>📖 How to use — Guide page preview</summary>
        <ol>
          <li>Pick a day and press Show.</li>
          <li>
            Tap a guide to open the page that guide sees on their phone for that
            day.
          </li>
          <li>
            {CONFIRM_LUNCH_ON
              ? "It is read-only: Boarded, No show, ✎ Change, Confirm lunch and Call do nothing."
              : "It is read-only: Boarded, No show, ✎ Change and Call do nothing."}{" "}
            Use Pick another guide at the top to go back.
          </li>
          <li>
            For today, Boarded, No show and Call show the same colors as on the
            guide&apos;s phone: green for Boarded, red for No show. Refresh the
            page to see the latest. Other days are greyed out.
          </li>
          <li>
            A guide who is not listed has no bus tour on that day in Dispatch,
            or was typed in by name without an HR profile.
          </li>
        </ol>
      </details>
    </>
  );
}
