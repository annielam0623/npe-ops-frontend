"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import type { ActionResult } from "@/components/ui/action-result";
import {
  DARK_PRIMARY_BUTTON_CLASS,
  DARK_SECONDARY_BUTTON_CLASS,
} from "@/components/ui/buttons";
import { SelectMenu } from "@/components/ui/select-menu";
import type { FutureShiftsError, ScheduleSection } from "@/lib/schedule-sections-api";
import { cn } from "@/lib/utils";
import type {
  ScheduleEmployee,
  ScheduleEmployeeInput,
  ScheduleEmployeeUpdate,
} from "@/types";

import { INPUT, personDotColor } from "./config";

/**
 * G411 ④：换组被后端 409 has_future_shifts 拦下 ⇒ 调用方把 futureShiftsErrorOf(error) 的结果原样交回来，弹窗里出红框。
 */
export type EmployeeUpdateResult =
  | ActionResult
  | { status: "future_shifts"; info: FutureShiftsError };

interface EmployeesDialogProps {
  employees: ScheduleEmployee[];
  onAdd: (input: ScheduleEmployeeInput) => Promise<ActionResult>;
  onUpdate: (
    id: number,
    input: ScheduleEmployeeUpdate,
  ) => Promise<EmployeeUpdateResult>;
  onClose: () => void;
  /**
   * G411（样稿 C7geTZhFNN3WRnE7rW4xaX ④，Annie 2026-12-04「G411 确认，动手」）：当前这一组 + 全部组。
   * 传了 ⇒ 标题「Employees · 组名」，名单由调用方只给这一组的人，Edit 里多一个 Section 下拉（换组 = PUT 带 section）。
   * 不传 = 今天的样子。
   */
  section?: { key: string; label: string };
  sections?: ScheduleSection[];
}

/**
 * 排班名单：补邮箱 / 改名字 / 停用 / 加人（Annie 2026-10-18 看预览说「动手」）。
 * 邮箱要和登录 ops 的邮箱一样，后端按邮箱自动对上账号（发布时才有站内提醒）；没有邮箱的人发布时收不到邮件。
 * 不走共用 Modal（理由同 add-employee-dialog.tsx：这页永久深色）。
 */
export function EmployeesDialog({
  employees,
  onAdd,
  onUpdate,
  onClose,
  section,
  sections,
}: EmployeesDialogProps) {
  const titleId = useId();
  const pressedOnBackdropRef = useRef(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** G411 ④：换组被拦（有本周及以后的班）——红框跟在那一行下面，写清楚哪几周哪几天、该怎么做。 */
  const [blocked, setBlocked] = useState<{ id: number; info: FutureShiftsError } | null>(null);
  /** G435：点了 Deactivate、等确认的那个人（停用会删掉未发布周里今天起的班，不再是一点就存）。 */
  const [confirming, setConfirming] = useState<ScheduleEmployee | null>(null);
  const [deactivating, setDeactivating] = useState(false);
  const confirmingRef = useRef(false);
  confirmingRef.current = confirming != null;
  const movable = !!section && (sections?.length ?? 0) > 1;

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      // 确认框开着：Esc 只关确认框。
      if (confirmingRef.current) setConfirming(null);
      else onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  async function confirmDeactivate() {
    if (!confirming || deactivating) return;
    setDeactivating(true);
    const id = confirming.id;
    await run(() => onUpdate(id, { is_active: false }));
    setDeactivating(false);
    setConfirming(null);
  }

  async function run(
    action: () => Promise<EmployeeUpdateResult>,
    id?: number,
  ): Promise<boolean> {
    setError(null);
    setBlocked(null);
    const result = await action();
    if (result.status === "future_shifts") {
      if (id != null) setBlocked({ id, info: result.info });
      else setError(result.info.detail);
      return false;
    }
    if (result.status === "error") {
      setError(result.message);
      return false;
    }
    return true;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      onMouseDown={(event) => {
        pressedOnBackdropRef.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (
          pressedOnBackdropRef.current &&
          event.target === event.currentTarget
        ) {
          onClose();
        }
        pressedOnBackdropRef.current = false;
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex max-h-[90vh] w-full max-w-[720px] flex-col gap-2 overflow-y-auto rounded-xl border border-white/10 bg-[#0d1b2e] p-5 text-white/90 shadow-[0_8px_40px_rgba(0,0,0,.45)]"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-[16px] font-semibold text-white">
            Employees
            {section ? <span data-employees-section> · {section.label}</span> : null}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className={DARK_SECONDARY_BUTTON_CLASS}
          >
            Close
          </button>
        </div>
        <p className="text-[12px] text-white/80">
          Use the same email they sign in to ops with, so they also get the
          in-app notice when a week is published. People without an email
          don&apos;t get the publish email.{" "}
          <span data-employees-deactivate-note>
            Deactivating someone removes their shifts from today on in weeks
            that are not published yet. Shifts in published weeks stay, marked
            &ldquo;Deactivated &mdash; reassign this shift&rdquo;, until you give
            them to someone else. Past shifts stay. &ldquo;No account
            linked&rdquo; means no Team account has this email yet: add the
            same email to their Team account and it links by itself.
          </span>{" "}
          Untick &ldquo;Counts toward
          coverage&rdquo; for someone whose shifts shouldn&apos;t fill a gap
          &mdash; their shifts still show and they still get notices.
          {movable ? (
            <span data-employees-move-note>
              {" "}
              Each person is in one section. To move someone, click Edit and
              change Section.
            </span>
          ) : null}
        </p>

        {error ? (
          <p role="alert" className="text-[12.5px] text-red-300">
            {error}
          </p>
        ) : null}

        <div className="flex flex-col">
          {employees.map((e) =>
            editingId === e.id ? (
              <div key={e.id} className="contents">
                <EditRow
                  employee={e}
                  section={movable ? section : undefined}
                  sections={movable ? sections : undefined}
                  onSave={async (input) => {
                    const ok = await run(() => onUpdate(e.id, input), e.id);
                    if (ok) setEditingId(null);
                  }}
                  onCancel={() => {
                    setError(null);
                    setBlocked(null);
                    setEditingId(null);
                  }}
                />
                {blocked?.id === e.id ? (
                  <FutureShiftsBox info={blocked.info} />
                ) : null}
              </div>
            ) : (
              <div
                key={e.id}
                data-employee-row={e.id}
                className="grid grid-cols-[150px_1fr_auto] items-center gap-2.5 border-t border-white/10 py-1.5 max-sm:grid-cols-1"
              >
                <span
                  className={cn(
                    "flex items-center gap-1.5 text-[13.5px] font-bold",
                    e.is_active ? "text-white" : "text-white/50",
                  )}
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: personDotColor(e.id) }}
                  />
                  {e.name}
                  {e.is_test ? <TestTag /> : null}
                  {!e.is_test && e.counts_for_coverage === false ? (
                    <NotCountedTag />
                  ) : null}
                  {/* G435：没绑上 ops 账号（后端 account_linked = false）；测试的人不标，没带这个字段不标。 */}
                  {!e.is_test && e.account_linked === false ? (
                    <NoAccountTag />
                  ) : null}
                  {e.is_active ? null : (
                    <span className="text-[11px] font-normal">
                      (deactivated)
                    </span>
                  )}
                </span>
                {e.email ? (
                  <span className="flex min-w-0 flex-col">
                    <span className="text-[13px] text-slate-200">{e.email}</span>
                    {!e.is_test && e.account_linked === false ? (
                      <span
                        data-no-account-hint={e.id}
                        className="text-[11.5px] text-white/55"
                      >
                        {linkHint(e, employees)}
                      </span>
                    ) : null}
                  </span>
                ) : (
                  <span data-no-email className="text-[13px] text-[#fde68a]">
                    No email — gets no publish email
                  </span>
                )}
                <span className="flex flex-wrap items-center gap-1.5">
                  {/* 算不算值班人头（Annie 11-02「Anita不算的」）：点一下就存（同 Test person）；取消了她的班照常显示、照常通知，只是不算覆盖。 */}
                  <label className="mr-1 flex cursor-pointer items-center gap-1.5 text-[12px] text-white/75">
                    <input
                      type="checkbox"
                      data-counts-coverage={e.id}
                      checked={e.counts_for_coverage !== false}
                      onChange={(ev) =>
                        void run(() =>
                          onUpdate(e.id, {
                            counts_for_coverage: ev.target.checked,
                          }),
                        )
                      }
                    />
                    Counts toward coverage
                  </label>
                  {/* 测试用的人（Annie 2026-10-30 选 A）：点一下就存（同 Deactivate），不出现在 Dashboard、不算空档。 */}
                  <label className="mr-1 flex cursor-pointer items-center gap-1.5 text-[12px] text-white/75">
                    <input
                      type="checkbox"
                      data-test-person={e.id}
                      checked={!!e.is_test}
                      onChange={(ev) =>
                        void run(() =>
                          onUpdate(e.id, { is_test: ev.target.checked }),
                        )
                      }
                    />
                    Test person — hidden from Dashboard
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setEditingId(e.id);
                    }}
                    className={DARK_SECONDARY_BUTTON_CLASS}
                  >
                    Edit
                  </button>
                  {/* G435：Deactivate 先出确认框（会删掉未发布周里今天起的班）；Reactivate 照旧一点就存。 */}
                  <button
                    type="button"
                    data-employee-active-toggle={e.id}
                    onClick={() => {
                      if (e.is_active) {
                        setError(null);
                        setConfirming(e);
                      } else
                        void run(() => onUpdate(e.id, { is_active: true }));
                    }}
                    className={DARK_SECONDARY_BUTTON_CLASS}
                  >
                    {e.is_active ? "Deactivate" : "Reactivate"}
                  </button>
                </span>
              </div>
            ),
          )}
          <AddRow onAdd={async (input) => run(() => onAdd(input))} />
        </div>
      </div>
      {confirming ? (
        <DeactivateConfirm
          name={confirming.name}
          busy={deactivating}
          onCancel={() => setConfirming(null)}
          onConfirm={() => void confirmDeactivate()}
        />
      ) : null}
    </div>
  );
}

/**
 * G435：没绑账号那一行邮箱下面的灰字。同一个框里另一行在用、已绑账号、邮箱一样（不分大小写）⇒ 这个邮箱的账号已经绑在那一行
 * （后端 bind_roster_to_account 不绑第二行，schedule.py:828-841）；别的组看不到，照常写「Add this email…」。
 */
function linkHint(e: ScheduleEmployee, all: readonly ScheduleEmployee[]): string {
  const mail = e.email.trim().toLowerCase();
  const other = all.find(
    (o) =>
      o.id !== e.id &&
      o.is_active &&
      o.account_linked === true &&
      (o.email ?? "").trim().toLowerCase() === mail,
  );
  return other
    ? `This email’s account is already linked to ${other.name}’s row`
    : "Add this email to their Team account to link it";
}

/** G435：名单 Deactivate 的确认框（preview VadCGNZF8VWYFMfSDoD6Cj 第 4 节原文）。 */
function DeactivateConfirm({
  name,
  busy,
  onCancel,
  onConfirm,
}: {
  name: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const titleId = useId();
  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/55 p-4"
      onClick={(ev) => {
        ev.stopPropagation();
        if (ev.target === ev.currentTarget && !busy) onCancel();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-deactivate-confirm
        className="flex w-full max-w-[460px] flex-col gap-2.5 rounded-xl border border-white/10 bg-[#0d1b2e] p-5 text-[13px] text-white/85 shadow-[0_8px_40px_rgba(0,0,0,.45)]"
      >
        <h3 id={titleId} className="text-[16px] font-semibold text-white">
          Deactivate {name}?
        </h3>
        <p>
          Their shifts from today on in weeks that are not published yet will
          be removed.
        </p>
        <p>
          Shifts in published weeks stay on the schedule, marked
          &ldquo;Deactivated &mdash; reassign this shift&rdquo;. Give each one
          to someone else.
        </p>
        <p>Past shifts stay. Reactivating does not bring removed shifts back.</p>
        <div className="mt-1 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className={DARK_SECONDARY_BUTTON_CLASS}
          >
            Cancel
          </button>
          <button
            type="button"
            data-deactivate-confirm-ok
            onClick={onConfirm}
            disabled={busy}
            className="cursor-pointer rounded-[9px] border border-red-600 bg-red-600 px-3.5 py-1.5 text-[13px] font-bold text-white hover:bg-red-700 disabled:cursor-default disabled:opacity-60"
          >
            {busy ? "Deactivating…" : "Deactivate"}
          </button>
        </div>
      </div>
    </div>
  );
}

function EditRow({
  employee,
  section,
  sections,
  onSave,
  onCancel,
}: {
  employee: ScheduleEmployee;
  /** G411 ④：传了 ⇒ 多一个 Section 下拉（默认当前组；改了才带 section）。 */
  section?: { key: string; label: string };
  sections?: ScheduleSection[];
  onSave: (input: ScheduleEmployeeUpdate) => Promise<void>;
  onCancel: () => void;
}) {
  const nameId = useId();
  const emailId = useId();
  const [name, setName] = useState(employee.name);
  const [email, setEmail] = useState(employee.email ?? "");
  const [moveTo, setMoveTo] = useState(section?.key ?? "");
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    await onSave({
      name: name.trim(),
      email: email.trim(),
      ...(section && moveTo && moveTo !== section.key ? { section: moveTo } : {}),
    });
    setSaving(false);
  }

  return (
    <form
      noValidate
      onSubmit={submit}
      data-employee-edit={employee.id}
      className={cn(
        "grid items-center gap-2.5 border-t border-white/10 py-1.5 max-sm:grid-cols-1",
        section ? "grid-cols-[150px_1fr_170px_auto]" : "grid-cols-[150px_1fr_auto]",
      )}
    >
      <input
        id={nameId}
        aria-label="Name"
        autoComplete="off"
        value={name}
        onChange={(event) => setName(event.target.value)}
        className={cn(INPUT, "w-full")}
      />
      <input
        id={emailId}
        aria-label="Email"
        type="email"
        autoComplete="off"
        placeholder="Email (optional)"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        className={cn(INPUT, "w-full")}
      />
      {section && sections ? (
        <SelectMenu
          aria-label="Section"
          data-employee-section={employee.id}
          tone="dark"
          value={moveTo}
          onChange={setMoveTo}
          options={sections.map((x) => ({ value: x.key, label: x.label }))}
          className={cn(INPUT, "w-full")}
        />
      ) : null}
      <span className="flex gap-1.5">
        <button
          type="submit"
          disabled={saving}
          className={DARK_PRIMARY_BUTTON_CLASS}
        >
          {saving ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className={DARK_SECONDARY_BUTTON_CLASS}
        >
          Cancel
        </button>
      </span>
    </form>
  );
}

const MON3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WD3 = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** "2026-12-06" ⇒ "Dec 6"；带星期 ⇒ "Sun Dec 6"。 */
function dayText(ymd: string, withWeekday = false): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const md = `${MON3[m - 1]} ${d}`;
  return withWeekday ? `${WD3[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${md}` : md;
}

/**
 * G411 ④ 换组被拦的红框（样稿原句）：谁、从哪组到哪组、本周起还有哪几周哪几天的班、该怎么做。
 * 后端 409 has_future_shifts 带了 employee / from_section / to_section / weeks 就照这些拼；缺了就只写后端原话 detail。
 */
function FutureShiftsBox({ info }: { info: FutureShiftsError }) {
  const who = info.employee?.name;
  const from = info.from_section?.label;
  const to = info.to_section?.label;
  const weeks = info.weeks ?? [];
  if (!who || !from || !to || !weeks.length)
    return (
      <div role="alert" data-future-shifts className="my-1 rounded-[7px] border border-[#f87171] bg-[#fef2f2] px-2.5 py-2 text-[12.5px] text-[#991b1b]">
        {info.detail}
      </div>
    );
  return (
    <div role="alert" data-future-shifts className="my-1 rounded-[7px] border border-[#f87171] bg-[#fef2f2] px-2.5 py-2 text-[12.5px] text-[#991b1b]">
      <b>Can&rsquo;t move {who} to {to} yet.</b> {who} still has shifts in {from} from this week on:
      <ul className="my-1 list-disc pl-5">
        {weeks.map((w) => (
          <li key={w.week_start} data-future-week={w.week_start}>
            Week of {dayText(w.week_start)}: {w.dates.map((d) => dayText(d, true)).join(", ")}
          </li>
        ))}
      </ul>
      What to do: close this box, delete these shifts in {from} or drag them to someone else, and press Save. If a week is published, press Publish again (or Send to confirm) so staff see the change. Then come back here and change {who}&rsquo;s Section again. Past shifts stay in {from}.
    </div>
  );
}

function AddRow({
  onAdd,
}: {
  onAdd: (input: ScheduleEmployeeInput) => Promise<boolean>;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !name.trim()) return;
    setSaving(true);
    const ok = await onAdd({ name: name.trim(), email: email.trim() });
    setSaving(false);
    if (ok) {
      setName("");
      setEmail("");
    }
  }

  return (
    <form
      noValidate
      onSubmit={submit}
      data-employee-add
      className="grid grid-cols-[150px_1fr_auto] items-center gap-2.5 border-t border-white/10 py-1.5 max-sm:grid-cols-1"
    >
      <input
        aria-label="New employee name"
        autoComplete="off"
        placeholder="+ Name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        className={cn(INPUT, "w-full")}
      />
      <input
        aria-label="New employee email"
        type="email"
        autoComplete="off"
        placeholder="Email (optional)"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        className={cn(INPUT, "w-full")}
      />
      <button
        type="submit"
        disabled={saving || !name.trim()}
        className={DARK_PRIMARY_BUTTON_CLASS}
      >
        {saving ? "Adding…" : "Add"}
      </button>
    </form>
  );
}

/** 测试用的人旁边的小标签：灰色（不用蓝，蓝色只给提交键）。排班表和 Employees 框共用。 */
export function TestTag() {
  return (
    <span
      data-test-tag
      className="rounded bg-white/10 px-1 text-[10px] font-semibold text-white/60"
    >
      Test
    </span>
  );
}

/** G435：名单这一行没绑上 ops 账号（琥珀色，同 Not counted）。 */
function NoAccountTag() {
  return (
    <span
      data-no-account-tag
      className="rounded bg-amber-400/15 px-1 text-[10px] font-semibold whitespace-nowrap text-amber-300"
    >
      No account linked
    </span>
  );
}

/** 不算值班人头的人旁边的小标签（琥珀色，不用蓝）。排班表和 Employees 框共用。 */
export function NotCountedTag() {
  return (
    <span
      data-not-counted-tag
      className="rounded bg-amber-400/15 px-1 text-[10px] font-semibold whitespace-nowrap text-amber-300"
    >
      Not counted
    </span>
  );
}
