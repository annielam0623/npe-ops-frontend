"use client";

import { DEEP_PILL } from "@/components/ui/buttons";
import { useEffect, useState } from "react";

import { SelectMenu } from "@/components/ui/select-menu";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  fetchTaskShiftSummaryConfig,
  saveTaskShiftSummaryConfig,
  type TaskShiftSummaryCcUser,
  type TaskShiftSummaryChanges,
  type TaskShiftSummaryConfig,
} from "@/lib/notification-switches-api";
import { fetchTeamMembers } from "@/lib/team-permissions-api";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import type { TeamMemberUser } from "@/types";

/** 开关的键（后端 notification_switches，group Daily tasks，默认关，只 Super Admin 能开）。 */
export const SHIFT_SUMMARY_KEY = "daily_task_shift_summary";

/** 后端的上限（task_shift_summary.clean_config）。 */
const MAX_MINUTES = 240;
const MAX_CC = 10;
const MINUTES_ERROR = "Minutes must be between 0 and 240.";

/** 抄送候选：在用的后台账号（含 Super Admin）；partner / 司机 / 导游 / 停用的不列。 */
const OK_ROLES = new Set(["staff", "supervisor", "admin", "superadmin"]);

interface Candidate {
  id: number;
  name: string;
  hasEmail: boolean;
}

/**
 * Settings › Notifications「Daily tasks: shift summary emails」卡里开关下面的设置（Annie 2026-12-20「两件都动手」，
 * preview 4XThxQtEAWRhmggYFhqowu；S1 放卡里开关下面，S3 每个员工一份分别抄送）。只给 Super Admin（GET / PUT 都是）。
 * 数据从哪来：GET /api/settings/task-shift-summary（分钟、抄送人现状）；候选人用 /api/team/members（同 Also allowed）。
 * 到哪去：PUT 只带改了的字段，后端发邮件时读；改动记进页底 Action Log。
 * 全站「先选后存」：改分钟、加 / 减人都先放在页面上，按蓝色 Save 才存；Cancel 回到已存的；Saved 绿字，失败红字（400 原话）；没存就离开要拦。
 */
export function ShiftSummarySettings({
  onUnauthorized,
}: {
  onUnauthorized: () => void;
}) {
  const [config, setConfig] = useState<TaskShiftSummaryConfig | null>(null);
  const [people, setPeople] = useState<Candidate[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [before, setBefore] = useState("");
  const [after, setAfter] = useState("");
  const [cc, setCc] = useState<TaskShiftSummaryCcUser[]>([]);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(
    null,
  );

  function reset(cfg: TaskShiftSummaryConfig) {
    setBefore(String(cfg.before_end_minutes));
    setAfter(String(cfg.after_end_minutes));
    setCc(cfg.cc_users);
  }

  useEffect(() => {
    const controller = new AbortController();
    fetchTaskShiftSummaryConfig(controller.signal)
      .then((cfg) => {
        setConfig(cfg);
        reset(cfg);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isStatus(error, 401)) onUnauthorized();
        else setLoadError(describeError(error));
      });
    // 候选人读不到不挡设置：只是「+ Add person」没有人可选。
    fetchTeamMembers(controller.signal)
      .then((rows) =>
        setPeople(
          rows
            .filter(
              (r): r is TeamMemberUser =>
                r.kind === "user" &&
                r.is_active !== false &&
                r.account_type !== "partner" &&
                r.account_type !== "white_label" &&
                (r.is_superadmin ||
                  r.role === undefined ||
                  OK_ROLES.has(r.role)),
            )
            .map((r) => ({
              id: r.id,
              name: r.display_name || r.username,
              hasEmail: !!r.email,
            }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        ),
      )
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isStatus(error, 401)) onUnauthorized();
        else setPeople([]);
      });
    return () => controller.abort();
  }, [onUnauthorized]);

  const changes: TaskShiftSummaryChanges = {};
  if (config) {
    if (before.trim() !== String(config.before_end_minutes))
      changes.before_end_minutes = Number(before);
    if (after.trim() !== String(config.after_end_minutes))
      changes.after_end_minutes = Number(after);
    const ids = cc.map((u) => u.id);
    if (ids.join(",") !== config.cc_users.map((u) => u.id).join(","))
      changes.cc_user_ids = ids;
  }
  const dirty = Object.keys(changes).length > 0;
  useLeaveGuard(
    dirty,
    "The shift summary settings are not saved yet. Leave without saving?",
  );

  function edited() {
    setResult(null);
  }

  async function save() {
    if (!dirty || saving) return;
    const bad = [before, after].some((v) => {
      const n = Number(v);
      return (
        v.trim() === "" || !Number.isInteger(n) || n < 0 || n > MAX_MINUTES
      );
    });
    if (bad) {
      setResult({ ok: false, text: `Not saved: ${MINUTES_ERROR}` });
      return;
    }
    setSaving(true);
    setResult(null);
    try {
      const next = await saveTaskShiftSummaryConfig(changes);
      setConfig(next);
      reset(next);
      setResult({ ok: true, text: "Saved" });
    } catch (error) {
      if (isStatus(error, 401)) onUnauthorized();
      else setResult({ ok: false, text: `Not saved: ${describeError(error)}` });
    } finally {
      setSaving(false);
    }
  }

  if (loadError)
    return (
      <p
        role="alert"
        data-shift-summary-error
        className="mt-2.5 text-[12.5px] text-[#f87171]"
      >
        Could not load the shift summary settings: {loadError}
      </p>
    );
  if (!config)
    return <p className="mt-2.5 text-xs text-white/60">Loading settings…</p>;

  const options = (people ?? []).filter((p) => !cc.some((u) => u.id === p.id));
  const warnings = cc.filter(isWarn);

  return (
    <div
      data-shift-summary
      className="mt-2.5 grid gap-2 border-t border-white/[.08] pt-2.5 text-[13px]"
    >
      <MinutesRow
        label="Minutes before shift end"
        hint="Email to the employee only"
        field="before"
        value={before}
        disabled={saving}
        onChange={(v) => {
          setBefore(v);
          edited();
        }}
      />
      <MinutesRow
        label="Minutes after shift end"
        hint="Summary to the employee + copies"
        field="after"
        value={after}
        disabled={saving}
        onChange={(v) => {
          setAfter(v);
          edited();
        }}
      />
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <span>Copy the summary to</span>
        {cc.length === 0 ? <span className="text-white/40">Nobody</span> : null}
        {cc.map((u) => {
          const warn = isWarn(u);
          const name = nameOf(u);
          return (
            <span
              key={u.id}
              data-shift-summary-cc={u.id}
              data-warn={warn || undefined}
              className={
                warn
                  ? "inline-flex items-center gap-1 rounded-full border border-[#fbbf24]/60 px-2.5 py-0.5 text-[#fde68a]"
                  : "inline-flex items-center gap-1 rounded-full border border-white/25 px-2.5 py-0.5"
              }
            >
              {name}
              {warn ? " ⚠" : ""}
              <button
                type="button"
                aria-label={`Remove ${name}`}
                disabled={saving}
                onClick={() => {
                  setCc(cc.filter((x) => x.id !== u.id));
                  edited();
                }}
                className="cursor-pointer px-0.5 text-[15px] text-white/60 hover:text-red-300"
              >
                ×
              </button>
            </span>
          );
        })}
        <SelectMenu
          data-shift-summary-add
          aria-label="Add person"
          tone="dark"
          value=""
          options={[
            { value: "", label: "+ Add person" },
            ...options.map((p) => ({
              value: String(p.id),
              label: `${p.name}${p.hasEmail ? "" : " (no email)"}`,
            })),
          ]}
          disabled={
            saving ||
            people === null ||
            options.length === 0 ||
            cc.length >= MAX_CC
          }
          onChange={(next) => {
            const p = options.find((x) => x.id === Number(next));
            if (!p || cc.length >= MAX_CC) return;
            setCc([
              ...cc,
              {
                id: p.id,
                name: p.name,
                missing: false,
                active: true,
                has_email: p.hasEmail,
              },
            ]);
            edited();
          }}
          className="rounded-md border border-white/15 bg-[#0b1727] px-2 py-1 text-[13px] text-white [color-scheme:dark] disabled:opacity-60"
        />
      </div>
      {warnings.length ? (
        <div data-shift-summary-warnings className="grid gap-0.5">
          {warnings.map((u) => (
            <p key={u.id} className="m-0 text-[12.5px] text-[#fde68a]">
              {warningText(u)}
            </p>
          ))}
        </div>
      ) : null}
      {dirty || result ? (
        <div className="flex flex-wrap items-center gap-2">
          {dirty ? (
            <>
              <button
                type="button"
                data-shift-summary-save
                disabled={saving}
                onClick={() => void save()}
                className="rounded-[9px] border border-[#3b82f6] bg-[#3b82f6] px-4 py-1.5 text-[13px] font-bold text-white hover:bg-[#2f76e8] disabled:opacity-60"
              >
                {saving ? "Saving…" : "Save"}
              </button>
              <button
                type="button"
                data-shift-summary-cancel
                disabled={saving}
                onClick={() => {
                  reset(config);
                  setResult(null);
                }}
                className={`rounded-[9px] border border-white/30 px-3.5 py-1.5 text-[13px] hover:bg-white/[.08] disabled:opacity-60 ${DEEP_PILL}`}
              >
                Cancel
              </button>
            </>
          ) : null}
          {result ? (
            <span
              role={result.ok ? "status" : "alert"}
              data-shift-summary-result={result.ok ? "ok" : "error"}
              className={
                result.ok
                  ? "text-[12.5px] font-semibold text-[#4ade80]"
                  : "text-[12.5px] text-[#f87171]"
              }
            >
              {result.text}
            </span>
          ) : null}
        </div>
      ) : null}
      <p className="m-0 max-w-[78ch] text-xs text-white/60">
        Times use the end of the employee’s last shift of the day on the
        published Staff Schedule. Up to 10 people. Each person copied gets their
        own email.
      </p>
    </div>
  );
}

function MinutesRow({
  label,
  hint,
  field,
  value,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  field: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
      <label className="inline-flex items-center gap-2">
        {label}
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={MAX_MINUTES}
          step={1}
          data-shift-summary-minutes={field}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className="w-[72px] rounded-lg border border-white/20 bg-black/[.28] px-2 py-1 text-[16px] text-[#f8fafc] [color-scheme:dark] disabled:opacity-60"
        />
      </label>
      <span className="text-xs text-white/60">{hint}</span>
    </div>
  );
}

function nameOf(u: TaskShiftSummaryCcUser): string {
  return u.name || `User #${u.id}`;
}

function isWarn(u: TaskShiftSummaryCcUser): boolean {
  return u.missing || !u.active || !u.has_email;
}

function warningText(u: TaskShiftSummaryCcUser): string {
  const name = nameOf(u);
  if (u.missing)
    return `${name} no longer exists. Nobody gets this copy; remove it and click Save.`;
  if (!u.active)
    return `${name}’s account is inactive. ${name} will not get a copy.`;
  return `${name} has no email address. ${name} will not get a copy until one is added in Users.`;
}
