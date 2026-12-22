"use client";

import { useEffect, useRef, useState } from "react";

import { describeError, isStatus } from "@/lib/api-errors";
import { fetchPartnerNotes } from "@/lib/partner-tracking-api";
import { cn } from "@/lib/utils";
import type { BookingNote, MorningTrackingRow } from "@/types";

/**
 * 合作方页 Notes / WhatsApp 的只读对话框（preview A1Fq2p3oHwqVPLjmZBNgU8 v2「点 View 开只读对话框」）：
 * GET /api/partner/morning-tracking/notes（同 staff /booking-notes/by-order/{单号}?line=morning），
 * 没有回复框、没有 Take action、没有 ★ Note。样子照 staff 早班页的对话框（conversation-modal 的 morning 皮）。
 */
const LABELS: Record<string, { label: string; color: string }> = {
  staff_note: { label: "★ Note", color: "#d4a72c" },
  sms_out: { label: "SMS sent", color: "#6fbf8b" },
  email_out: { label: "Email sent", color: "#6fb6d9" },
  sms_in: { label: "Guest via SMS", color: "#e8a87c" },
  email_in: { label: "Guest via Email", color: "#8ab4f8" },
  guest_reply: { label: "Guest", color: "#a0c0e0" },
  voice_in: { label: "Phone AI", color: "#c3a6f0" },
};

function labelOf(note: BookingNote): { label: string; color: string } {
  const base = LABELS[note.direction] ?? {
    label: note.direction,
    color: "#8aa9c8",
  };
  if (!note.sms_status && !note.email_status) return base;
  const parts: string[] = [];
  let failed = false;
  if (note.sms_status) {
    const ok = note.sms_status === "sent";
    failed ||= !ok;
    parts.push(`SMS ${ok ? "sent" : "failed"}`);
  }
  if (note.email_status) {
    const ok = note.email_status === "sent";
    failed ||= !ok;
    parts.push(`Email ${ok ? "sent" : "failed"}`);
  }
  return { label: parts.join(", "), color: failed ? "#e74c3c" : base.color };
}

export function PartnerNotesDialog({
  row,
  date,
  operatorId,
  onClose,
  onUnauthorized,
}: {
  row: MorningTrackingRow;
  date: string;
  /** Super Admin 预览时带；White Label 账号 null。 */
  operatorId: number | null;
  onClose: () => void;
  onUnauthorized: () => void;
}) {
  const [notes, setNotes] = useState<BookingNote[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const onUnauthorizedRef = useRef(onUnauthorized);
  onUnauthorizedRef.current = onUnauthorized;

  useEffect(() => {
    const ac = new AbortController();
    fetchPartnerNotes(row.order_number, date, operatorId, ac.signal).then(
      (data) => {
        if (ac.signal.aborted) return;
        setNotes(
          [...data.notes].sort((a, b) =>
            (a.created_at ?? "").localeCompare(b.created_at ?? ""),
          ),
        );
      },
      (e) => {
        if (ac.signal.aborted) return;
        if (isStatus(e, 401)) onUnauthorizedRef.current();
        else setError(describeError(e));
      },
    );
    return () => ac.abort();
  }, [row.order_number, date, operatorId]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [notes]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Messages for ${row.order_number}`}
        data-partner-notes
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85vh] w-[520px] max-w-[95vw] flex-col overflow-hidden rounded-[12px] border border-white/[.12] bg-[#1a2f4a]"
      >
        <div className="flex items-start justify-between gap-3 bg-[#185FA5] px-4 py-3">
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold text-white">
              {row.name || row.order_number}
            </p>
            <p className="mt-0.5 text-[12px] text-[#cfe4f7]">
              {row.order_number}
              {row.phone ? ` · ${row.phone}` : ""}
              {row.email ? ` · ${row.email}` : ""}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="cursor-pointer text-[20px] leading-none text-[#cfe4f7] hover:text-white"
          >
            ×
          </button>
        </div>
        <div
          ref={listRef}
          className="max-h-[420px] min-h-[120px] overflow-y-auto bg-[#0f2035] px-4 py-3"
        >
          {error ? (
            <p data-partner-notes-error className="text-[13px] text-[#ff6b6b]">
              {error}
            </p>
          ) : notes === null ? (
            <p className="text-[13px] text-[#5a7a9a]">Loading…</p>
          ) : notes.length === 0 ? (
            <p className="text-[13px] text-[#5a7a9a]">No messages yet.</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {notes.map((n) => {
                const l = labelOf(n);
                return (
                  <li key={n.id} data-partner-note={n.direction}>
                    <div className="text-[11px] text-[#6f8fae]">
                      <span
                        style={{ color: l.color }}
                        className="font-semibold"
                      >
                        {l.label}
                      </span>
                      {n.author_username ? ` · ${n.author_username}` : ""}
                      {n.created_at ? ` · ${n.created_at}` : ""}
                    </div>
                    <p
                      className={cn(
                        "mt-0.5 text-[13px] [overflow-wrap:anywhere] whitespace-pre-wrap text-[#c8ddf0]",
                      )}
                    >
                      {n.body}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className="border-t border-white/[.08] px-4 py-2 text-[11.5px] text-[#8aa9c8]">
          Read only.
        </div>
      </div>
    </div>
  );
}
