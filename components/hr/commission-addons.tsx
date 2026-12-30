"use client";

import { useEffect, useRef, useState } from "react";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  saveCommissionAddon,
  saveCommissionRate,
  type CommissionAddon,
  type CommissionOptions,
} from "@/lib/commission-api";
import { laToday } from "@/lib/la-date";
import { cn } from "@/lib/utils";
import { ApiError } from "@/types";

import {
  HR_CARD_CLASS,
  HR_CARD_HEADER_CLASS,
  HR_CARD_TITLE_CLASS,
} from "./legacy-ui";
import {
  ADD_BTN,
  amountError,
  CHG,
  LINK,
  money,
  MONEY_INPUT,
  NUM,
  SAVE_BTN,
  ST_DIM,
  ST_GREEN,
  ST_RED,
  TABLE,
  TD,
  TH,
} from "./payroll-ui";

/*
 * Add-ons 设置（费率合在这里，preview v2.7 第 5 节；Annie 12-24「好，就放在HR里」）。只给 Admin 及以上（manage）。
 * 每行 = 导游 / 司机页那个团的一个键：团 + 键上的字 + 产品 + 每人 commission + 生效日期。
 * 先选后存：灰绿「+ Add an add-on」/「New rate」只加在页面上（淡黄），蓝「Save add-ons」才存；
 * 新的价从生效日期起算，更早的服务日期照旧价（后端按服务日期取价）。
 */

interface NewAddon {
  key: number;
  manifest_id: string;
  label: string;
  product_name: string;
  rate: string;
  from: string;
}
interface Edit {
  label: string;
  product_name: string;
  active: boolean;
  /** 加一条新价（New rate）。 */
  rate?: { rate: string; from: string };
}

/** 后端 409 + confirm "papillon"：这次改名 / 停用会让这个 add-on 不再跟 Papillon 单子对（G480）⇒ 先问。别的 409 不是。 */
const asksPapillon = (e: unknown) =>
  e instanceof ApiError &&
  e.status === 409 &&
  (e.body as { confirm?: unknown } | null)?.confirm === "papillon";

const INPUT =
  "rounded-md border border-[#cbd2dc] bg-white px-2 py-[5px] text-[12.5px] text-[#1a1a1a]";

export function CommissionAddons({
  options,
  onSaved,
  onUnauthorized,
  onDirtyChange,
}: {
  options: CommissionOptions;
  onSaved: () => void;
  onUnauthorized: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const today = laToday();
  const [edits, setEdits] = useState<Record<number, Edit>>({});
  const [adds, setAdds] = useState<NewAddon[]>([]);
  const [nextKey, setNextKey] = useState(1);
  const [save, setSave] = useState<
    null | "saving" | "saved" | { errors: string[] }
  >(null);

  /** 正在问的那句（后端原话）；答了才往下存。 */
  const [ask, setAsk] = useState<string | null>(null);
  const answer = useRef<((yes: boolean) => void) | null>(null);
  const askFirst = (text: string) =>
    new Promise<boolean>((resolve) => {
      answer.current = resolve;
      setAsk(text);
    });
  const reply = (yes: boolean) => {
    setAsk(null);
    answer.current?.(yes);
    answer.current = null;
  };

  const base = (a: CommissionAddon): Edit => ({
    label: a.label,
    product_name: a.product_name,
    active: a.active,
  });
  const changedEdits = options.addons.filter((a) => {
    const e = edits[a.id];
    if (!e) return false;
    const b = base(a);
    return (
      e.rate !== undefined ||
      e.label.trim() !== b.label ||
      e.product_name.trim() !== b.product_name ||
      e.active !== b.active
    );
  });
  const dirty = changedEdits.length > 0 || adds.length > 0;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const setEdit = (a: CommissionAddon, patch: Partial<Edit>) =>
    setEdits((cur) => ({ ...cur, [a.id]: { ...(cur[a.id] ?? base(a)), ...patch } }));

  function check(): string[] {
    const errs: string[] = [];
    for (const n of adds) {
      if (!n.manifest_id) errs.push("Pick a tour for each new add-on.");
      if (!n.label.trim()) errs.push("Each new add-on needs the button text.");
      if (!n.product_name.trim()) errs.push("Each new add-on needs a product name.");
      const m = amountError(n.rate);
      if (m) errs.push(m);
      if (!n.from) errs.push("Each new add-on needs an effective date.");
    }
    for (const a of changedEdits) {
      const e = edits[a.id];
      if (!e.label.trim()) errs.push(`${a.tour}: the button text can't be empty.`);
      if (e.rate) {
        const m = amountError(e.rate.rate);
        if (m) errs.push(`${a.label}: ${m}`);
        if (!e.rate.from) errs.push(`${a.label}: pick the date the new rate starts.`);
      }
    }
    return [...new Set(errs)];
  }

  async function doSave() {
    const errs = check();
    if (errs.length) return setSave({ errors: errs });
    setSave("saving");
    const fails: string[] = [];
    const okAdds: number[] = [];
    const okEdits: number[] = [];
    const run = async (what: string, fn: () => Promise<unknown>) => {
      try {
        await fn();
        return true;
      } catch (e) {
        if (isStatus(e, 401)) {
          onUnauthorized();
          throw e;
        }
        fails.push(`${what}: ${describeError(e)}`);
        return false;
      }
    };
    try {
      for (const n of adds) {
        if (
          await run(n.label.trim() || "New add-on", () =>
            saveCommissionAddon({
              manifest_id: Number(n.manifest_id),
              label: n.label.trim(),
              product_name: n.product_name.trim(),
              rate: n.rate.trim(),
              from: n.from,
            }),
          )
        )
          okAdds.push(n.key);
      }
      for (const a of changedEdits) {
        const e = edits[a.id];
        const b = base(a);
        let ok = true;
        if (
          e.label.trim() !== b.label ||
          e.product_name.trim() !== b.product_name ||
          e.active !== b.active
        )
          ok = await run(a.label, async () => {
            const body = {
              id: a.id,
              manifest_id: a.manifest_id,
              label: e.label.trim(),
              product_name: e.product_name.trim(),
              active: e.active,
            };
            try {
              await saveCommissionAddon(body);
            } catch (err) {
              if (!asksPapillon(err)) throw err;
              if (!(await askFirst(describeError(err)))) throw new Error("not saved.");
              await saveCommissionAddon({ ...body, confirm_papillon: true });
            }
          });
        if (ok && e.rate)
          ok = await run(`${a.label} new rate`, () =>
            saveCommissionRate({
              addon_id: a.id,
              from: e.rate!.from,
              rate: e.rate!.rate.trim(),
            }),
          );
        if (ok) okEdits.push(a.id);
      }
    } catch {
      return; // 401：正在跳登录页
    }
    setAdds((cur) => cur.filter((n) => !okAdds.includes(n.key)));
    setEdits((cur) => {
      const next = { ...cur };
      for (const id of okEdits) delete next[id];
      return next;
    });
    setSave(fails.length ? { errors: fails } : "saved");
    if (okAdds.length || okEdits.length) onSaved();
  }

  const tours = (options.tours ?? []).filter((t) => t.active);

  return (
    <div className={HR_CARD_CLASS} data-commission-addons>
      <div className={HR_CARD_HEADER_CLASS}>
        <span className={HR_CARD_TITLE_CLASS}>Add-ons</span>
        <span className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={ADD_BTN}
            onClick={() => {
              setAdds((cur) => [
                ...cur,
                {
                  key: nextKey,
                  manifest_id: "",
                  label: "",
                  product_name: "",
                  rate: "",
                  from: today,
                },
              ]);
              setNextKey((k) => k + 1);
              setSave(null);
            }}
          >
            + Add an add-on
          </button>
          <button
            type="button"
            className={SAVE_BTN}
            disabled={!dirty || save === "saving"}
            onClick={() => void doSave()}
          >
            {save === "saving" ? "Saving…" : "Save add-ons"}
          </button>
          {save === "saved" ? <span className={ST_GREEN}>Saved</span> : null}
        </span>
      </div>
      <div className="px-4 py-3">
        {save && typeof save === "object" ? (
          <div className="mb-2 flex flex-col gap-0.5">
            {save.errors.map((m) => (
              <span key={m} className={ST_RED}>
                {m}
              </span>
            ))}
          </div>
        ) : null}
        <div className="overflow-x-auto">
          <table className={TABLE}>
            <thead>
              <tr>
                <th className={TH}>Tour</th>
                <th className={TH}>Button text</th>
                <th className={TH}>Product Name</th>
                <th className={TH}>Commission per pax</th>
                <th className={TH}>Effective from</th>
                <th className={TH}>Earlier rates</th>
                <th className={TH}>On</th>
                <th className={TH} />
              </tr>
            </thead>
            <tbody>
              {options.addons.map((a) => {
                const e = edits[a.id];
                const cur = e ?? base(a);
                const rates = a.rates ?? [];
                const live =
                  [...rates].reverse().find((r) => r.from <= today) ?? null;
                const others = rates.filter((r) => r !== live);
                const changed = changedEdits.includes(a);
                return (
                  <tr
                    key={a.id}
                    data-addon-row={a.id}
                    className={cn(changed && CHG, !cur.active && "opacity-60")}
                  >
                    <td className={TD}>{a.tour}</td>
                    <td className={TD}>
                      <input
                        className={cn(INPUT, "w-[120px]")}
                        value={cur.label}
                        maxLength={40}
                        aria-label={`Button text for ${a.label}`}
                        onChange={(ev) => setEdit(a, { label: ev.target.value })}
                      />
                    </td>
                    <td className={TD}>
                      <input
                        className={cn(INPUT, "w-[240px]")}
                        value={cur.product_name}
                        maxLength={200}
                        aria-label={`Product name for ${a.label}`}
                        onChange={(ev) =>
                          setEdit(a, { product_name: ev.target.value })
                        }
                      />
                    </td>
                    <td className={cn(TD, NUM)}>
                      {cur.rate ? (
                        <input
                          className={MONEY_INPUT}
                          value={cur.rate.rate}
                          inputMode="decimal"
                          aria-label={`New rate for ${a.label}`}
                          onChange={(ev) =>
                            setEdit(a, {
                              rate: { ...cur.rate!, rate: ev.target.value },
                            })
                          }
                        />
                      ) : live ? (
                        money(live.rate)
                      ) : (
                        <span className="text-[12px] font-semibold text-[#b45309]">
                          No rate
                        </span>
                      )}
                    </td>
                    <td className={TD}>
                      {cur.rate ? (
                        <input
                          type="date"
                          className={INPUT}
                          value={cur.rate.from}
                          aria-label={`New rate for ${a.label} starts`}
                          onChange={(ev) =>
                            setEdit(a, {
                              rate: { ...cur.rate!, from: ev.target.value },
                            })
                          }
                        />
                      ) : live ? (
                        fmtUs(live.from)
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className={cn(TD, "text-[12px] text-[#4b5563]")}>
                      {others.length
                        ? others
                            .map((r) =>
                              r.from > today
                                ? `${money(r.rate)} from ${fmtUs(r.from)} (coming)`
                                : `${money(r.rate)} from ${fmtUs(r.from)}`,
                            )
                            .join(" · ")
                        : "—"}
                    </td>
                    <td className={TD}>
                      <input
                        type="checkbox"
                        checked={cur.active}
                        aria-label={`${a.label} button is on`}
                        onChange={(ev) => setEdit(a, { active: ev.target.checked })}
                      />
                    </td>
                    <td className={TD}>
                      {cur.rate ? (
                        <button
                          type="button"
                          className={LINK}
                          onClick={() => setEdit(a, { rate: undefined })}
                        >
                          Cancel
                        </button>
                      ) : (
                        <button
                          type="button"
                          className={LINK}
                          onClick={() =>
                            setEdit(a, {
                              rate: { rate: live?.rate ?? "", from: today },
                            })
                          }
                        >
                          New rate
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {adds.map((n) => {
                const set = (patch: Partial<NewAddon>) =>
                  setAdds((cur) =>
                    cur.map((x) => (x.key === n.key ? { ...x, ...patch } : x)),
                  );
                return (
                  <tr key={`new-${n.key}`} className={CHG} data-addon-new>
                    <td className={TD}>
                      <select
                        className={INPUT}
                        value={n.manifest_id}
                        aria-label="Tour for the new add-on"
                        onChange={(ev) => set({ manifest_id: ev.target.value })}
                      >
                        <option value="">Pick a tour</option>
                        {tours.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className={TD}>
                      <input
                        className={cn(INPUT, "w-[120px]")}
                        value={n.label}
                        maxLength={40}
                        placeholder="e.g. Skywalk"
                        aria-label="Button text for the new add-on"
                        onChange={(ev) => set({ label: ev.target.value })}
                      />
                    </td>
                    <td className={TD}>
                      <input
                        className={cn(INPUT, "w-[240px]")}
                        value={n.product_name}
                        maxLength={200}
                        aria-label="Product name for the new add-on"
                        onChange={(ev) => set({ product_name: ev.target.value })}
                      />
                    </td>
                    <td className={cn(TD, NUM)}>
                      <input
                        className={MONEY_INPUT}
                        value={n.rate}
                        inputMode="decimal"
                        aria-label="Commission per pax for the new add-on"
                        onChange={(ev) => set({ rate: ev.target.value })}
                      />
                    </td>
                    <td className={TD}>
                      <input
                        type="date"
                        className={INPUT}
                        value={n.from}
                        aria-label="New add-on starts"
                        onChange={(ev) => set({ from: ev.target.value })}
                      />
                    </td>
                    <td className={cn(TD, ST_DIM)}>—</td>
                    <td className={TD} />
                    <td className={TD}>
                      <button
                        type="button"
                        className={LINK}
                        onClick={() =>
                          setAdds((cur) => cur.filter((x) => x.key !== n.key))
                        }
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11.5px] text-[#4b5563]">
          Each line is a button on the guide and driver pages for that tour. A
          new line adds a button from its effective date. A new rate counts from
          its effective date; rows with an earlier service date keep the old
          rate. Untick On to hide a button; rows already logged keep it.
        </p>
      </div>
      {ask ? (
        <ConfirmDialog
          title="Save this add-on?"
          confirmLabel="Save anyway"
          busyLabel="Saving…"
          submit
          onClose={() => reply(false)}
          onConfirm={async () => {
            reply(true);
            return { status: "ok" };
          }}
        >
          {ask}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

/** 2026-01-01 → 01/01/2026 */
export function fmtUs(ymd: string): string {
  const [y, m, d] = ymd.split("-");
  return `${m}/${d}/${y}`;
}
