"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  type AvailabilityStatus,
  fetchMyMonth,
  type MyMonth,
  saveMyDays,
} from "@/lib/field-availability-api";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { ApiError } from "@/types";

import { FieldFrame } from "./field-frame";
import "./availability.css";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const TEXT = { available: "Available", off: "OFF" } as const;
/** 同后端 services/guide_availability.py 的 LOCKED。 */
const LOCKED = "This week is locked. Call the office to change it.";
const HOWTO = [
  "Use ‹ and › to change the month. A red border is Available, a yellow border is OFF, a grey border is Not answered.",
  "Tap a day to pick it. Tap more days to pick several at once. Tap a picked day again to drop it.",
  "Tap Available or OFF. The border changes color and turns dashed: the days are not saved yet.",
  "Tap Save. To take back changes you have not saved, tap Undo changes.",
  "After you save, you can still switch a day between Available and OFF, but not back to Not answered.",
  "This week (Sunday to Saturday) and past days are locked. To change them, call the office.",
  "Tap Save before you leave the page. Some phones do not warn you about days you have not saved. If Save fails, a red line says why and your changes stay on the page. Try again, or call the office.",
];

type SavedDays = Record<
  string,
  { status: AvailabilityStatus | null; editable: boolean }
>;
type Drafts = Record<string, AvailabilityStatus>;
type Message = { text: string; tone?: "err" | "ok" };

/** 打开时先看能改的第一天（洛杉矶时间的下一个周日）所在的那个月，同后端 next_sunday()。 */
function firstMonth(now = new Date()): string {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
  }).format(now);
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7 - d.getUTCDay());
  return d.toISOString().slice(0, 7);
}

function shift(month: string, by: number): string {
  const d = new Date(`${month}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + by);
  return d.toISOString().slice(0, 7);
}

function isAuth(error: unknown, status: number): boolean {
  return error instanceof ApiError && error.status === status;
}

/** 后端原话优先；断网的话读和存各有一句（同旧页）。 */
function reason(error: unknown, offline: string): string {
  if (!(error instanceof ApiError)) return offline;
  if (error.status === 401)
    return "You are signed out. Open this page again to sign in.";
  const detail = (error.body as { detail?: unknown } | null)?.detail;
  return typeof detail === "string"
    ? detail
    : "Something went wrong. Try again, or call the office.";
}

/**
 * 导游填可工作日（旧 field/my_availability.html，G484）。月历，先选后存：点一天 → 选 Available / OFF → Save。
 * 哪天能改、现在是什么都由后端给，锁本周也是后端判。填过的日子不能改回 Not answered（存之前可以撤）。
 */
export function AvailabilityView() {
  const [month, setMonth] = useState("");
  const [me, setMe] = useState<Pick<
    MyMonth,
    "name" | "home" | "home_label"
  > | null>(null);
  const [saved, setSaved] = useState<SavedDays>({});
  // 还没存的；换月不丢。
  const [draft, setDraft] = useState<Drafts>({});
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Message>({ text: "" });
  // 登录了但不能填（账号没连导游档案等）：后端原话。
  const [refused, setRefused] = useState("");
  const turn = useRef(0);
  const opened = useRef(false);

  const load = useCallback(async (m: string) => {
    const mine = ++turn.current;
    try {
      const got = await fetchMyMonth(m);
      if (mine !== turn.current) return; // 已经翻到别的月了
      opened.current = true;
      setMe({ name: got.name, home: got.home, home_label: got.home_label });
      setSaved((old) => {
        const next = { ...old };
        for (const d of got.days)
          next[d.day] = { status: d.status, editable: d.editable };
        return next;
      });
    } catch (e) {
      if (mine !== turn.current) return;
      if (!opened.current && isAuth(e, 401)) {
        // 刚打开就没登录：去登录页，登录完回来。打开以后才掉登录的不跳，没存的改动还在页面上。
        window.location.href = buildLegacyLoginRedirectUrl(
          window.location.href,
        );
        return;
      }
      const text = reason(e, "No connection. Check your signal and try again.");
      if (!opened.current && isAuth(e, 403)) setRefused(text);
      else setMsg({ text, tone: "err" });
    }
  }, []);

  useEffect(() => {
    const m = firstMonth();
    setMonth(m);
    void load(m);
  }, [load]);

  const count = Object.keys(draft).length;
  useLeaveGuard(
    count > 0,
    "The days you changed are not saved yet. Leave without saving them?",
  );

  function go(by: number) {
    const m = shift(month, by);
    setMonth(m);
    setPicked(new Set());
    setMsg({ text: "" });
    void load(m);
  }

  function tap(day: string) {
    if (busy) return;
    if (!saved[day].editable) {
      setMsg({ text: LOCKED, tone: "err" });
      return;
    }
    const next = new Set(picked);
    if (!next.delete(day)) next.add(day);
    setPicked(next);
    setMsg({ text: "" });
  }

  function mark(status: AvailabilityStatus) {
    const next = { ...draft };
    for (const d of picked) {
      if (saved[d]?.status === status) delete next[d];
      else next[d] = status;
    }
    setDraft(next);
    setPicked(new Set());
    setMsg({
      text: Object.keys(next).length ? "Not saved yet. Tap Save." : "",
    });
  }

  async function save() {
    const changes = Object.keys(draft)
      .sort()
      .map((day) => ({ day, status: draft[day] }));
    if (!changes.length || busy) return;
    setBusy(true);
    setMsg({ text: "Saving…" });
    try {
      await saveMyDays(changes);
      setSaved((old) => {
        const next = { ...old };
        for (const c of changes)
          if (next[c.day]) next[c.day] = { ...next[c.day], status: c.status };
        return next;
      });
      setDraft({});
      setPicked(new Set());
      setMsg({ text: "Saved.", tone: "ok" });
      void load(month);
    } catch (e) {
      setMsg({
        text: reason(e, "Not saved. Check your signal and try again."),
        tone: "err",
      });
    } finally {
      setBusy(false);
    }
  }

  const days = Object.keys(saved)
    .filter((d) => d.slice(0, 7) === month)
    .sort();
  const monthName = month ? MONTHS[Number(month.slice(5)) - 1] : "";
  const lead = days.length ? new Date(`${month}-01T00:00:00Z`).getUTCDay() : 0;

  return (
    <FieldFrame roleLabel="Guide">
      <section className="av-hd">
        <h1>My availability</h1>
        {refused ? null : <p data-av-name>{me?.name ?? " "}</p>}
        <p>
          {/* 后端还没带 home 时去 /guide：司机账号打开它，后端会送回司机页。 */}
          <a className="av-back" href={me?.home ?? "/guide"}>
            {me?.home_label ?? "Back to my day"}
          </a>
        </p>
      </section>
      {refused ? (
        <p className="av-msg av-err" role="alert">
          {refused}
        </p>
      ) : (
        <>
          <div className="av-nav">
            <button
              type="button"
              aria-label="Previous month"
              disabled={busy || !month}
              onClick={() => go(-1)}
            >
              ‹
            </button>
            <strong aria-live="polite">
              {month ? `${monthName} ${month.slice(0, 4)}` : ""}
            </strong>
            <button
              type="button"
              aria-label="Next month"
              disabled={busy || !month}
              onClick={() => go(1)}
            >
              ›
            </button>
          </div>
          <div className="av-legend">
            <span className="av-k av-on">Available</span>
            <span className="av-k av-off">OFF</span>
            <span className="av-k av-none">Not answered</span>
          </div>
          <div className="av-dow" aria-hidden="true">
            {DOW.map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>
          <div className="av-grid">
            {Array.from({ length: lead }, (_, i) => (
              <span key={`lead-${i}`} />
            ))}
            {days.map((d) => {
              const s = saved[d];
              const now = draft[d] ?? s.status;
              const cls = [
                "av-day",
                now === "available"
                  ? "av-on"
                  : now === "off"
                    ? "av-off"
                    : "av-none",
                draft[d] && "av-draft",
                picked.has(d) && "av-picked",
                !s.editable && "av-locked",
              ];
              return (
                <button
                  key={d}
                  type="button"
                  data-day={d}
                  className={cls.filter(Boolean).join(" ")}
                  aria-pressed={picked.has(d)}
                  aria-label={`${monthName} ${Number(d.slice(8))}, ${now ? TEXT[now] : "Not answered"}${draft[d] ? ", not saved" : ""}${s.editable ? "" : ", locked"}`}
                  onClick={() => tap(d)}
                >
                  {Number(d.slice(8))}
                </button>
              );
            })}
          </div>
          <p className="av-msg">
            Tap one or more days, then pick Available or OFF.
          </p>
          <div className="av-bar">
            <div className="av-row">
              <button
                type="button"
                className="av-b av-on"
                disabled={busy || !picked.size}
                onClick={() => mark("available")}
              >
                Available
              </button>
              <button
                type="button"
                className="av-b av-off"
                disabled={busy || !picked.size}
                onClick={() => mark("off")}
              >
                OFF
              </button>
            </div>
            <div className="av-row">
              <button
                type="button"
                className="av-b av-undo"
                disabled={busy || !count}
                onClick={() => {
                  setDraft({});
                  setPicked(new Set());
                  setMsg({ text: "" });
                }}
              >
                Undo changes
              </button>
              <button
                type="button"
                className="av-b av-save"
                disabled={busy || !count}
                onClick={() => void save()}
              >
                {count
                  ? `Save ${count} ${count === 1 ? "day" : "days"}`
                  : "Save"}
              </button>
            </div>
            <p
              className={`av-msg${msg.tone ? ` av-${msg.tone}` : ""}`}
              role="status"
              data-av-status
            >
              {msg.text}
            </p>
          </div>
          <details className="av-howto">
            <summary>📖 How to use — My availability</summary>
            <ol>
              {HOWTO.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ol>
          </details>
        </>
      )}
    </FieldFrame>
  );
}
