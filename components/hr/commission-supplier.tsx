"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FileDropZone } from "@/components/ui/file-drop";
import { Modal } from "@/components/ui/modal";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  deleteSupplierFile,
  fetchSupplierFiles,
  rereadSupplierFile,
  supplierFileUrl,
  uploadSupplierFile,
  type CommissionRange,
  type SupplierFile,
} from "@/lib/commission-api";

import { LINK, SAVE_BTN, ST_GREEN, ST_RED, WHITE_BTN } from "./payroll-ui";

/*
 * Commission entries 卡里表上面的「Supplier files」一条（preview v2.7 第 3 节，Annie 2026-12-26
 * 「上传supplie数据就是在staff输入和调整数据那一页」）。员工和 Admin 都能传、看、删。
 * 选了就传、传完就存（同 DOR Lunch 收据上传），所以上传键是蓝色。后端合同：4d hr-commission-supplier-2026-12-26 第 2 节。
 * read_status：read（绿字几行）/ error（红字 + Read again）/ waiting（存好了、还没读：读 supplier 表要等 Annie 的样本，
 * 灰字照后端那句）。后端还没上线：列表回 404 ⇒ onAvailable(false)，整条不出。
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

export function SupplierFiles({
  range,
  onUnauthorized,
  onAvailable,
  onChanged,
}: {
  range: CommissionRange;
  onUnauthorized: () => void;
  onAvailable: (ok: boolean) => void;
  /** 传 / 删 / 读完 ⇒ 页面重拉对比。 */
  onChanged: () => void;
}) {
  const [files, setFiles] = useState<SupplierFile[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: number; errors: string[] } | null>(
    null,
  );
  const [menu, setMenu] = useState<number | null>(null);
  const [removing, setRemoving] = useState<SupplierFile | null>(null);
  const [viewing, setViewing] = useState<SupplierFile | null>(null);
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

  useEffect(() => {
    const c = new AbortController();
    setFiles(null);
    setResult(null);
    void load(c.signal);
    return () => c.abort();
  }, [load]);

  async function upload(list: File[]) {
    if (!list.length || busy) return;
    setBusy(true);
    setResult(null);
    let ok = 0;
    const errors: string[] = [];
    for (const f of list) {
      if (f.size > MAX_BYTES) {
        errors.push(`${f.name}: File is too large (max 10 MB).`);
        continue;
      }
      try {
        await uploadSupplierFile(f, range.from, note);
        ok += 1;
      } catch (e) {
        if (isStatus(e, 401)) {
          onUnauthorized();
          return;
        }
        errors.push(`${f.name}: ${describeError(e)}`);
      }
    }
    setBusy(false);
    setResult({ ok, errors });
    if (ok) setNote("");
    await load();
    onChanged();
  }

  async function reread(f: SupplierFile) {
    setRereading((cur) => new Set([...cur, f.id]));
    try {
      const nf = await rereadSupplierFile(f.id);
      setFiles((cur) => cur?.map((x) => (x.id === f.id ? nf : x)) ?? cur);
      onChangedRef.current();
    } catch (e) {
      if (isStatus(e, 401)) return onUnauthorized();
      setFiles((cur) =>
        cur?.map((x) =>
          x.id === f.id
            ? { ...x, read_status: "error", read_error: describeError(e) }
            : x,
        ) ?? cur,
      );
    } finally {
      setRereading((cur) => new Set([...cur].filter((x) => x !== f.id)));
    }
  }

  if (files === null && !loadError) return null;

  return (
    <div className="px-4 pt-3" data-supplier-files>
      <FileDropZone
        multiple
        accept={ACCEPT}
        disabled={busy}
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
                className="relative inline-flex max-w-full items-center gap-1.5 rounded-md border border-[#cbd2dc] bg-white px-2 py-[3px]"
              >
                <span className="max-w-[220px] truncate" title={f.file_name}>
                  {f.file_name}
                </span>
                <span>·</span>
                {rereading.has(f.id) ? (
                  <span className="text-[#4b5563]">Reading…</span>
                ) : f.read_status === "waiting" ? (
                  <span className="text-[#4b5563]">
                    {f.read_error || "Saved. Not read yet."}
                  </span>
                ) : f.read_status === "read" ? (
                  <span className="font-semibold text-[#1e6b43]">
                    {f.lines} {f.lines === 1 ? "line" : "lines"}
                  </span>
                ) : (
                  <>
                    <span className="font-semibold text-[#b3261e]">
                      {f.read_error || "Could not read this file."}
                    </span>
                    <button
                      type="button"
                      className={LINK}
                      onClick={() => void reread(f)}
                    >
                      Read again
                    </button>
                  </>
                )}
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
              disabled={busy}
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
          Drop Excel, CSV, PDF or photos here (up to 10 MB each). They are saved
          and read right away, then matched to the rows below.
        </p>
        {loadError ? <p className={`mt-1 ${ST_RED}`}>{loadError}</p> : null}
        {result ? (
          <p className="mt-1 flex flex-wrap gap-x-3">
            {result.ok ? (
              <span className={ST_GREEN}>
                {result.ok} {result.ok === 1 ? "file" : "files"} uploaded.
              </span>
            ) : null}
            {result.errors.map((m) => (
              <span key={m} className={ST_RED}>
                {m}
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
