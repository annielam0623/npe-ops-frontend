"use client";

import { useEffect, useId, useState } from "react";

import {
  LEGACY_CANCEL_BUTTON_CLASS,
  LEGACY_SAVE_BUTTON_CLASS,
} from "@/components/teams/legacy-styles";
import {
  ContactSection,
  contactErrors,
  type ContactDraft,
} from "@/components/team-permissions/contact-section";
import { Modal } from "@/components/ui/modal";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  contactFieldError,
  fetchTeamMember,
  saveTeamContact,
} from "@/lib/team-permissions-api";
import type { AdminUser } from "@/types";

import { displayNameOf } from "./config";
import { ModalCloseButton } from "./modal-close-button";

/**
 * G435「Edit contact」小框（preview v2 https://claude.ai/artifact/VadCGNZF8VWYFMfSDoD6Cj 第 1 节，Annie 2026-12-11「动手」）：
 * Super Admin 那几行 can_edit 恒 false（Edit 框打不开），后端另给 can_edit_contact——只有账号主人是 true（她自己那行也算）。
 * 这个框只有 Email / Mobile（同 Edit 框里那份 ContactSection），不开权限框。
 *
 * 数据从哪来、到哪去：现值 ← GET /api/team/members/{id}（email / phone / hr_phone）；Save → PUT …/contact
 * → 后端改账号的 email / 电话（通知、发送都读这里）；email 改了，排班名单里同邮箱、没挂账号的行自动挂上（G435）。
 * 403（不是账号主人，例如页面开着时主人变了）照后端英文原话红字，框不关；400 格式 / 重复照旧写在格子下面。
 */
export function EditContactDialog({
  user,
  onSaved,
  onClose,
  onUnauthorized,
}: {
  user: AdminUser;
  onSaved: () => void;
  onClose: () => void;
  onUnauthorized: () => void;
}) {
  const titleId = useId();
  const name = displayNameOf(user);
  const [saved, setSaved] = useState<ContactDraft | null>(null);
  const [draft, setDraft] = useState<ContactDraft | null>(null);
  const [hrPhone, setHrPhone] = useState<string | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<{
    field: "email" | "phone";
    message: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetchTeamMember(user.id, controller.signal)
      .then((d) => {
        if (controller.signal.aborted) return;
        const c = { email: d.email ?? "", phone: d.phone ?? "" };
        setSaved(c);
        setDraft(c);
        setHrPhone(d.hr_phone ?? undefined);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        if (isStatus(e, 401)) onUnauthorized();
        else setLoadError(describeError(e));
      });
    return () => controller.abort();
  }, [user.id, onUnauthorized]);

  const phoneLocked = hrPhone !== undefined && hrPhone !== null;
  const dirty =
    !!draft &&
    !!saved &&
    (draft.email.trim() !== saved.email.trim() ||
      (!phoneLocked && draft.phone.trim() !== saved.phone.trim()));
  const invalid =
    !!draft && Object.keys(contactErrors(draft, phoneLocked)).length > 0;

  function requestClose() {
    if (saving) return;
    if (dirty) setAsking(true);
    else onClose();
  }

  async function handleSave() {
    if (!draft || !dirty || invalid || saving) return;
    setSaving(true);
    setError(null);
    setFieldError(null);
    try {
      await saveTeamContact(user.id, {
        email: draft.email.trim() || null,
        ...(phoneLocked ? {} : { phone: draft.phone.trim() || null }),
      });
      onSaved();
    } catch (e) {
      if (isStatus(e, 401)) {
        onUnauthorized();
        return;
      }
      const f = contactFieldError(e);
      if (f) setFieldError(f);
      else setError(describeError(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      titleId={titleId}
      onDismiss={requestClose}
      panelClassName="relative w-full max-w-[460px] !rounded-[14px] !p-0 !shadow-[0_20px_60px_rgba(0,0,0,.2)]"
      night
    >
      <div data-edit-contact-dialog>
        <ModalCloseButton onClick={requestClose} disabled={saving} />
        <div className="border-b border-[#e5e7eb] px-[22px] pt-[18px] pr-12 pb-2.5 night:border-white/10">
          <h2
            id={titleId}
            className="m-0 text-[17px] font-bold break-words text-[#1a1a1a] night:text-white/90"
          >
            Edit contact — {name}
          </h2>
        </div>
        <div className="px-[22px] py-3.5 text-[13px] text-[#1a1a1a] night:text-white/80">
          {loadError ? (
            <p role="alert" className="m-0 text-[12.5px] text-[#b91c1c]">
              Failed to load: {loadError}
            </p>
          ) : !draft ? (
            <p className="m-0 text-[#4b5563]">Loading…</p>
          ) : (
            <ContactSection
              value={draft}
              onChange={(next) => {
                setDraft(next);
                setFieldError(null);
                setError(null);
              }}
              hrPhone={hrPhone}
              serverError={fieldError}
              disabled={saving}
            />
          )}
          {asking ? (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-[7px] bg-[#fdf1dd] px-3 py-2 text-[12.5px] text-[#8a5a00] night:bg-amber-400/10 night:text-amber-200">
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
                data-edit-contact-discard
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
              data-edit-contact-error
              className="mr-auto text-[12.5px] font-semibold text-[#b91c1c] night:text-red-300"
            >
              {error}
            </span>
          ) : null}
          <button
            type="button"
            onClick={requestClose}
            disabled={saving}
            className={LEGACY_CANCEL_BUTTON_CLASS}
          >
            Cancel
          </button>
          <button
            type="button"
            data-edit-contact-save
            onClick={() => void handleSave()}
            disabled={saving || !dirty || invalid}
            className={LEGACY_SAVE_BUTTON_CLASS}
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
