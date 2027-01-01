"use client";

import { type ReactNode, useState } from "react";

import {
  confirmLunch,
  type CrewPerson,
  fieldError,
  type FieldLunchCheck,
  type FieldManifest,
  isLunchRefused,
  type LunchCount,
  type MealKey,
} from "@/lib/field-api";
import { cn } from "@/lib/utils";

export const MEALS: Record<MealKey, string> = {
  turkey: "Turkey",
  veggie: "Veggie",
  beef: "Beef",
};
const ROLES: Partial<Record<CrewPerson["role"], string>> = {
  guide: "Guide",
  driver: "Driver",
  driver_guide: "Driver Guide",
};
/** 手机上司机排在导游前面。 */
const ORDER: CrewPerson["role"][] = [
  "driver",
  "guide",
  "driver_guide",
  "other",
];

const personKey = (p: CrewPerson) => `${p.role}|${p.name}`;
const mealName = (meal: MealKey | null) => (meal ? MEALS[meal] : "Not picked");
const inOrder = (staff: CrewPerson[]) =>
  [...staff].sort((a, b) => ORDER.indexOf(a.role) - ORDER.indexOf(b.role));

/** 那一块在两个键下面，小屏幕上可能露不全：打开时滚到看得见。 */
const showAsk = (e: HTMLElement | null) =>
  e?.scrollIntoView({ block: "nearest" });

/** 平常只写 Driver / Guide；同一种有两个人、或者是别的员工，才带名字。 */
function roleText(p: CrewPerson, staff: CrewPerson[]): string {
  const role = ROLES[p.role];
  if (!role) return `${p.role_label} ${p.name}`;
  return staff.filter((x) => x.role === p.role).length > 1
    ? `${role} ${p.name}`
    : role;
}

/** 摘要卡的午餐格子：锁住以后写锁住的数（办公室改过就是改后的），不跟着名单变。 */
export function lockedLunch(
  manifest: FieldManifest,
  check: FieldLunchCheck | null,
): FieldManifest {
  const final = check?.locked ? check.crew_confirm.final?.guests : null;
  if (!final || !manifest.lunch_bar.length) return manifest;
  const keys: Record<string, MealKey> = {
    Turkey: "turkey",
    Veggie: "veggie",
    Beef: "beef",
    "Roast Beef": "beef",
  };
  return {
    ...manifest,
    lunch_total: manifest.lunch_total === null ? null : final.total,
    lunch_bar: manifest.lunch_bar.map((x) =>
      keys[x.label] ? { ...x, n: final[keys[x.label]] } : x,
    ),
  };
}

/**
 * 司机导游的餐 + All guests boarded 和 Confirm lunch 那一排 + 确认以后的说明。导游页和司兼导共用。
 * 选餐先留在页面上，跟客人份数一起按 Confirm 才存；锁没锁、是不是 Late 只看后端给的（不看手机时间）。
 * 没有午餐单的车只有 All guests boarded（children）。
 */
export function LunchBlock({
  base,
  runId,
  check: listed,
  preview = false,
  readAt,
  notMarked,
  onSaved,
  children,
}: {
  base: string;
  runId: number;
  check: FieldLunchCheck | null;
  /** 办公室看的只读预览：点不了。 */
  preview?: boolean;
  /** 名单什么时候开始读的（performance.now）：之后才确认的，以确认时回来的为准。 */
  readAt: number;
  /** 带餐、还没标 Boarded / No show 的人数，照页面上现在的标记。 */
  notMarked: number;
  onSaved: () => void;
  /** All guests boarded。 */
  children?: ReactNode;
}) {
  const [picks, setPicks] = useState<Record<string, MealKey>>({});
  const [row, setRow] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<{
    check: FieldLunchCheck;
    at: number;
  } | null>(null);

  const check = listed && fresh && fresh.at > readAt ? fresh.check : listed;
  if (!check) {
    return children ? <div className="all-on">{children}</div> : null;
  }

  const { locked } = check;
  const closed = preview || !check.can_confirm;
  const staff: CrewPerson[] = check.staff.map((p) => ({
    ...p,
    meal: locked ? p.meal : (picks[personKey(p)] ?? p.meal),
  }));
  const picked = staff.some((p, i) => p.meal !== check.staff[i].meal);
  const confirmed = check.state === "confirmed" || check.state === "changed";
  const changed = check.state === "changed" || (confirmed && picked);
  const open = asking && !locked && !closed;
  const label = locked
    ? "Locked"
    : changed
      ? "Confirm again"
      : confirmed
        ? "Confirmed"
        : "Confirm lunch";

  async function confirm() {
    if (!check) return;
    setBusy(true);
    setError(null);
    try {
      // staff 一定要带（没有人就是 []）：不带等于旧页的流程，不会锁。
      const r = await confirmLunch(
        base,
        runId,
        staff.map(({ name, role, meal }) => ({ name, role, meal })),
      );
      if (r.lunch_check) {
        setFresh({ check: r.lunch_check, at: performance.now() });
        setPicks({});
      }
      setAsking(false);
      onSaved();
    } catch (e) {
      setError(fieldError(e, "Could not save. Try again."));
      // 锁了 / 办公室填了 / 换人了：页面上的已经是旧的。
      if (isLunchRefused(e)) {
        setAsking(false);
        onSaved();
      }
    } finally {
      setBusy(false);
    }
  }

  const guestLine = (n: LunchCount) =>
    (["turkey", "veggie", "beef"] as const)
      .filter((k) => n[k] || check.meal_options.some((m) => m.key === k))
      .map((k) => `${MEALS[k]} ${n[k]}`)
      .concat(`Total ${n.total}`)
      .join(" · ");
  const lines = (guests: LunchCount, people: CrewPerson[] | null) => (
    <>
      <p>
        <b>Guests</b> · {guestLine(guests)}
      </p>
      {people?.length ? (
        <p>
          <b>Staff</b>
          {inOrder(people).map(
            (p) => ` · ${roleText(p, people)} ${mealName(p.meal)}`,
          )}
        </p>
      ) : null}
    </>
  );

  return (
    <>
      {staff.length ? (
        <section className="crew" aria-label="Lunch for staff">
          <h3>Lunch for staff</h3>
          {inOrder(staff).map((p) => {
            const key = personKey(p);
            const fixed = closed || locked;
            return (
              <div key={key} className="crew-p">
                <button
                  type="button"
                  className="crew-r"
                  disabled={fixed || busy}
                  aria-expanded={!fixed && row === key}
                  onClick={() => setRow(row === key ? null : key)}
                >
                  <b>{roleText(p, staff)}</b>
                  <span className={cn(!p.meal && "crew-none")}>
                    {p.meal || fixed ? mealName(p.meal) : "Choose"}
                    {fixed ? "" : " ▾"}
                  </span>
                </button>
                {!fixed && row === key ? (
                  <div className="crew-seg">
                    {check.meal_options.map((m) => (
                      <button
                        key={m.key}
                        type="button"
                        aria-pressed={p.meal === m.key}
                        disabled={busy}
                        onClick={() => {
                          setPicks((prev) => ({ ...prev, [key]: m.key }));
                          setRow(null);
                          setError(null);
                        }}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
          {check.state === "open" && picked ? (
            <p className="crew-warn">
              Please make sure all lunch counts are correct before clicking the
              Confirm Lunch button.
            </p>
          ) : null}
        </section>
      ) : null}
      <div className="all-on">
        {children}
        <button
          type="button"
          className="bt-confirm"
          disabled={closed || locked || busy || (confirmed && !changed)}
          aria-expanded={open}
          onClick={() => {
            setError(null);
            setRow(null);
            setAsking(true);
          }}
        >
          {label}
        </button>
        {error ? (
          <div className="rest-err lc-err" role="alert">
            {error}
          </div>
        ) : null}
      </div>
      {open ? (
        <section className="crew" data-lunch="ask" ref={showAsk}>
          <h3>Confirm lunch</h3>
          {lines(check.guests_now, staff)}
          {notMarked ? (
            <p className="crew-warn">
              {notMarked === 1
                ? "1 guest is not marked Boarded or No show yet. This guest is counted."
                : `${notMarked} guests are not marked Boarded or No show yet. They are counted.`}
            </p>
          ) : null}
          <p>
            {check.after_cutoff
              ? `It is after ${check.cutoff_label}. You can confirm once, then the numbers are locked.`
              : `You can still change and confirm again before ${check.cutoff_label}.`}
          </p>
          <div className="crew-keys">
            <button
              type="button"
              className="crew-go"
              disabled={busy}
              onClick={() => void confirm()}
            >
              {busy ? "Saving…" : "Confirm"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setAsking(false)}
            >
              Go back
            </button>
          </div>
        </section>
      ) : (
        <LunchState check={check} changed={changed} lines={lines} />
      )}
    </>
  );
}

/** 两个键下面：谁几点确认的、锁没锁、办公室改没改。 */
function LunchState({
  check,
  changed,
  lines,
}: {
  check: FieldLunchCheck;
  changed: boolean;
  lines: (guests: LunchCount, people: CrewPerson[] | null) => ReactNode;
}) {
  const { guide, office, final } = check.crew_confirm;
  if (check.state === "open") {
    return (
      <>
        {/* 在旧页上确认过的：照旧写那一句。 */}
        {check.confirmed_label ? (
          <p className="lc-meta sent">{check.confirmed_label}</p>
        ) : null}
        {check.after_cutoff && check.can_confirm ? (
          <p className="crew-warn">
            It is after {check.cutoff_label} and lunch is not confirmed. Confirm
            now.
          </p>
        ) : null}
      </>
    );
  }
  const shown = check.locked ? final : guide;
  const after = check.no_shows_after_lock;
  return (
    <section className="crew" data-lunch={check.state}>
      <h3>
        Lunch ·{" "}
        {check.locked ? (
          <span className="crew-lock">Locked</span>
        ) : (
          <span className="crew-ok">Confirmed</span>
        )}
      </h3>
      {guide ? (
        <p>
          Confirmed by {guide.by} at {guide.at_label}
          {guide.late ? " · Late" : ""}
        </p>
      ) : null}
      {office ? (
        <p>
          {guide
            ? `Changed by the office at ${office.at_label}`
            : `Entered by the office at ${office.at_label}. You do not need to confirm.`}
        </p>
      ) : null}
      {shown ? lines(shown.guests, shown.staff) : null}
      {check.locked ? (
        <>
          {after ? (
            <p className="crew-warn">
              {after} no show{after === 1 ? "" : "s"} after the lunch count was
              locked. The locked count did not change.
            </p>
          ) : null}
          <p>
            {office
              ? ""
              : guide?.late
                ? "Locked. "
                : `Locked at ${check.cutoff_label}. `}
            To change it, send a Google message to the office.
          </p>
        </>
      ) : changed ? (
        <p className="crew-warn">
          The office does not have this change yet. Tap Confirm again before{" "}
          {check.cutoff_label}.
        </p>
      ) : (
        <p>You can change it until {check.cutoff_label}.</p>
      )}
    </section>
  );
}
