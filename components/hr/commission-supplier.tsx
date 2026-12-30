"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FileDropZone } from "@/components/ui/file-drop";
import { Modal } from "@/components/ui/modal";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  deleteSupplierFile,
  fetchSupplierFiles,
  noAnswer,
  rereadSupplierFile,
  supplierFileUrl,
  uploadSupplierFile,
  type CommissionAddon,
  type CommissionRange,
  type SupplierFile,
} from "@/lib/commission-api";

import { fmtUs } from "./commission-addons";
import { SupplierLines, totalsText } from "./commission-supplier-lines";
import {
  LINK,
  SAVE_BTN,
  ST_DIM,
  ST_GREEN,
  ST_RED,
  WHITE_BTN,
} from "./payroll-ui";

/*
 * Commission entries 卡里表上面的「Supplier files」一条（preview v2.7 第 3 节，Annie 2026-12-26
 * 「上传supplie数据就是在staff输入和调整数据那一页」）。员工和 Admin 都能传、看、删。
 * 选了就传、传完就存（同 DOR Lunch 收据上传），所以上传键是蓝色。后端合同：4d hr-commission-supplier-2026-12-26 第 2 节。
 * G480（preview g480-papillon，Annie 2026-12-30「动手」）：Papillon 的 PDF / 照片存好后接着读（最多 65 秒，页面等 90 秒），
 * read_status：read（绿字几行几人多少钱，点开能看能改）/ error（红字 + Read again，文件已经存了）/
 * waiting（Excel、CSV 只存不读；或上传断线，可以 Read again）。没等到回音 ⇒ 重拉列表看文件在不在，不自动重传。
 * 旧后端没有 readable / totals ⇒ 照旧样子。列表回 404 ⇒ onAvailable(false)，整条不出。
 */

const ACCEPT =
  ".xlsx,.xls,.csv,.pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,image/*,application/pdf";
const MAX_BYTES = 10 * 1024 * 1024;
/** 照片 / PDF 能在页面里看（后端 inline）；heic 浏览器看不了，后端回 inline false ⇒ 下载。 */
function kind(f: SupplierFile): "image" | "pdf" | "other" {
  const inline = f.inline ?? true;
  if (inline && f.content_type.startsWith("image/") && !/heic|heif/i.test(f.content_type)) return "image";
  if (inline && f.content_type === "application/pdf") return "pdf";
  return "other";
}

/**
 * 「No Papillon statement was found…」这一句：读对了，只是传错了图，要紧的是看一眼图，所以结尾的「; you can press Read again.」
 * 不显示，后面接 View（Annie 2026-12-30）。库里存的原句不变；认开头那半句，后端改了结尾也照样出 View，整句换了就原样显示。
 */
const NOT_FOUND = "No Papillon statement was found in this file.";
const READ_AGAIN_TAIL = /; you can press Read again\.$/;

const isTableFile = (name: string) => /\.(xlsx?|csv)$/i.test(name);

export function SupplierFiles({
  range,
  addons,
  onUnauthorized,
  onAvailable,
  onChanged,
}: {
  range: CommissionRange;
  addons: CommissionAddon[];
  onUnauthorized: () => void;
  onAvailable: (ok: boolean) => void;
  /** 传 / 删 / 读完 ⇒ 页面重拉对比。 */
  onChanged: () => void;
}) {
  const [files, setFiles] = useState<SupplierFile[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  /** 正在传的文件名；null = 没在传。 */
  const [busy, setBusy] = useState<string | null>(null);
  /** otherWeek = 传的时候人已经换到别的周 ⇒ 写明是哪一周的。 */
  const [result, setResult] = useState<{
    ok: number;
    errors: string[];
    otherWeek: string | null;
  } | null>(null);
  const [menu, setMenu] = useState<number | null>(null);
  const [removing, setRemoving] = useState<SupplierFile | null>(null);
  const [viewing, setViewing] = useState<SupplierFile | null>(null);
  const [opened, setOpened] = useState<SupplierFile | null>(null);
  /** Read again 没成（正在读 / 有人改过…）：那个文件旁的红字，文件原来的状态不变。 */
  const [readMsgs, setReadMsgs] = useState<Record<number, string>>({});
  /** 正在 Read again 的文件。 */
  const [rereading, setRereading] = useState<Set<number>>(new Set());
  const viewTitle = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;

  const load = useCallback(
    (signal?: AbortSignal) =>
      fetchSupplierFiles(range, signal)
        .then((r) => {
          setFiles(r.files);
          setLoadError(null);
          onAvailable(true);
        })
        .catch((e) => {
          if (signal?.aborted) return;
          if (isStatus(e, 401)) onUnauthorized();
          else if (isStatus(e, 404)) onAvailable(false);
          else setLoadError(describeError(e));
        }),
    [range, onAvailable, onUnauthorized],
  );

  // 传 / 读要等一分钟，回来时人可能已经换了周：一律重拉现在这一周的，不把旧的那一周画上来
  const loadRef = useRef(load);
  loadRef.current = load;
  const rangeRef = useRef(range);
  rangeRef.current = range;

  useEffect(() => {
    const c = new AbortController();
    setFiles(null);
    setResult(null);
    setReadMsgs({});
    setOpened(null);
    void load(c.signal);
    return () => c.abort();
  }, [load]);

  async function upload(list: File[]) {
    if (!list.length || busy) return;
    const week = range;
    const known = new Set((files ?? []).map((f) => f.id));
    setBusy(list[0].name);
    setResult(null);
    let ok = 0;
    const errors: string[] = [];
    for (const f of list) {
      if (f.size > MAX_BYTES) {
        errors.push(`${f.name}: File is too large (max 10 MB).`);
        continue;
      }
      setBusy(f.name);
      try {
        known.add((await uploadSupplierFile(f, week.from, note)).id);
        ok += 1;
      } catch (e) {
        if (isStatus(e, 401)) {
          onUnauthorized();
          return;
        }
        if (!noAnswer(e)) {
          // 后端的句子有的已经以文件名开头，不写两遍
          const m = describeError(e);
          errors.push(m.startsWith(`${f.name}:`) ? m : `${f.name}: ${m}`);
          continue;
        }
        // 没等到回音：文件可能已经存上了，看列表里有没有
        try {
          const now = (await fetchSupplierFiles(week)).files;
          const saved = now.find((x) => x.file_name === f.name && !known.has(x.id));
          if (saved) {
            known.add(saved.id);
            ok += 1;
          } else
            errors.push(
              `${f.name}: not uploaded. Check your connection and try again.`,
            );
        } catch {
          errors.push(
            `${f.name}: no answer from the system, so it may or may not be uploaded. Reload the page and check the list before you try again.`,
          );
        }
      }
    }
    setBusy(null);
    const moved = rangeRef.current.from !== week.from || rangeRef.current.to !== week.to;
    setResult({ ok, errors, otherWeek: moved ? week.from : null });
    if (ok) setNote("");
    await loadRef.current();
    onChangedRef.current();
  }

  async function reread(f: SupplierFile) {
    setRereading((cur) => new Set([...cur, f.id]));
    setReadMsgs((cur) => ({ ...cur, [f.id]: "" }));
    try {
      const nf = await rereadSupplierFile(f.id);
      setFiles((cur) => cur?.map((x) => (x.id === f.id ? nf : x)) ?? cur);
      onChangedRef.current();
    } catch (e) {
      if (isStatus(e, 401)) return onUnauthorized();
      const m = noAnswer(e)
        ? "No answer yet. Wait a minute, then reload the page."
        : describeError(e);
      setReadMsgs((cur) => ({ ...cur, [f.id]: m }));
      await loadRef.current();
      onChangedRef.current();
    } finally {
      setRereading((cur) => new Set([...cur].filter((x) => x !== f.id)));
    }
  }

  /** 看原件：图片开弹框，PDF 开新标签页，浏览器看不了的（HEIC）下载。 */
  function viewLink(f: SupplierFile) {
    const k = kind(f);
    if (k === "image")
      return (
        <button type="button" className={LINK} onClick={() => setViewing(f)}>
          View
        </button>
      );
    return (
      <a
        // 手机上按钮统一变大（globals.css [data-phone-compact]），链接跟旁边的 Read again 一样大
        className={`${LINK} max-sm:px-[10px] max-sm:py-[3px] max-sm:text-[13px]`}
        href={supplierFileUrl(f.id)}
        target={k === "pdf" ? "_blank" : undefined}
        rel="noreferrer"
        download={k === "other" ? f.file_name : undefined}
      >
        {k === "pdf" ? "View" : "Download"}
      </a>
    );
  }

  if (files === null && !loadError) return null;

  return (
    <div className="px-4 pt-3" data-supplier-files>
      <FileDropZone
        multiple
        accept={ACCEPT}
        disabled={busy !== null}
        onFiles={(fs) => void upload(fs)}
        className="rounded-lg border border-[#e1e5ea] bg-[#f9fafb] px-3 py-2 text-[12px] text-[#374151]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <b className="text-[12.5px] text-[#1a1a1a]">
              Supplier files ({files?.length ?? 0})
            </b>
            {(files ?? []).map((f) => (
              <span
                key={f.id}
                data-supplier-file={f.id}
                className="relative inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-md border border-[#cbd2dc] bg-white px-2 py-[3px]"
              >
                <span className="max-w-[220px] truncate" title={f.file_name}>
                  {f.file_name}
                </span>
                <span>·</span>
                {rereading.has(f.id) ? (
                  <span className="text-[#4b5563]">Reading…</span>
                ) : f.read_status === "waiting" ? (
                  <>
                    <span className="text-[#4b5563]">
                      {f.readable === false
                        ? "Saved. Only Papillon PDFs and photos can be read for now."
                        : f.read_error || "Saved. Not read yet."}
                    </span>
                    {f.readable ? (
                      <button
                        type="button"
                        className={LINK}
                        onClick={() => void reread(f)}
                      >
                        Read again
                      </button>
                    ) : null}
                  </>
                ) : f.read_status === "read" ? (
                  <>
                    {f.totals ? (
                      <button
                        type="button"
                        className="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-[#1e6b43] underline"
                        onClick={() => setOpened(f)}
                      >
                        {totalsText(f)}
                      </button>
                    ) : (
                      <span className="font-semibold text-[#1e6b43]">
                        {totalsText(f)}
                      </span>
                    )}
                    {f.notice ? (
                      <span className="font-semibold text-[#b45309]">
                        {f.notice}
                      </span>
                    ) : null}
                  </>
                ) : (
                  <>
                    <span className="font-semibold text-[#b3261e]">
                      {f.read_error?.startsWith(NOT_FOUND)
                        ? f.read_error.replace(READ_AGAIN_TAIL, ".")
                        : f.read_error || "Could not read this file."}
                    </span>
                    {f.read_error?.startsWith(NOT_FOUND) ? viewLink(f) : null}
                    <button
                      type="button"
                      className={LINK}
                      onClick={() => void reread(f)}
                    >
                      Read again
                    </button>
                  </>
                )}
                {readMsgs[f.id] ? (
                  <span className="font-semibold text-[#b3261e]">
                    {readMsgs[f.id]}
                  </span>
                ) : null}
                <button
                  type="button"
                  aria-label={`More for ${f.file_name}`}
                  className="cursor-pointer border-0 bg-transparent px-1 text-[13px] text-[#374151]"
                  onClick={() => setMenu(menu === f.id ? null : f.id)}
                >
                  ⋯
                </button>
                {menu === f.id ? (
                  <span className="absolute top-full right-0 z-20 mt-1 flex min-w-[120px] flex-col rounded-md border border-[#cbd2dc] bg-white py-1 shadow-md">
                    {kind(f) === "image" ? (
                      <button
                        type="button"
                        className="cursor-pointer px-3 py-1 text-left hover:bg-[#f1f3f6]"
                        onClick={() => {
                          setMenu(null);
                          setViewing(f);
                        }}
                      >
                        View
                      </button>
                    ) : null}
                    <a
                      className="px-3 py-1 text-left text-[#1a1a1a] no-underline hover:bg-[#f1f3f6]"
                      href={supplierFileUrl(f.id)}
                      target={kind(f) === "pdf" ? "_blank" : undefined}
                      rel="noreferrer"
                      download={kind(f) === "other" ? f.file_name : undefined}
                      onClick={() => setMenu(null)}
                    >
                      {kind(f) === "pdf" ? "Open" : "Download"}
                    </a>
                    {f.read_status === "read" && f.totals && !f.edited && !rereading.has(f.id) ? (
                      <button
                        type="button"
                        className="cursor-pointer px-3 py-1 text-left hover:bg-[#f1f3f6]"
                        onClick={() => {
                          setMenu(null);
                          void reread(f);
                        }}
                      >
                        Read again
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="cursor-pointer px-3 py-1 text-left text-[#b3261e] hover:bg-[#fdeceb]"
                      onClick={() => {
                        setMenu(null);
                        setRemoving(f);
                      }}
                    >
                      Remove
                    </button>
                  </span>
                ) : null}
              </span>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={200}
              placeholder="Note (optional)"
              aria-label="Note for the files you upload"
              className="w-[180px] rounded-md border border-[#cbd2dc] bg-white px-2 py-[5px] text-[12.5px] text-[#1a1a1a] max-sm:w-full"
            />
            <button
              type="button"
              className={SAVE_BTN}
              disabled={busy !== null}
              onClick={() => inputRef.current?.click()}
            >
              {busy ? "Uploading…" : "↑ Upload supplier files"}
            </button>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept={ACCEPT}
              className="hidden"
              onChange={(e) => {
                const list = Array.from(e.target.files ?? []);
                e.target.value = "";
                void upload(list);
              }}
            />
          </div>
        </div>
        <p className="mt-1.5 text-[11.5px] text-[#4b5563] max-sm:hidden">
          Drop files here (up to 10 MB each). Papillon statements (PDF or photo)
          are saved, then read and matched to the rows below; this can take
          about a minute. Other files are saved only.
        </p>
        {busy ? (
          <p className={`mt-1 ${ST_DIM}`}>
            {isTableFile(busy)
              ? `Uploading ${busy}…`
              : `Uploading and reading ${busy}… This can take about a minute. Keep this page open.`}
          </p>
        ) : null}
        {loadError ? <p className={`mt-1 ${ST_RED}`}>{loadError}</p> : null}
        {result ? (
          <p className="mt-1 flex flex-wrap gap-x-3">
            {result.ok ? (
              <span className={ST_GREEN}>
                {result.ok} {result.ok === 1 ? "file" : "files"} uploaded
                {result.otherWeek ? ` to the week of ${fmtUs(result.otherWeek)}` : ""}.
              </span>
            ) : null}
            {result.errors.map((m) => (
              <span key={m} className={ST_RED}>
                {m}
                {result.otherWeek ? ` (week of ${fmtUs(result.otherWeek)})` : ""}
              </span>
            ))}
          </p>
        ) : null}
      </FileDropZone>

      {removing ? (
        <ConfirmDialog
          title="Remove this file?"
          confirmLabel="Remove"
          busyLabel="Removing…"
          danger
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            try {
              await deleteSupplierFile(removing.id);
              setRemoving(null);
              await load();
              onChanged();
              return { status: "ok" };
            } catch (e) {
              if (isStatus(e, 401)) {
                onUnauthorized();
                return { status: "redirecting" };
              }
              return { status: "error", message: describeError(e) };
            }
          }}
        >
          {removing.file_name} will be removed for everyone. Its lines leave the
          supplier check.
        </ConfirmDialog>
      ) : null}

      {opened ? (
        <SupplierLines
          file={opened}
          addons={addons}
          onClose={() => setOpened(null)}
          onSaved={() => {
            void load();
            onChanged();
          }}
          onUnauthorized={onUnauthorized}
        />
      ) : null}

      {viewing ? (
        <Modal
          titleId={viewTitle}
          onDismiss={() => setViewing(null)}
          panelClassName="max-h-[90vh] w-full max-w-4xl overflow-auto rounded-xl bg-white p-4 text-[#1a1a1a]"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <b id={viewTitle} className="truncate text-[13px]">
              {viewing.file_name}
            </b>
            <button
              type="button"
              className={WHITE_BTN}
              onClick={() => setViewing(null)}
            >
              Close
            </button>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element -- 后端给的原图，不走 next/image */}
          <img
            src={supplierFileUrl(viewing.id)}
            alt={viewing.file_name}
            className="mx-auto max-h-[78vh] max-w-full"
          />
        </Modal>
      ) : null}
    </div>
  );
}
