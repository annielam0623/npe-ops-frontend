"use client";

import { useEffect, useRef, useState } from "react";

import {
  deleteCommission,
  type FieldAddOn,
  type FieldCommission,
  fieldError,
  type FieldGuest,
  saveCommission,
} from "@/lib/field-api";
import { cn } from "@/lib/utils";

import { OPTIONAL_KEYS_ON } from "./optional-switch";

/**
 * 自费键（旧 _commission_keys.html）：这个团配了哪些 add-on 就出哪些，点开填人数 + 航空公司确认号。
 * 当天才能按（can_edit），已 Paid 的灰掉；locked = 明天的链接。不显示金额。导游页、司兼导共用。
 * 标了 Boarded 才出现（Annie 2026-12-31「点了车上客人on board以后，西峡的两个optional键才出现，不然太占地方了」）；
 * 已经填过自费的客人一直出现，不然填过的看不到、也改不了。总开关见 optional-switch.ts。
 */
export function CommissionKeys({
  boarded,
  ...rest
}: CommissionKeysProps & { boarded: boolean }) {
  const show =
    OPTIONAL_KEYS_ON &&
    (boarded || rest.guest.add_ons.some((b) => b.pax !== null));
  return show ? <Keys {...rest} /> : null;
}

interface CommissionKeysProps {
  base: string;
  commission: FieldCommission | null | undefined;
  guest: FieldGuest;
  locked: boolean;
  onSaved: () => void;
}

function Keys({
  base,
  commission,
  guest,
  locked,
  onSaved,
}: CommissionKeysProps) {
  const [open, setOpen] = useState<number | null>(null);
  const [pax, setPax] = useState("");
  const [conf, setConf] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const paxRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open !== null) paxRef.current?.focus();
  }, [open]);

  if (!commission || !guest.add_ons.length) return null;
  const current = guest.add_ons.find((b) => b.addon_id === open) ?? null;

  function toggle(addOn: FieldAddOn) {
    if (open === addOn.addon_id) {
      setOpen(null);
      return;
    }
    setOpen(addOn.addon_id);
    setPax(addOn.pax === null ? "" : String(addOn.pax));
    setConf(addOn.supplier_conf ?? "");
    setError(null);
  }

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setError(fieldError(e, "Could not save. Try again."));
      setBusy(false);
      return;
    }
    setBusy(false);
    setError(null);
    setOpen(null);
    onSaved();
  }

  function save() {
    if (!current) return;
    const n = parseInt(pax, 10);
    if (!(n >= 1 && n <= 999) || String(n) !== pax.trim()) {
      setError("Enter the number of guests (1 to 999).");
      return;
    }
    void run(() =>
      saveCommission(base, {
        guest_id: guest.id,
        addon_id: current.addon_id,
        pax: n,
        supplier_conf: conf.trim(),
      }),
    );
  }

  function remove() {
    if (!current || current.pax === null) return;
    if (!window.confirm(`Delete ${current.label} for this guest?`)) return;
    void run(() =>
      deleteCommission(base, {
        guest_id: guest.id,
        addon_id: current.addon_id,
      }),
    );
  }

  return (
    <div className="cm">
      <div className="cm-btns">
        {guest.add_ons.map((b) => {
          const entered = b.pax !== null;
          return (
            <button
              key={b.addon_id}
              type="button"
              className={cn("cm-b", entered && "on")}
              disabled={locked || !commission.can_edit || b.paid}
              onClick={() => toggle(b)}
            >
              {b.label}
              {entered ? ` · ${b.pax} pax${b.paid ? " · Paid" : ""}` : ""}
            </button>
          );
        })}
      </div>
      {current ? (
        <div className="cm-form">
          <div className="cm-t">{current.label}</div>
          <div className="cm-in">
            <label>
              Pax
              <input
                ref={paxRef}
                type="number"
                className="cm-pax"
                inputMode="numeric"
                min={1}
                max={999}
                step={1}
                value={pax}
                onChange={(e) => setPax(e.target.value)}
              />
            </label>
            <label>
              Airline conf #
              <input
                type="text"
                className="cm-conf"
                maxLength={100}
                autoComplete="off"
                autoCapitalize="characters"
                value={conf}
                onChange={(e) => setConf(e.target.value)}
              />
            </label>
          </div>
          <div className="cm-acts">
            <button
              type="button"
              className="cm-save"
              disabled={busy}
              onClick={save}
            >
              Save
            </button>
            <button
              type="button"
              className="cm-del"
              disabled={busy || current.pax === null}
              onClick={remove}
            >
              Delete
            </button>
            <button
              type="button"
              className="cm-x"
              disabled={busy}
              onClick={() => {
                setOpen(null);
                setError(null);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      {error ? (
        <div className="cm-err" role="alert">
          {error}
        </div>
      ) : null}
    </div>
  );
}
