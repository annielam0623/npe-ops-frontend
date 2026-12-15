"use client";

import { useEffect, useRef, useState } from "react";

import { describeError, isStatus } from "@/lib/api-errors";
import { extractHotel } from "@/lib/pt-api";
import { cn } from "@/lib/utils";
import { ApiError } from "@/types";
import type { PtHotelExtract } from "@/types/pt";

import { PLAIN_BUTTON } from "./config";

/*
 * Library › Hotels「Fill from screenshot」（G83，Annie 2026-12-14 晚「动手」；
 * preview https://claude.ai/artifact/ThcgD1wWrdyoJyvRajMZ2Z 版本 1797303306-b3f8）。
 * 截图 / PDF ⇒ POST /api/pt/library/hotels/extract ⇒ 只填页面上的表单，staff 改完按 Save 才存。
 * 限制和报错原文照后端 app/services/pt_hotel_extract.py（MAX_* / ERR_* / check_files），页面先挡一遍、用同一句话。
 * 不查文件类型（iPhone 的 HEIC 浏览器常给不出类型，后端按内容判断）。
 */

const MAX_FILES = 5;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const ERR_TOO_MANY = `Upload at most ${MAX_FILES} files at a time.`;
const ERR_TOTAL =
  "These files are too large together (over 20 MB). Upload fewer or smaller files.";
const ERR_TOO_SLOW =
  "Reading took too long. Try again in a minute, or fill in by hand.";
const ACCEPT =
  ".jpg,.jpeg,.png,.webp,.heic,.heif,.pdf,image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf";

/** 同后端 _show：只留可打印字符、截到 80 个字。 */
function show(name: string): string {
  const s = [...(name || "file")]
    .filter((ch) => !/[\p{C}\p{Z}]/u.test(ch) || ch === " ")
    .join("");
  return s.length > 80 ? `${s.slice(0, 80)}…` : s;
}

const mb1 = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

function sizeLabel(bytes: number): string {
  if (bytes < 102400) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return mb1(bytes);
}

/** 同后端 check_files 的顺序和原话（没选文件时 Read 键本来就灰着）。 */
export function precheck(files: File[]): string | null {
  if (!files.length) return null;
  if (files.length > MAX_FILES) return ERR_TOO_MANY;
  let total = 0;
  for (const f of files) {
    if (!f.size) return `“${show(f.name)}” is empty.`;
    if (f.size > MAX_FILE_BYTES)
      return `“${show(f.name)}” is ${mb1(f.size)}. Each file can be up to 10 MB — take a smaller screenshot.`;
    total += f.size;
  }
  return total > MAX_TOTAL_BYTES ? ERR_TOTAL : null;
}

export function HotelFill({
  filledLine,
  onBusy,
  onFill,
  onUnauthorized,
}: {
  /** 填过以后按钮旁那一行（没填过 = null，显示说明）。 */
  filledLine: string | null;
  onBusy: (busy: boolean) => void;
  onFill: (r: PtHotelExtract) => void;
  onUnauthorized: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  // 读的时候关掉表单（Cancel / 换一条）：中止请求，不往已经关掉的表单里填。
  useEffect(() => () => abortRef.current?.abort(), []);

  const pre = precheck(files);
  const shownErr = pre ?? err;

  function add(list: Iterable<File>) {
    setErr(null);
    setFiles((x) => [...x, ...list]);
  }

  function close() {
    setOpen(false);
    setFiles([]);
    setErr(null);
  }

  async function read() {
    if (!files.length || pre || busy) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);
    onBusy(true);
    setErr(null);
    try {
      const r = await extractHotel(files, ctrl.signal);
      if (ctrl.signal.aborted) return;
      onFill(r);
      close();
    } catch (error) {
      if (ctrl.signal.aborted) return;
      if (error instanceof DOMException && error.name === "TimeoutError")
        setErr(ERR_TOO_SLOW);
      else if (isStatus(error, 401)) onUnauthorized();
      else if (
        error instanceof ApiError &&
        (error.status === 400 || error.status === 503)
      )
        setErr(describeError(error));
      else setErr(`Could not read: ${describeError(error)}`);
    } finally {
      if (!ctrl.signal.aborted) {
        setBusy(false);
        onBusy(false);
      }
      if (abortRef.current === ctrl) abortRef.current = null;
    }
  }

  return (
    <div
      className="mb-3 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b border-white/[.07] pb-3"
      data-pt-fill
    >
      <button
        type="button"
        className={PLAIN_BUTTON}
        disabled={open}
        onClick={() => setOpen(true)}
        data-pt-fill-open
      >
        Fill from screenshot
      </button>
      {open ? null : filledLine ? (
        <span
          className="text-[12.5px] text-white/80"
          role="status"
          data-pt-fill-done
        >
          {filledLine}
        </span>
      ) : (
        <span className="text-[12px] text-white/55 max-sm:hidden">
          Screenshots or a PDF of the hotel&apos;s page. The boxes below are
          filled in for you to check, then Save.
        </span>
      )}
      {open ? (
        <div className="mt-1 w-full" data-pt-fill-panel>
          <button
            type="button"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              if (!busy) setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              if (!busy) add(e.dataTransfer.files);
            }}
            className={cn(
              "w-full rounded-[8px] border-2 border-dashed p-4 text-center text-[13px] max-sm:p-3 disabled:cursor-not-allowed disabled:opacity-50",
              dragging
                ? "border-[#7dd3fc] text-[#7dd3fc]"
                : "border-white/[.18] text-white/60",
            )}
            data-pt-fill-drop
          >
            <span className="max-sm:hidden">Click or drag screenshots here</span>
            <span className="sm:hidden">Tap to choose files</span>
          </button>
          <input
            ref={fileRef}
            type="file"
            multiple
            accept={ACCEPT}
            aria-label="Screenshots or PDF"
            className="hidden"
            data-pt-fill-input
            onChange={(e) => {
              add([...(e.target.files ?? [])]);
              e.target.value = "";
            }}
          />
          <div className="mt-1.5 text-[12px] text-white/55">
            JPG, PNG, WebP, HEIC or PDF (up to 10 pages) · up to 5 files · 10
            MB each, 20 MB in all
          </div>
          {files.length ? (
            <div
              className={cn("mt-2 flex flex-wrap gap-1.5", busy && "opacity-60")}
              data-pt-fill-chips
            >
              {files.map((f, i) => (
                <span
                  key={`${i}-${f.name}`}
                  className="inline-flex items-center gap-1.5 rounded-[6px] border border-white/10 bg-white/[.04] py-[3px] pr-1.5 pl-2.5 text-[12px] text-white/75"
                  data-pt-fill-chip
                >
                  📄 {f.name}{" "}
                  <span className="text-white/45">{sizeLabel(f.size)}</span>
                  {busy ? null : (
                    <button
                      type="button"
                      aria-label="Remove file"
                      className="inline-grid h-[18px] w-[18px] place-items-center rounded-full bg-black/40 text-[12px] hover:bg-black/60"
                      onClick={() => {
                        setErr(null);
                        setFiles((x) => x.filter((_, j) => j !== i));
                      }}
                      data-pt-fill-remove
                    >
                      ×
                    </button>
                  )}
                </span>
              ))}
            </div>
          ) : null}
          {shownErr && !busy ? (
            <p
              role="alert"
              className="mt-2 text-[12.5px] font-semibold text-[#f87171]"
              data-pt-fill-err
            >
              {shownErr}
            </p>
          ) : null}
          <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
            {busy ? (
              <>
                <button
                  type="button"
                  className={PLAIN_BUTTON}
                  disabled
                  data-pt-fill-read
                >
                  <span className="mr-1.5 inline-block h-3 w-3 animate-spin rounded-full border-2 border-white/25 border-t-white align-[-2px] motion-reduce:animate-none" />
                  Reading…
                </button>
                <span className="text-[12px] text-white/55">
                  This can take up to 2 minutes. Keep this page open.
                </span>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className={PLAIN_BUTTON}
                  disabled={!files.length || !!pre}
                  onClick={read}
                  data-pt-fill-read
                >
                  {`Read ${files.length} ${files.length === 1 ? "file" : "files"}`}
                </button>
                <button
                  type="button"
                  className={PLAIN_BUTTON}
                  onClick={close}
                  data-pt-fill-cancel
                >
                  Cancel
                </button>
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
