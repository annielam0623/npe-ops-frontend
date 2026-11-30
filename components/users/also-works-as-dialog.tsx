"use client";

import { useEffect, useId, useState } from "react";

import { Modal } from "@/components/ui/modal";
import { SelectMenu } from "@/components/ui/select-menu";
import {
  LEGACY_CANCEL_BUTTON_CLASS,
  LEGACY_LABEL_CLASS,
  LEGACY_SAVE_BUTTON_CLASS,
} from "@/components/teams/legacy-styles";
import { POSITION_CHOICES } from "@/components/hr/fields";
import { describeError, isStatus } from "@/lib/api-errors";
import { fetchHrCandidates, saveFieldRoles } from "@/lib/team-permissions-api";
import { cn } from "@/lib/utils";
import type {
  AdminUser,
  FieldRolesResult,
  TeamHrCandidate,
  TeamHrProfile,
} from "@/types";

import { ROLE_STYLES, displayNameOf, normalizeRole } from "./config";
import { ModalCloseButton } from "./modal-close-button";

/**
 * G397「Also works as」小框（Annie 2026-11-30「1.2动手」，preview v1 https://claude.ai/artifact/N79TYBnrhGHFHuGFhUgHhX）：
 * 办公室账号另外也是司机 / 导游。只有 Super Admin 打开（三个接口都只给 Super Admin）。
 * 不放进 Edit 框：Edit 框打不开 Super Admin 那一行（后端 team_tiers.py:54-55），David H 这类老板账号也要能设。
 *
 * 数据从哪来、到哪去：HR record 下拉 ← GET /api/team/members/{id}/hr-candidates（没连账号的档案 + 已连这个人的那份）；
 * Driver / Guide 勾 + 档案 → PUT …/field-roles → 后端写进那份 HR 档案的 Position（driver / guide / both；都不勾 = 清空并断开）
 * → Team 列表小标、/api/me field_pages（侧栏 Driver page / Guide page）、HR 页 Position / Login Account、Dispatch 司机 / 导游下拉。
 *
 * 先选后存（Annie 2026-11-19）：下拉、勾选都只暂存，按 Save 才存；有没存的改动时关框先问「Discard your changes?」。
 */
interface AlsoWorksAsDialogProps {
  user: AdminUser;
  /** 存好了：父页面把这一行的小标换成新的（框不关，显示绿字 Saved）。 */
  onSaved: (result: FieldRolesResult) => void;
  onClose: () => void;
  onUnauthorized: () => void;
}

interface Draft {
  hrId: number | null;
  driver: boolean;
  guide: boolean;
}

function draftOf(
  hrProfile: TeamHrProfile | null | undefined,
  roles: readonly string[] | undefined,
): Draft {
  return {
    hrId: hrProfile?.id ?? null,
    driver: !!roles?.includes("driver"),
    guide: !!roles?.includes("guide"),
  };
}

const POSITION_LABELS: Record<string, string> = Object.fromEntries(
  POSITION_CHOICES.filter(([v]) => v),
);

/** 「David Hsu — Driver」；没有 Position 的只写名字。 */
export function candidateLabel(c: TeamHrProfile): string {
  const pos = POSITION_LABELS[c.position];
  return pos ? `${c.name} — ${pos}` : c.name;
}

const NONE = "";

export function AlsoWorksAsDialog({
  user,
  onSaved,
  onClose,
  onUnauthorized,
}: AlsoWorksAsDialogProps) {
  const titleId = useId();
  const hrLabelId = useId();
  const [saved, setSaved] = useState<Draft>(() =>
    draftOf(user.hr_profile, user.field_roles),
  );
  /** 存好的那份档案（下拉里显示用；候选还没回来时也要能显示）。 */
  const [linked, setLinked] = useState<TeamHrProfile | null>(
    user.hr_profile ?? null,
  );
  const [draft, setDraft] = useState<Draft>(saved);
  const [candidates, setCandidates] = useState<TeamHrCandidate[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetchHrCandidates(user.id, controller.signal).then(
      (list) => setCandidates(list),
      (e: unknown) => {
        if (controller.signal.aborted) return;
        if (isStatus(e, 401)) return onUnauthorized();
        setLoadError(describeError(e));
        setCandidates([]);
      },
    );
    return () => controller.abort();
  }, [user.id, onUnauthorized]);

  const dirty =
    draft.hrId !== saved.hrId ||
    draft.driver !== saved.driver ||
    draft.guide !== saved.guide;

  function change(next: Partial<Draft>) {
    setDraft((d) => ({ ...d, ...next }));
    setJustSaved(false);
    setError(null);
    setAsking(false);
  }

  function requestClose() {
    if (saving) return;
    if (dirty) setAsking(true);
    else onClose();
  }

  async function handleSave() {
    if (saving) return;
    setSaving(true);
    setError(null);
    setJustSaved(false);
    try {
      const result = await saveFieldRoles(user.id, {
        hr_profile_id: draft.hrId,
        driver: draft.driver,
        guide: draft.guide,
      });
      const next = draftOf(result.hr_profile, result.field_roles);
      setSaved(next);
      setDraft(next);
      setLinked(result.hr_profile);
      setJustSaved(true);
      // 断开的档案又回到「没连账号」⇒ 候选里照旧有它；新连上的标成连着这个人。
      setCandidates(
        (list) =>
          list?.map((c) => ({
            ...c,
            linked_to_this_member: c.id === result.hr_profile?.id,
            position:
              c.id === result.hr_profile?.id
                ? result.hr_profile.position
                : c.id === saved.hrId && !result.hr_profile
                  ? ""
                  : c.position,
          })) ?? list,
      );
      onSaved(result);
    } catch (e) {
      if (isStatus(e, 401)) {
        onUnauthorized();
        return;
      }
      setError(describeError(e));
    } finally {
      setSaving(false);
    }
  }

  // 下拉：候选 + 已连着的那份（候选还没回来 / 读不到时也显示它）。没连过的人多一项「Choose an HR record…」。
  const options = (() => {
    const list: TeamHrProfile[] = [...(candidates ?? [])];
    if (linked && !list.some((c) => c.id === linked.id)) list.unshift(linked);
    const items = list.map((c) => ({
      value: String(c.id),
      label: candidateLabel(c),
    }));
    return saved.hrId === null
      ? [{ value: NONE, label: "Choose an HR record…" }, ...items]
      : items;
  })();

  const noRecord = draft.hrId === null;
  const role = normalizeRole(user.role);
  const name = displayNameOf(user);
  const clearing = !draft.driver && !draft.guide && saved.hrId !== null;

  return (
    <Modal
      titleId={titleId}
      onDismiss={requestClose}
      panelClassName="relative w-full max-w-[460px] !rounded-[14px] !p-0 !shadow-[0_20px_60px_rgba(0,0,0,.2)]"
      night
    >
      <div data-also-dialog>
        <ModalCloseButton onClick={requestClose} disabled={saving} />
        <div className="border-b border-[#e5e7eb] px-[22px] pt-[18px] pr-12 pb-2.5 night:border-white/10">
          <h2
            id={titleId}
            className="m-0 text-[17px] font-bold break-words text-[#1a1a1a] night:text-white/90"
          >
            Also works as — {name}
          </h2>
          <div className="mt-0.5 text-[12px] text-[#4b5563] night:text-white/55">
            {ROLE_STYLES[role].label} · keeps this office role
          </div>
        </div>

        <div className="flex flex-col gap-3.5 px-[22px] py-3.5 text-[13px] text-[#1a1a1a] night:text-white/80">
          <div>
            <span id={hrLabelId} className={LEGACY_LABEL_CLASS}>
              HR record
            </span>
            <SelectMenu
              aria-labelledby={hrLabelId}
              data-also-hr
              value={draft.hrId === null ? NONE : String(draft.hrId)}
              options={options}
              disabled={saving}
              onChange={(v) => change({ hrId: v === NONE ? null : Number(v) })}
              className="box-border w-full rounded-[8px] border border-[#ddd] bg-paper px-2.5 py-[7px] text-left text-[14px] text-black night:border-white/10 night:bg-white/[.04] night:text-white/90"
            />
            {candidates === null ? (
              <div className="mt-1 text-[12px] text-[#4b5563] night:text-white/55">
                Loading HR records…
              </div>
            ) : loadError ? (
              <div
                role="alert"
                className="mt-1 text-[12.5px] font-semibold text-[#b91c1c] night:text-red-300"
              >
                {loadError}
              </div>
            ) : (
              <div className="mt-1 text-[12px] text-[#4b5563] night:text-white/55">
                Their Driver page and Guide page use this HR record.
              </div>
            )}
          </div>

          <div className={cn(noRecord && "opacity-45")} data-also-ticks>
            <span className={LEGACY_LABEL_CLASS}>Also works as</span>
            <div className="flex flex-wrap gap-[18px]">
              {(["driver", "guide"] as const).map((k) => (
                <label
                  key={k}
                  className={cn(
                    "flex items-center gap-1.5",
                    noRecord ? "cursor-not-allowed" : "cursor-pointer",
                  )}
                >
                  <input
                    type="checkbox"
                    data-also-tick={k}
                    checked={draft[k]}
                    disabled={noRecord || saving}
                    onChange={(e) => change({ [k]: e.target.checked })}
                  />
                  {k === "driver" ? "Driver" : "Guide"}
                </label>
              ))}
            </div>
            {noRecord ? (
              <div className="mt-1 text-[12px] text-[#4b5563] night:text-white/55">
                Pick their HR record first.
              </div>
            ) : null}
          </div>

          {clearing ? (
            <p
              data-also-clearing
              className="m-0 rounded-[8px] border-[1.5px] border-dashed border-[#e0b84a] bg-[#fff6dc] px-2.5 py-2 text-[12.5px] text-[#7a5600] night:border-amber-400/40 night:bg-amber-400/10 night:text-amber-200"
            >
              With neither ticked, saving clears the Position on this HR record
              and unlinks it. They will no longer show up as a driver or guide
              in Dispatch.
            </p>
          ) : null}

          <div className="text-[12px] text-[#4b5563] night:text-white/55">
            Not saved until you click Save.
          </div>

          {asking ? (
            <div
              role="alert"
              data-also-ask
              className="flex flex-wrap items-center gap-2 rounded-[7px] bg-[#fdf1dd] px-3 py-2 text-[12.5px] text-[#8a5a00] night:bg-amber-400/10 night:text-amber-200"
            >
              <span className="mr-auto">Discard your changes?</span>
              <button
                type="button"
                onClick={() => setAsking(false)}
                className="cursor-pointer rounded-[6px] border border-[#d1d5db] bg-white px-2.5 py-1 text-[12px] text-[#1a1a1a] night:border-white/15 night:bg-white/[.06] night:text-white/85"
              >
                Keep editing
              </button>
              <button
                type="button"
                data-also-discard
                onClick={onClose}
                className="cursor-pointer rounded-[6px] border border-[#e6b4b0] bg-white px-2.5 py-1 text-[12px] text-[#b3261e] night:border-red-400/30 night:bg-white/[.06] night:text-red-300"
              >
                Discard
              </button>
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#e5e7eb] px-[22px] py-3 night:border-white/10">
          {error ? (
            <span
              role="alert"
              data-also-error
              className="mr-auto text-[12.5px] font-semibold text-[#b91c1c] night:text-red-300"
            >
              {error}
            </span>
          ) : justSaved ? (
            <span
              role="status"
              data-also-saved
              className="mr-auto text-[12.5px] font-semibold text-[#15803d] night:text-emerald-300"
            >
              Saved
            </span>
          ) : null}
          <button
            type="button"
            onClick={requestClose}
            disabled={saving}
            className={LEGACY_CANCEL_BUTTON_CLASS}
          >
            Close
          </button>
          <button
            type="button"
            data-also-save
            onClick={handleSave}
            disabled={saving || !dirty || candidates === null}
            className={LEGACY_SAVE_BUTTON_CLASS}
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
