"use client";

import { useState } from "react";

import {
  type FieldGuest,
  fieldError,
  isLunchRefused,
  type LunchCounts,
  saveLunch,
} from "@/lib/field-api";

const KINDS = [
  ["beef", "Roast Beef", "B"],
  ["turkey", "Turkey", "T"],
  ["veggie", "Veggie", "V"],
] as const;

/** 改餐编辑器（旧 _lunch_editor.html openEditor）：不等于人数也能存，存前红框提醒一次。导游页、司兼导共用。 */
export function LunchEditor({
  base,
  guest,
  onClose,
  onSaved,
  onRefused,
}: {
  base: string;
  guest: FieldGuest;
  onClose: () => void;
  onSaved: () => void;
  /** 午餐锁了 / 办公室填了：红字留着，名单重读。 */
  onRefused: () => void;
}) {
  const [n, setN] = useState<LunchCounts>({
    beef: guest.lunch.beef || 0,
    turkey: guest.lunch.turkey || 0,
    veggie: guest.lunch.veggie || 0,
  });
  // 打开时的人数和原来的餐：别的地方存好重读名单时，这一格正在改的不跟着变。
  const [pax] = useState(guest.pax);
  const [was] = useState(
    // 这个团关掉了午餐显示 ⇒ 没有 guide_lunch，原来的餐从份数写。
    guest.guide_lunch?.text ||
      KINDS.filter(([key]) => guest.lunch[key])
        .map(([key, , letter]) => `${guest.lunch[key]} ${letter}`)
        .join(" ") ||
      "none",
  );
  const [warned, setWarned] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const total = n.beef + n.turkey + n.veggie;
  const diff = total - pax;
  const gap = diff === 0 ? "" : diff < 0 ? `${-diff} short` : `${diff} extra`;

  function step(key: keyof LunchCounts, by: 1 | -1) {
    const next = n[key] + by;
    if (next < 0 || next > 999) return;
    setN({ ...n, [key]: next });
    setWarned(false);
  }

  async function save() {
    if (gap && !warned) {
      setWarned(true);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await saveLunch(base, guest.id, n);
    } catch (e) {
      setError(fieldError(e, "Could not save. Try again."));
      setSaving(false);
      if (isLunchRefused(e)) onRefused();
      return;
    }
    onSaved();
  }

  return (
    <div className="ed">
      <p className="ed-h">
        Change lunch for <b>{pax}</b> guests · was <b>{was}</b>
      </p>
      <div className="lg">
        {KINDS.map(([key, label]) => (
          <div key={key} className="li">
            <div className="nm">{label}</div>
            <div className="ctr">
              <button
                type="button"
                aria-label={`One less ${label}`}
                onClick={() => step(key, -1)}
              >
                −
              </button>
              <span>{n[key]}</span>
              <button
                type="button"
                aria-label={`One more ${label}`}
                onClick={() => step(key, 1)}
              >
                +
              </button>
            </div>
          </div>
        ))}
      </div>
      <div className="tot">
        Total: <b className={gap ? "bad" : "ok"}>{total}</b>
        {` / ${pax}${gap ? ` · ${gap}` : ""}`}
      </div>
      {warned ? (
        <div className="warn">
          {`${total} lunches for ${pax} guests — ${gap}. Save anyway? It will stay marked red.`}
        </div>
      ) : null}
      {error ? (
        <div className="ed-err" role="alert">
          {error}
        </div>
      ) : null}
      <div className="ed-btns">
        <button
          type="button"
          className="cancel"
          onClick={() => (warned ? setWarned(false) : onClose())}
        >
          {warned ? "Back" : "Cancel"}
        </button>
        <button
          type="button"
          className="save"
          disabled={saving}
          onClick={() => void save()}
        >
          {warned ? "Save anyway" : "Save"}
        </button>
      </div>
    </div>
  );
}
