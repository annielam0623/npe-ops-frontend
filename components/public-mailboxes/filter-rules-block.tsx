"use client";

import { DEEP_PILL } from "@/components/ui/buttons";
import { useState } from "react";

import { HowToUse } from "@/components/ui/how-to-use";
import { usePhoneCollapse, usePhoneInfo } from "@/components/ui/phone";
import {
  isFullAddress,
  MAX_RULES,
  ruleKey,
  textProblem,
  tidyText,
  type FilterPreview,
  type FilterRule,
} from "@/lib/filter-rules-api";
import { cn } from "@/lib/utils";

/**
 * G474 Filter rules（样稿 https://claude.ai/artifact/PeyTL3NysMPuFwD9xHorPM v1798008727-9f5e，Annie「Filter rules 动手」）。
 * 第 4 块 Ignored senders 原地升级：一条规则 = 发件地址（可空）+ 主题或正文包含的一句话（可空），至少一项。
 * Add / Edit 的 Done（灰绿）/ ×（划线可 Undo）只改页面，页底蓝色 Save 才存（Save 的预检 + 确认框在 public-mailboxes-view）。
 * 数据从哪来：后端 GET /booking-notes/multi/filter-rules（上线时原 8 个 Ignored senders 地址搬成只有地址的规则）；
 * 到哪去：后端收信（staff_inbound.classify）下一封信起命中就丢掉；存时可删已经进来的符合的信；改动写 action_log（本页 Action Log）。
 */

/** 页面上的一行：存过的（orig）或新加的（orig = null）；removed = 划掉了还没存。 */
export interface RuleRow {
  id: number;
  sender: string;
  text: string;
  orig: FilterRule | null;
  removed: boolean;
}

export const rowsFromRules = (rules: FilterRule[]): RuleRow[] =>
  rules.map((r, i) => ({ id: i, ...r, orig: r, removed: false }));

export const isEdited = (r: RuleRow) =>
  !!r.orig && ruleKey(r) !== ruleKey(r.orig);

export const rowsDirty = (rows: RuleRow[]) =>
  rows.some((r) => !r.orig || r.removed || isEdited(r));

export const rowsToRules = (rows: RuleRow[]): FilterRule[] =>
  rows
    .filter((r) => !r.removed)
    .map((r) => ({ sender: r.sender, text: r.text }));

type Field = "sender" | "text";
interface Problem {
  message: string;
  fields: Field[];
}

/** Add / Done 的校验；excludeId = 正在改的那一行。 */
function validate(
  sender: string,
  text: string,
  rows: RuleRow[],
  excludeId: number | null,
): Problem | null {
  if (!sender && !text)
    return {
      message: "Fill in a sender address, some text, or both.",
      fields: ["sender", "text"],
    };
  if (sender && !isFullAddress(sender))
    return {
      message: "Enter a full email address, e.g. bookings@headout.com.",
      fields: ["sender"],
    };
  const bad = textProblem(sender, text);
  if (bad) return { message: bad, fields: ["text"] };
  const key = ruleKey({ sender, text });
  if (rows.some((r) => !r.removed && r.id !== excludeId && ruleKey(r) === key))
    return { message: "This rule is already on the list.", fields: [] };
  return null;
}

/** 手机上先只露 8 条，其余点「Show all」。 */
const PHONE_ROWS = 8;

const INPUT_CLASS =
  "min-h-8 w-full rounded-lg border bg-black/[.28] px-2.5 py-1 text-[13px] text-[#f8fafc] outline-none focus-visible:outline-2 focus-visible:outline-[#38bdf8] disabled:opacity-60";
/** 红边 / 平常边，二选一（cn 不合并同类 class）。 */
const border = (bad: boolean | undefined) =>
  bad ? "border-[#f87171]" : "border-white/20";
const GREEN_BUTTON =
  "cursor-pointer rounded-[9px] border border-[#6b8e74] bg-[#6b8e74] font-bold text-white disabled:opacity-50";
const LINK_BUTTON =
  "cursor-pointer px-1 text-xs font-semibold text-white/70 hover:text-white disabled:cursor-default disabled:opacity-50";

function Any({ children }: { children: string }) {
  return <span className="text-white/40 italic">{children}</span>;
}

export function FilterRulesBlock({
  rows,
  disabled,
  onChange,
}: {
  rows: RuleRow[];
  disabled: boolean;
  onChange: (rows: RuleRow[]) => void;
}) {
  const [sender, setSender] = useState("");
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [edit, setEdit] = useState<{
    id: number;
    sender: string;
    text: string;
    problem: Problem | null;
  } | null>(null);
  const [showAll, setShowAll] = useState(false);
  const info = usePhoneInfo("About Filter rules");
  const add = usePhoneCollapse();
  const count = rows.filter((r) => !r.removed).length;

  function handleAdd() {
    const s = sender.trim().toLowerCase();
    const t = tidyText(text);
    const key = ruleKey({ sender: s, text: t });
    // 划掉过的再加回来 = Undo。
    const removed = rows.find((r) => r.removed && ruleKey(r) === key);
    if (removed && (s || t)) {
      onChange(rows.map((r) => (r === removed ? { ...r, removed: false } : r)));
      setSender("");
      setText("");
      setProblem(null);
      return;
    }
    const bad =
      validate(s, t, rows, null) ??
      (count >= MAX_RULES
        ? { message: `Filter rules: at most ${MAX_RULES} rules.`, fields: [] }
        : null);
    if (bad) {
      setProblem(bad);
      return;
    }
    const id = rows.reduce((m, r) => Math.max(m, r.id), -1) + 1;
    onChange([...rows, { id, sender: s, text: t, orig: null, removed: false }]);
    setSender("");
    setText("");
    setProblem(null);
  }

  function handleDone() {
    if (!edit) return;
    const s = edit.sender.trim().toLowerCase();
    const t = tidyText(edit.text);
    const bad = validate(s, t, rows, edit.id);
    if (bad) {
      setEdit({ ...edit, problem: bad });
      return;
    }
    onChange(
      rows.map((r) => (r.id === edit.id ? { ...r, sender: s, text: t } : r)),
    );
    setEdit(null);
  }

  function remove(row: RuleRow) {
    if (edit?.id === row.id) setEdit(null);
    onChange(
      row.orig
        ? rows.map((r) => (r.id === row.id ? { ...r, removed: true } : r))
        : rows.filter((r) => r.id !== row.id),
    );
  }

  return (
    <section
      data-pm-block="filter"
      aria-labelledby="pm-title-filter"
      className="mb-2.5 rounded-[16px] border border-white/[.14] bg-[#0b1a2c] px-4 py-3.5 max-sm:px-3 max-sm:py-2.5"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id="pm-title-filter" className="m-0 text-[15px] font-bold">
          Filter rules
        </h2>
        <span data-pm-count className="text-xs text-white/60">
          {count} {count === 1 ? "rule" : "rules"}
        </span>
        {info.button}
      </div>
      <p
        className={cn(
          "mt-1.5 max-w-[78ch] text-[12.5px] text-white/60",
          info.hide,
        )}
      >
        Emails that match a rule are dropped when they come in: no Multi Orders
        card, nothing added to an order. Fill in a sender address, some text, or
        both.
      </p>

      {rows.length === 0 ? (
        <p className="mt-2.5 text-[12.5px] text-white/40">None yet</p>
      ) : (
        <table className="mt-2.5 w-full border-collapse text-[12.5px]">
          <thead className="max-sm:hidden">
            <tr>
              <th className="w-[34%] border-b border-white/[.12] px-2 py-[5px] text-left text-[11.5px] font-semibold text-white/60">
                Sender address
              </th>
              <th className="border-b border-white/[.12] px-2 py-[5px] text-left text-[11.5px] font-semibold text-white/60">
                Subject or body contains
              </th>
              <th className="border-b border-white/[.12]">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const editing = edit?.id === r.id;
              const edited = isEdited(r);
              const td =
                "border-b border-white/[.07] px-2 py-1.5 align-top [overflow-wrap:anywhere] max-sm:border-0 max-sm:px-0 max-sm:py-0";
              return (
                <tr
                  key={r.id}
                  data-rule-row={ruleKey(r).replace("\u0000", "|")}
                  data-added={!r.orig || undefined}
                  data-edited={edited || undefined}
                  data-removed={r.removed || undefined}
                  className={cn(
                    "max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:gap-x-2 max-sm:border-b max-sm:border-white/[.08] max-sm:py-[7px]",
                    !r.orig &&
                      "[&>td]:bg-[#6b8e74]/[.12] [&>td:first-child]:shadow-[inset_3px_0_#6b8e74]",
                    r.removed &&
                      "text-white/45 [&>td:not(:last-child)]:line-through",
                    !showAll && i >= PHONE_ROWS && "max-sm:hidden",
                  )}
                >
                  {editing ? (
                    <>
                      <td className={cn(td, "max-sm:col-start-1")}>
                        <input
                          value={edit.sender}
                          disabled={disabled}
                          aria-label="Sender address"
                          placeholder="name@example.com"
                          onChange={(e) =>
                            setEdit({
                              ...edit,
                              sender: e.target.value,
                              problem: null,
                            })
                          }
                          className={cn(
                            INPUT_CLASS,
                            border(edit.problem?.fields.includes("sender")),
                          )}
                        />
                      </td>
                      <td className={cn(td, "max-sm:col-start-1 max-sm:mt-1")}>
                        <input
                          value={edit.text}
                          disabled={disabled}
                          aria-label="Subject or body contains"
                          placeholder="Text"
                          onChange={(e) =>
                            setEdit({
                              ...edit,
                              text: e.target.value,
                              problem: null,
                            })
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleDone();
                            }
                          }}
                          className={cn(
                            INPUT_CLASS,
                            border(edit.problem?.fields.includes("text")),
                          )}
                        />
                        {edit.problem ? (
                          <p
                            role="alert"
                            data-rule-error
                            className="mt-1 text-xs text-[#f87171]"
                          >
                            {edit.problem.message}
                          </p>
                        ) : null}
                      </td>
                      <td
                        className={cn(
                          td,
                          "w-[1%] text-right whitespace-nowrap max-sm:col-start-2 max-sm:row-span-2 max-sm:row-start-1",
                        )}
                      >
                        <button
                          type="button"
                          data-rule-done
                          disabled={disabled}
                          onClick={handleDone}
                          className={cn(
                            GREEN_BUTTON,
                            "px-2.5 py-[3px] text-xs",
                          )}
                        >
                          Done
                        </button>{" "}
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => setEdit(null)}
                          className={LINK_BUTTON}
                        >
                          Cancel
                        </button>
                      </td>
                    </>
                  ) : (
                    <>
                      <td className={cn(td, "max-sm:col-start-1")}>
                        {r.sender ? r.sender : <Any>Any sender</Any>}
                        {!r.orig ? (
                          <small className="ml-1.5 font-semibold text-[#fbbf24] no-underline">
                            New
                          </small>
                        ) : edited && !r.removed ? (
                          <small className="ml-1.5 font-semibold text-[#fbbf24]">
                            Edited
                          </small>
                        ) : null}
                      </td>
                      <td
                        className={cn(
                          td,
                          "max-sm:col-start-1 max-sm:text-xs max-sm:text-white/60",
                        )}
                      >
                        {r.text ? (
                          <span className="text-[#e2e8f0] max-sm:text-white/60">
                            “{r.text}”
                          </span>
                        ) : (
                          <Any>Any text</Any>
                        )}
                      </td>
                      <td
                        className={cn(
                          td,
                          "w-[1%] text-right whitespace-nowrap max-sm:col-start-2 max-sm:row-span-2 max-sm:row-start-1",
                        )}
                      >
                        {r.removed ? (
                          <button
                            type="button"
                            data-rule-undo
                            disabled={disabled}
                            onClick={() =>
                              onChange(
                                rows.map((x) =>
                                  x.id === r.id ? { ...x, removed: false } : x,
                                ),
                              )
                            }
                            className="cursor-pointer px-1 text-xs font-semibold text-[#f9a8d4] hover:text-[#fbcfe8]"
                          >
                            Undo
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              data-rule-edit
                              disabled={disabled}
                              onClick={() =>
                                setEdit({
                                  id: r.id,
                                  sender: r.sender,
                                  text: r.text,
                                  problem: null,
                                })
                              }
                              className={LINK_BUTTON}
                            >
                              Edit
                            </button>{" "}
                            <button
                              type="button"
                              data-rule-remove
                              aria-label={`Remove rule ${r.sender || "Any sender"} ${r.text || "Any text"}`}
                              disabled={disabled}
                              onClick={() => remove(r)}
                              className="cursor-pointer px-0.5 text-sm text-white/60 hover:text-red-300"
                            >
                              ×
                            </button>
                          </>
                        )}
                      </td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {!showAll && rows.length > PHONE_ROWS ? (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className={`mt-2 rounded-md border border-white/[.18] bg-white/[.05] px-2.5 py-1 text-xs font-semibold text-[#f8fafc] sm:hidden ${DEEP_PILL}`}
        >
          Show all {rows.length}
        </button>
      ) : null}
      <button
        type="button"
        aria-expanded={add.open}
        onClick={add.toggle}
        className={`mt-2 ml-1.5 rounded-md border border-white/[.18] bg-white/[.05] px-2.5 py-1 text-xs font-semibold text-[#f8fafc] sm:hidden ${DEEP_PILL}`}
      >
        {add.open ? "Close" : "+ Add"}
      </button>
      <form
        data-rule-add-form
        className={cn(
          "mt-3 grid grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto] items-start gap-2 max-sm:grid-cols-1",
          add.hide,
        )}
        onSubmit={(e) => {
          e.preventDefault();
          handleAdd();
        }}
      >
        <div>
          <label
            htmlFor="pm-rule-sender"
            className="mb-[3px] block text-[11.5px] text-white/60"
          >
            Sender address
          </label>
          <input
            id="pm-rule-sender"
            data-rule-sender
            value={sender}
            disabled={disabled}
            placeholder="name@example.com (empty = any sender)"
            onChange={(e) => {
              setSender(e.target.value);
              setProblem(null);
            }}
            className={cn(
              INPUT_CLASS,
              border(problem?.fields.includes("sender")),
            )}
          />
        </div>
        <div>
          <label
            htmlFor="pm-rule-text"
            className="mb-[3px] block text-[11.5px] text-white/60"
          >
            Subject or body contains
          </label>
          <input
            id="pm-rule-text"
            data-rule-text
            value={text}
            disabled={disabled}
            placeholder="Text, e.g. has been confirmed (empty = every email)"
            onChange={(e) => {
              setText(e.target.value);
              setProblem(null);
            }}
            className={cn(
              INPUT_CLASS,
              border(problem?.fields.includes("text")),
            )}
          />
        </div>
        <div>
          <span className="mb-[3px] block text-[11.5px] max-sm:hidden">
            &nbsp;
          </span>
          {/* 灰绿 Add：只先加在页面上，按页面底部的 Save 才存（Annie 2026-10-30）。 */}
          <button
            type="submit"
            data-pm-add
            disabled={disabled}
            className={cn(GREEN_BUTTON, "min-h-8 px-3.5 py-1 text-[13px]")}
          >
            Add
          </button>
        </div>
        {problem ? (
          <p
            role="alert"
            data-rule-error
            className="col-span-full -mt-1 text-xs text-[#f87171]"
          >
            {problem.message}
          </p>
        ) : null}
      </form>
    </section>
  );
}

export const emails = (n: number) => `${n} ${n === 1 ? "email" : "emails"}`;

const RECEIVED = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function received(iso: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : RECEIVED.format(d);
}

/** 弹框里列几封例子（后端给最新 20 封）。 */
const SHOWN_SAMPLES = 5;

/** 确认框（N > 0）的正文：总数、每条规则封数、几封例子。 */
export function DeletePreview({ preview }: { preview: FilterPreview }) {
  const shown = preview.samples.slice(0, SHOWN_SAMPLES);
  const hits = preview.byRule.filter((r) => r.count > 0);
  return (
    <div data-filter-preview>
      <p className="m-0">
        <b>{emails(preview.total)}</b> already in the system match your new
        rules. Saving deletes them for good. Staff replies are never deleted.
      </p>
      {hits.map((r) => (
        <div
          key={ruleKey(r)}
          data-preview-rule
          className="mt-2.5 rounded-lg border border-black/10 bg-white px-2.5 py-2 text-[13px] [overflow-wrap:anywhere] night:border-white/10 night:bg-white/[.05]"
        >
          {r.sender ? (
            <b>{r.sender}</b>
          ) : (
            <i className="opacity-60">Any sender</i>
          )}
          {r.text ? <> + “{r.text}”</> : null} — {emails(r.count)}
        </div>
      ))}
      {shown.length ? (
        <>
          <table className="mt-2.5 w-full border-collapse text-[12.5px] max-sm:hidden">
            <thead>
              <tr>
                {["Received", "From", "Subject", "Order"].map((h) => (
                  <th
                    key={h}
                    className="border-b border-black/[.12] px-1.5 py-[5px] text-left text-[11.5px] font-semibold night:border-white/[.12]"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((m, i) => (
                <tr key={m.noteId ?? i} data-preview-email>
                  {[
                    received(m.receivedAt),
                    m.from || "—",
                    m.subject || "—",
                    m.orderNumber || "—",
                  ].map((c, j) => (
                    <td
                      key={j}
                      className="border-b border-black/[.06] px-1.5 py-[5px] align-top [overflow-wrap:anywhere] night:border-white/[.06]"
                    >
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {/* 手机：一封一块，日期 / 发件人 / 主题 / 单号上下排。 */}
          <div className="mt-2.5 sm:hidden">
            {shown.map((m, i) => (
              <div
                key={m.noteId ?? i}
                className="border-b border-black/[.08] py-1.5 text-[12.5px] [overflow-wrap:anywhere] night:border-white/[.08]"
              >
                <div className="text-[11.5px] text-stone-500">
                  {received(m.receivedAt)}
                </div>
                <div>{m.from || "—"}</div>
                <div className="font-semibold">{m.subject || "—"}</div>
                <div className="text-[11.5px] text-stone-500">
                  {m.orderNumber || "—"}
                </div>
              </div>
            ))}
          </div>
          {preview.total > shown.length ? (
            <p
              data-preview-showing
              className="mt-1.5 mb-0 text-[12.5px] text-[#57534e] night:text-white/55"
            >
              Showing {shown.length} of {preview.total}.
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

const HOW = [
  "Each rule has a sender address, some text, or both. Emails that match a rule are dropped when they come in: no Multi Orders card, nothing added to an order.",
  "Sender address: the full address, e.g. bookings@headout.com (not headout.com). Leave it empty to check emails from every sender.",
  "Text: looked for in the subject and the body of the email. Capital letters and extra spaces don’t matter. Leave it empty to drop every email from that address.",
  "With both filled in, an email must match both. Example: bookings@headout.com + “The following reservation has been confirmed” drops Headout’s automatic confirmations but keeps the emails Headout staff write.",
  "Add, Edit and × only change this page. Press Save to keep the changes.",
  "When you press Save, the page first counts the emails already in the system that match. If there are any, it asks before deleting them. Staff replies are never deleted.",
  "Every change to the rules and every deletion is recorded in the Action Log at the bottom.",
];

export function FilterRulesHowTo() {
  return (
    <HowToUse
      dark
      title="How to use — Filter rules"
      items={HOW}
      warning="Deleted emails cannot be brought back. Check the count before you confirm, and avoid short, common text with no sender address: it can drop real guest emails."
    />
  );
}
