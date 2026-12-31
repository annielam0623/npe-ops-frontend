"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { isStatus } from "@/lib/api-errors";
import { fieldError } from "@/lib/field-api";
import {
  type DriverPreviewDay,
  type DriverPreviewList,
  fetchDriverPreviewDay,
  fetchDriverPreviewList,
} from "@/lib/field-driver-api";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";

import { DriverBody } from "./driver-body";
import { FieldFrame } from "./field-frame";

const PATH = "/field/preview/driver";

type State =
  | { kind: "loading" }
  | { kind: "list"; list: DriverPreviewList }
  | { kind: "day"; day: DriverPreviewDay }
  | { kind: "error"; message: string };

/**
 * 办公室看的只读预览（旧 driver_preview_pick.html + driver_home.html 的 preview 分支），做法同 guide-preview.tsx：
 * 不带 hr_id = 选一天、选一位司机；带 hr_id = 那位司机手机上的页面，键全灰；Messages 能看，不能发、不算已读。
 */
export function DriverPreview({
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
      ? fetchDriverPreviewDay(hrId, date, controller.signal).then(
          (day): State => ({ kind: "day", day }),
        )
      : fetchDriverPreviewList(date, controller.signal).then((list): State => ({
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
          message: fieldError(e, "Could not load the driver page."),
        });
      },
    );
    return () => controller.abort();
  }, [date, hrId, attempt]);

  const roleLabel = hrId ? "Driver" : "Driver preview";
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
  if (state.kind === "list" || !hrId) {
    return (
      <FieldFrame roleLabel={roleLabel} preview>
        {state.kind === "list" ? <Pick list={state.list} /> : null}
      </FieldFrame>
    );
  }
  const { day } = state;
  return (
    <FieldFrame roleLabel={day.role_label} preview live={day.live_preview}>
      <div className="drv">
        <p className="date-note" role="status">
          Preview as {day.name} — read-only.{" "}
          <Link href={`${PATH}?date=${encodeURIComponent(day.view_date)}`}>
            Pick another driver
          </Link>
        </p>
        <section className="hello">
          <h1>{`Good morning, ${day.name}`}</h1>
          <p className="date">{day.today_label}</p>
        </section>
        <DriverBody
          day={day}
          preview={{ hrId, messages: day.messages }}
          readAt={0}
          onChanged={() => {}}
        />
      </div>
    </FieldFrame>
  );
}

function Pick({ list }: { list: DriverPreviewList }) {
  return (
    <>
      <h1 className="pv-h">Driver page preview</h1>
      <p className="pv-d">
        {list.today_label} — read-only. You see exactly what the driver sees,
        without the marking buttons.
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
      {list.drivers.length ? (
        <ul className="pv-list">
          {list.drivers.map((d) => (
            <li key={d.hr_id}>
              <Link
                href={`${PATH}?hr_id=${d.hr_id}&date=${encodeURIComponent(list.view_date)}`}
              >
                <span>{d.name}</span>
                <span className="r">
                  {d.runs} run{d.runs === 1 ? "" : "s"}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="pv-empty">No driver has a run on this day.</p>
      )}
      <details className="pv-howto">
        <summary>📖 How to use — Driver page preview</summary>
        <ol>
          <li>Pick a day and press Show.</li>
          <li>
            Tap a driver to open the page that driver sees on their phone for
            that day.
          </li>
          <li>
            It is read-only: Call, Text, Boarded, No show and Picked up do
            nothing. Use Pick another driver at the top to go back.
          </li>
          <li>
            For today, the buttons show the same colors as on the driver&apos;s
            phone: green for Boarded or Picked up, red for No show. Refresh the
            page to see the latest. Other days are greyed out.
          </li>
          <li>
            A driver who is not listed has no run on that day in Dispatch, or
            was typed in by name without an HR profile.
          </li>
        </ol>
      </details>
    </>
  );
}
