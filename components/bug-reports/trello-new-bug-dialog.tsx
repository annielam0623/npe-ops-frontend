"use client";

import { useRef, useState } from "react";

import { Modal } from "@/components/ui/modal";
import { SelectMenu } from "@/components/ui/select-menu";
import { isStatus } from "@/lib/api-errors";
import {
  createTrelloBug,
  describeTrelloError,
  uploadTrelloAttachment,
} from "@/lib/bug-reports-trello-api";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { cn } from "@/lib/utils";

import {
  badLinkLines,
  linkRuleError,
  TRELLO_WORKSTREAMS,
} from "./trello-config";

const INPUT =
  "box-border block w-full rounded-[6px] border border-[#e2e8f0] night:border-white/10 bg-paper night:bg-white/[.04] px-2.5 py-2 text-[13px] text-[#0f172a] night:text-white/90 disabled:bg-[#f8fafc] night:disabled:bg-white/[.04]";
const LABEL = "mb-[3px] block text-[11px] text-[#1a1a1a] night:text-white/50";
const SAVE =
  "cursor-pointer rounded-[6px] border-0 bg-[#3b82f6] px-[18px] py-2 text-[13px] font-semibold text-white hover:bg-[#2f76e8] disabled:cursor-not-allowed disabled:opacity-60";
const PLAIN =
  "cursor-pointer rounded-[6px] border border-[#e2e8f0] bg-paper px-[18px] py-2 text-[13px] text-[#1a1a1a] disabled:cursor-not-allowed disabled:opacity-60 night:border-white/10 night:bg-white/[.04] night:text-white/50";

const DISCARD_MESSAGE = "Discard this bug? What you typed will be lost.";

const isImage = (f: File) => f.type.startsWith("image/");

/**
 * 新建 Bug（G408，样稿 v5）：只有 Description（必填）/ What it should look like / Link / Images，
 * 加 Workstream 标签和 Urgent 勾（Annie「就是bug描述，本来正确的样子应该是什么，上链接，上图片」「越简单越好」）。
 * 卡名、【Bug】前缀、Reported by（登录人 ops 名字）、放哪一列都由后端定；负责人到 Trello 上指派。
 * 先选后存：按 Save 才建卡、再传图片；卡建好但图片没传上，再按 Save 只补传图片，不会多建一张。
 * ⚠️ 建在线上 Trello 里，本系统删不掉。
 */
export function TrelloNewBugDialog({
  reporter,
  onClose,
  onCreated,
  onUnauthorized,
}: {
  /** 登录人在 ops 的名字（只显示，不能改；后端按 session 写）。 */
  reporter: string;
  onClose: () => void;
  onCreated: () => void;
  onUnauthorized: () => void;
}) {
  const [description, setDescription] = useState("");
  const [shouldLook, setShouldLook] = useState("");
  const [links, setLinks] = useState("");
  const [images, setImages] = useState<File[]>([]);
  const [workstream, setWorkstream] = useState("");
  const [urgent, setUrgent] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [askDiscard, setAskDiscard] = useState(false);
  const [dragging, setDragging] = useState(false);
  const createdIdRef = useRef<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const created = !!createdIdRef.current;
  // 卡已经建好（只差图片）就不算「没存」：关掉不用问。
  const dirty =
    !done &&
    !created &&
    (!!description.trim() ||
      !!shouldLook.trim() ||
      !!links.trim() ||
      images.length > 0 ||
      !!workstream ||
      urgent);
  useLeaveGuard(dirty, DISCARD_MESSAGE);

  function addImages(list: File[]) {
    if (!list.length) return;
    const ok = list.filter(isImage);
    setError(ok.length < list.length ? "Only images can be added here." : null);
    if (ok.length) setImages((cur) => [...cur, ...ok]);
  }

  function tryClose() {
    if (busy) return;
    if (dirty) setAskDiscard(true);
    else onClose();
  }

  async function save() {
    if (!createdIdRef.current && !description.trim()) {
      setError("Please describe the bug.");
      return;
    }
    if (!createdIdRef.current) {
      const bad = badLinkLines(links);
      if (bad.length) {
        setError(linkRuleError(bad));
        return;
      }
    }
    setError(null);
    try {
      let id = createdIdRef.current;
      if (!id) {
        setBusy("Saving…");
        const result = await createTrelloBug({
          description: description.trim(),
          expected: shouldLook.trim(),
          links: links.trim(),
          workstream: workstream || null,
          urgent,
        });
        if (!result.id) throw new Error("Trello did not return the new bug.");
        id = result.id;
        createdIdRef.current = id;
      }
      if (images.length) {
        setBusy("Uploading images…");
        const failed: File[] = [];
        for (const file of images) {
          try {
            await uploadTrelloAttachment(id, file);
          } catch (e) {
            if (isStatus(e, 401)) throw e;
            failed.push(file);
          }
        }
        if (failed.length) {
          setImages(failed);
          setError(
            `The bug was saved, but ${failed.length} image${failed.length > 1 ? "s" : ""} did not upload: ${failed
              .map((f) => f.name)
              .join(", ")}. Click Save to try ${failed.length > 1 ? "those images" : "that image"} again.`,
          );
          onCreated();
          return;
        }
      }
      setImages([]);
      setDone(true);
      onCreated();
    } catch (e) {
      if (isStatus(e, 401)) {
        onUnauthorized();
        return;
      }
      // 400（填的内容不对，例如 Link）：照后端原句，自己改了再存；其余是系统问题，请告诉 Max。
      setError(
        isStatus(e, 400)
          ? describeTrelloError(e)
          : `Save failed: ${describeTrelloError(e)}. Please tell Max.`,
      );
    } finally {
      setBusy(null);
    }
  }

  const titleId = "trello-new-bug-title";
  const lock = created || !!busy;

  return (
    <Modal
      titleId={titleId}
      onDismiss={tryClose}
      panelClassName="max-h-[90vh] max-w-[min(560px,95vw)] overflow-y-auto p-7 !shadow-[0_20px_60px_rgba(0,0,0,0.2)] max-sm:max-h-[100dvh] max-sm:max-w-[100vw] max-sm:p-4"
      night
    >
      <div
        onPaste={(e) => {
          if (busy) return;
          const files = [...e.clipboardData.files];
          if (files.length) {
            e.preventDefault();
            addImages(files);
          }
        }}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2
            id={titleId}
            className="text-[16px] font-bold text-[#0f172a] night:text-white/90"
          >
            New Bug
          </h2>
          <button
            type="button"
            aria-label="Close"
            disabled={!!busy}
            onClick={tryClose}
            className="cursor-pointer border-0 bg-transparent text-[20px] text-[#1a1a1a] disabled:cursor-not-allowed night:text-white/45"
          >
            ✕
          </button>
        </div>
        {done ? (
          <>
            <p
              role="status"
              className="mt-3 text-center text-[13px] text-[#16a34a] night:text-emerald-300"
            >
              ✓ Bug saved to Trello (To do).
            </p>
            <div className="mt-5 flex justify-end">
              <button type="button" onClick={onClose} className={PLAIN}>
                Close
              </button>
            </div>
          </>
        ) : (
          <>
            <label className="mb-3 block">
              <span className={LABEL}>Description *</span>
              <textarea
                rows={4}
                className={cn(INPUT, "resize-y")}
                value={description}
                placeholder="What is wrong? The first line becomes the title."
                disabled={lock}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
            <label className="mb-3 block">
              <span className={LABEL}>What it should look like</span>
              <textarea
                rows={2}
                className={cn(INPUT, "resize-y")}
                value={shouldLook}
                disabled={lock}
                onChange={(e) => setShouldLook(e.target.value)}
              />
            </label>
            <label className="mb-3 block">
              <span className={LABEL}>Link</span>
              <textarea
                rows={2}
                className={cn(INPUT, "resize-y")}
                value={links}
                placeholder="One link per line"
                disabled={lock}
                onChange={(e) => setLinks(e.target.value)}
              />
            </label>
            <div className="mb-3">
              <span className={LABEL}>Images</span>
              <button
                type="button"
                disabled={!!busy}
                onClick={() => fileRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  addImages([...e.dataTransfer.files]);
                }}
                className={cn(
                  "w-full cursor-pointer rounded-[8px] border-2 border-dashed p-4 text-center text-[13px] text-[#1a1a1a] night:text-white/45",
                  dragging
                    ? "border-[#0f172a]"
                    : "border-[#e2e8f0] night:border-white/10",
                )}
              >
                🖼 Click, drag, or paste a screenshot (Ctrl+V)
              </button>
              <input
                ref={fileRef}
                type="file"
                multiple
                accept="image/*"
                aria-label="Images"
                className="hidden"
                onChange={(e) => {
                  addImages([...(e.target.files ?? [])]);
                  e.target.value = "";
                }}
              />
              {images.length ? (
                <div data-images className="mt-2 flex flex-wrap gap-1.5">
                  {images.map((f, i) => (
                    <span
                      key={i}
                      className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#e2e8f0] bg-[#f1f5f9] px-2.5 py-[3px] text-[12px] text-[#1a1a1a] night:border-white/10 night:bg-white/[.04] night:text-white/75"
                    >
                      🖼 {f.name || "Pasted image"}
                      {!busy ? (
                        <button
                          type="button"
                          aria-label={`Remove ${f.name || "image"}`}
                          onClick={() =>
                            setImages((cur) => cur.filter((_, j) => j !== i))
                          }
                          className="cursor-pointer text-[#64748b]"
                        >
                          ✕
                        </button>
                      ) : null}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
            <div className="grid grid-cols-2 items-end gap-3 max-sm:grid-cols-1">
              <label className="block">
                <span className={LABEL}>Workstream</span>
                <SelectMenu
                  aria-label="Workstream"
                  className={INPUT}
                  value={workstream}
                  options={[
                    { value: "", label: "— Select —" },
                    ...TRELLO_WORKSTREAMS.map((w) => ({ value: w, label: w })),
                  ]}
                  disabled={lock}
                  onChange={(next) => setWorkstream(next)}
                />
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 py-2 text-[13px] text-[#0f172a] night:text-white/90">
                <input
                  type="checkbox"
                  aria-label="Urgent"
                  checked={urgent}
                  disabled={lock}
                  onChange={(e) => setUrgent(e.target.checked)}
                  className="size-4 accent-[#dc2626]"
                />
                Urgent
              </label>
            </div>
            {askDiscard ? (
              <div
                role="alertdialog"
                aria-label="Discard this bug?"
                className="mt-4 rounded-[8px] border border-[#fde68a] bg-[#fef9c3] px-3 py-2.5 text-[13px] text-[#854d0e]"
              >
                {DISCARD_MESSAGE}
                <div className="mt-2 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setAskDiscard(false)}
                    className={PLAIN}
                  >
                    Keep editing
                  </button>
                  <button type="button" onClick={onClose} className={PLAIN}>
                    Discard
                  </button>
                </div>
              </div>
            ) : null}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-2.5">
              <span
                data-reporter
                className="text-[12px] text-[#64748b] night:text-white/45"
              >
                Reported by {reporter || "—"}
              </span>
              <span className="flex gap-2.5">
                <button
                  type="button"
                  onClick={tryClose}
                  disabled={!!busy}
                  className={PLAIN}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void save()}
                  disabled={!!busy}
                  className={SAVE}
                >
                  {busy ?? "Save"}
                </button>
              </span>
            </div>
            {error ? (
              <p
                role="alert"
                className="mt-3 text-center text-[13px] text-[#ef4444] night:text-red-300"
              >
                {error}
              </p>
            ) : null}
          </>
        )}
      </div>
    </Modal>
  );
}
