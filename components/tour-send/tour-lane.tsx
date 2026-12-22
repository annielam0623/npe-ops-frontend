"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  FORM_GROUP,
  FORM_HINT,
  FORM_ROW,
  INLINE_ERROR,
  inputClass,
  SEND_CARD,
  SEND_CARD_TITLE,
  sendButtonClass,
} from "@/components/tickets-send/legacy-ui";
import type { ActionResult } from "@/components/ui/action-result";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  APPLY_PAX_BLOCK,
  applyFailureMessage,
  type ApplyState,
} from "@/components/ui/upload-compare-panel";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  CSV_NO_FILE_MESSAGE,
  CSV_ONLY_ACCEPT,
  CSV_ONLY_MESSAGE,
  isCsvFile,
} from "@/lib/csv-only";
import { chunk, SEND_BATCH_SIZE } from "@/lib/send-batches";
import {
  applyTourUpload,
  previewTourManifest,
  sendTourGroup,
  startTourBatch,
} from "@/lib/tour-send-api";
import type {
  TourGuest,
  TourHeld,
  TourLane,
  TourSendResult,
  TourSendType,
  TourSkipped,
  TourTypeOption,
} from "@/types";

import {
  blockReasons,
  hasBadPax,
  filenameProblems,
  LANES,
  sendTypeShort,
  toGuest,
} from "./config";
import { type TourBatch, TourPreview } from "./tour-preview";
import { TourResults, type TourSendStop } from "./tour-results";
import { FileDropZone } from "@/components/ui/file-drop";
import { usePhoneInfo } from "@/components/ui/phone";
import { cn } from "@/lib/utils";
import { SelectMenu } from "@/components/ui/select-menu";

type Step =
  | { kind: "form" }
  | { kind: "preview"; batch: TourBatch }
  | {
      kind: "sending" | "done";
      batch: TourBatch;
      sendType: TourSendType;
      guests: TourGuest[];
      results: TourSendResult[];
      /** 页面自己留下的 + 服务端发前查重跳过的。 */
      skipped: TourSkipped[];
      /** 已经有结果的客人数（发了的 + 服务端跳过的）。 */
      processed: number;
      stop: TourSendStop | null;
      batchId: number | null;
    };

type Dialog =
  | { kind: "filename"; file: File; slug: boolean; date: boolean }
  | {
      kind: "confirm";
      guests: TourGuest[];
      held: TourHeld[];
      anyway: string[];
      /** 没勾、这次不发的单数。 */
      notTicked: number;
    }
  | null;

// 两块的输入框 focus 都是绿色（同一页的 .form-group 样式）。
const INPUT = inputClass("green");

/**
 * 发送页的一块（团确认 / Last Minute）：选团、日期、上传 → 预览（比对 / Apply）→ 分小批发送 → 结果。
 * 两块各自独立，同旧页面。
 */
export function TourLaneSection({
  lane,
  tourTypes,
  tourTypesError,
  onUnauthorized,
  onSendingChange,
  onSelectionChange,
  children,
}: {
  lane: TourLane;
  tourTypes: TourTypeOption[] | null;
  tourTypesError: string | null;
  onUnauthorized: () => void;
  /** 发送中（页面据此提醒别离开）。 */
  onSendingChange: (sending: boolean) => void;
  /** 团 + 日期变了（Regular 那一块的消息预览跟着它）。 */
  onSelectionChange?: (tourType: string, tourDate: string) => void;
  /** 表单下面的东西（消息预览、How to use），只在表单那一步显示。 */
  children?: React.ReactNode;
}) {
  const cfg = LANES[lane];
  const [tourType, setTourType] = useState("");
  const [tourDate, setTourDate] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [step, setStep] = useState<Step>({ kind: "form" });
  const [sendType, setSendType] = useState<TourSendType>("combined");
  const [sendAnyway, setSendAnyway] = useState<ReadonlySet<number>>(new Set());
  // 没发过、staff 取消勾选的行（按行号）；默认全勾。
  const [unpicked, setUnpicked] = useState<ReadonlySet<number>>(new Set());
  const [dialog, setDialog] = useState<Dialog>(null);
  const [apply, setApply] = useState<ApplyState>({ kind: "idle" });
  // 出错后回到预览页（照旧 send_tour.html，Annie 2026-10-20「改回」#2）：第 1 组被拒（400）= 确定没发，
  // 红字写在发送键旁、发送键可再点；其余（断线 / 服务器出错 / 后面几组被拒）= 可能已发，红框 + View this send，发送键保持禁用。
  const [sendError, setSendError] = useState("");
  const [maybeSent, setMaybeSent] = useState<{
    confirmed: number;
    batchId: number | null;
  } | null>(null);

  const sending = step.kind === "sending";
  useEffect(() => onSendingChange(sending), [sending, onSendingChange]);

  // 换了一批（重新上传 / Start Over）就加一：晚到的 Apply 结果对不上就丢掉，不盖回旧预览。
  const batchSeqRef = useRef(0);
  // 离开页面后不再发下一组（防线之二：离开提醒拦不住的跳转）。
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const option = tourTypes?.find((t) => t.key === tourType);
  const labelOf = useCallback(
    (key: string) => tourTypes?.find((t) => t.key === key)?.label ?? key,
    [tourTypes],
  );

  function pickType(v: string) {
    setTourType(v);
    onSelectionChange?.(v, tourDate);
  }
  function pickDate(v: string) {
    setTourDate(v);
    onSelectionChange?.(tourType, v);
  }

  function handleUpload() {
    setUploadError(null);
    if (!file) return setUploadError(CSV_NO_FILE_MESSAGE);
    if (!isCsvFile(file)) return setUploadError(CSV_ONLY_MESSAGE);
    if (!tourType) return setUploadError("Please select a tour type.");
    if (!tourDate) return setUploadError("Please select a tour date.");
    const p = filenameProblems(file.name, option, tourDate);
    if (p.slug || p.date) {
      setDialog({ kind: "filename", file, ...p });
      return;
    }
    void upload(file);
  }

  async function upload(manifest: File) {
    setUploading(true);
    try {
      const data = await previewTourManifest(
        manifest,
        tourType,
        tourDate,
        lane,
      );
      if (!data.rows.length) {
        setUploadError("No bookings found in this file.");
        return;
      }
      setSendAnyway(new Set());
      setUnpicked(new Set());
      setSendType("combined");
      setApply({ kind: "idle" });
      batchSeqRef.current += 1;
      setStep({
        kind: "preview",
        batch: {
          lane,
          tourType,
          tourLabel: labelOf(tourType),
          tourDate,
          fileName: manifest.name,
          rows: data.rows,
          previewAt: data.preview_at ?? "",
          conflicts: data.listed_twice_conflicts ?? [],
          warning: data.warning ?? "",
          compare: data.compare?.reupload
            ? { removed: data.compare.removed ?? [] }
            : null,
        },
      });
    } catch (error) {
      if (isStatus(error, 401)) onUnauthorized();
      else
        setUploadError(
          error instanceof TypeError
            ? "Network error. Please try again."
            : describeError(error),
        );
    } finally {
      setUploading(false);
    }
  }

  /** Apply：Added / Changed 存进系统，不发任何消息（同旧页面）。 */
  async function applyUpload(batch: TourBatch) {
    if (apply.kind === "saving") return;
    // Apply 只拦「人数算不出」（同旧页面；其余整批发不出去的原因只拦发送）。
    if (hasBadPax(batch.rows)) {
      setApply({ kind: "error", message: APPLY_PAX_BLOCK });
      return;
    }
    const toApply = batch.rows.filter(
      (r) => r.upload_status === "added" || r.upload_status === "changed",
    );
    if (!toApply.length) return;
    const seq = batchSeqRef.current;
    setApply({ kind: "saving" });
    try {
      const res = await applyTourUpload({
        tour_type: batch.tourType,
        tour_date: batch.tourDate,
        lane: cfg.applyLane,
        guests: toApply.map(toGuest),
      });
      if (seq !== batchSeqRef.current) return;
      // G446：接客时间要在订单页三选一的单后端没写（held_time）⇒ 这些行照旧是 Added / Changed，红字写明。
      const heldTime = new Set(
        (res.held_time ?? []).map((o) => String(o).trim()),
      );
      // 存好了：这些行现在和系统一样。已勾的 Send anyway 照旧（按行号，行没变）。
      const rows = batch.rows.map((r) =>
        toApply.includes(r) && !heldTime.has(String(r.order_number).trim())
          ? { ...r, upload_status: "unchanged" as const, changes: [] }
          : r,
      );
      setStep({ kind: "preview", batch: { ...batch, rows } });
      setApply(
        heldTime.size
          ? {
              kind: "error",
              message: `Not saved: ${[...heldTime].join(", ")}. The pickup time in Rezdy does not match Pickup Locations; choose a time on the order page, then Apply again. The other changes were saved (${res.updated} updated, ${res.added} added). Nothing was sent.`,
            }
          : {
              kind: "saved",
              message: `Saved: ${res.updated} updated, ${res.added} added. Nothing was sent.`,
            },
      );
    } catch (error) {
      if (isStatus(error, 401)) {
        onUnauthorized();
        return;
      }
      if (seq !== batchSeqRef.current) return;
      setApply({ kind: "error", message: applyFailureMessage(error) });
    }
  }

  function requestSend(batch: TourBatch) {
    // Apply 还在存：同一单两边同时写库会多出一行，等它存完再发。
    if (apply.kind === "saving") return;
    if (blockReasons(batch.rows, batch.conflicts).length) return;
    setSendError("");
    // 文件里第二次出现的同一单不发；已发过的只有勾了 Send anyway 才发（同旧页面）。
    // 没勾的（单选取消掉的）不发，也不算「跳过」。
    const chosen: TourBatch["rows"] = [];
    const held: TourHeld[] = [];
    let notTicked = 0;
    batch.rows.forEach((r, i) => {
      if (!r.listed_twice && !r.duplicate && unpicked.has(i)) notTicked += 1;
      else if (!r.listed_twice && (!r.duplicate || sendAnyway.has(i)))
        chosen.push(r);
      else
        held.push({
          order: r.order_number,
          order_number: r.order_number,
          name: r.name,
          message: r.listed_twice
            ? "Listed twice in this file"
            : "Already sent for this date and tour",
        });
    });
    setDialog({
      kind: "confirm",
      guests: chosen.map(toGuest),
      held,
      anyway: chosen
        .filter((r) => r.duplicate)
        .map((r) => String(r.order_number)),
      notTicked,
    });
  }

  /**
   * 先建一批（什么都不发，建不成就不发），再每 10 位一个请求依次发；任何一组出错就停，
   * 不自动重试、不让再点发送（那一组可能已经发出去了）。服务端发前拿锁再查重，所以重来也不会多发。
   */
  async function runSend(
    batch: TourBatch,
    guests: TourGuest[],
    held: TourHeld[],
    anyway: string[],
  ): Promise<ActionResult> {
    const type = sendType;
    let batchId: number;
    try {
      batchId = (
        await startTourBatch({
          lane,
          tour_type: batch.tourType,
          tour_date: batch.tourDate,
          send_type: type,
          file_rows: batch.rows.length,
          held,
        })
      ).batch_id;
    } catch (error) {
      if (isStatus(error, 401)) {
        onUnauthorized();
        return { status: "redirecting" };
      }
      return {
        status: "error",
        message:
          error instanceof TypeError
            ? "Could not reach the server. Nothing was sent. Please try again in a minute."
            : `Could not start the send: ${describeError(error)} Nothing was sent.`,
      };
    }
    // 回的不是批次号（例如代理回了一页 HTML）：不发，免得发出去却不在任何一批里。
    if (!Number.isInteger(batchId) || batchId <= 0) {
      return {
        status: "error",
        message:
          "Could not start the send: the server's reply was not understood. Nothing was sent. Please try again in a minute.",
      };
    }
    setDialog(null);
    setSendError("");
    setMaybeSent(null);

    const results: TourSendResult[] = [];
    const skipped: TourSkipped[] = [...held];
    let processed = 0;
    const snap = (stop: TourSendStop | null, kind: "sending" | "done") =>
      setStep({
        kind,
        batch,
        sendType: type,
        guests,
        results: [...results],
        skipped: [...skipped],
        processed,
        stop,
        batchId,
      });
    snap(null, "sending");

    for (const group of chunk(guests, SEND_BATCH_SIZE)) {
      // 页面已经离开：剩下的不发（没人看得到结果，回来重传还会再发一遍）。
      if (!mountedRef.current) return { status: "ok" };
      try {
        const res = await sendTourGroup(lane, {
          tour_type: batch.tourType,
          tour_date: batch.tourDate,
          send_type: type,
          guests: group,
          send_anyway: anyway,
          preview_at: batch.previewAt,
          batch_id: batchId,
        });
        // 2xx 却不是预期的格式：这一组发没发不知道，按「可能已发」停下。
        if (!Array.isArray(res?.results))
          throw new Error("The server's reply was not understood.");
        results.push(...res.results);
        skipped.push(...(res.skipped ?? []));
        processed += group.length;
        snap(null, "sending");
      } catch (error) {
        if (isStatus(error, 401)) {
          // 401 在进后端之前就被挡下了，这一组确定没发。
          snap({ reason: "Your login expired.", uncertain: [] }, "done");
          onUnauthorized();
          return { status: "ok" };
        }
        // 回到预览页（旧页面的样子）：只有第 1 组的 400（服务器在发第一条之前就拒了）算「确定没发」，
        // 红字写在发送键旁、发送键可再点；其余都是「可能已发」：红框 + View this send，发送键保持禁用。
        setStep({ kind: "preview", batch });
        if (processed === 0 && isStatus(error, 400)) {
          setSendError(describeError(error));
        } else {
          setMaybeSent({ confirmed: results.length, batchId });
        }
        return { status: "ok" };
      }
    }
    snap(null, "done");
    return { status: "ok" };
  }

  function reset() {
    batchSeqRef.current += 1;
    setSendError("");
    setMaybeSent(null);
    setApply({ kind: "idle" });
    setStep({ kind: "form" });
    setFile(null);
    setFileKey((k) => k + 1);
    setUploadError(null);
  }

  const closeDialog = useCallback(() => setDialog(null), []);
  // 手机上上传说明（和 Last Minute 那句红字）收进标题后的「i」（手机版规则）。
  const info = usePhoneInfo("About this upload", { onPaper: true });

  return (
    <div data-lane={lane}>
      {step.kind === "form" ? (
        <>
          <form
            noValidate
            aria-label={cfg.title}
            onSubmit={(e) => {
              e.preventDefault();
              handleUpload();
            }}
            className={SEND_CARD}
          >
            <h2 className={SEND_CARD_TITLE}>
              {cfg.title}
              {info.button}
            </h2>
            {lane === "last_minute" ? (
              <p
                className={cn(
                  "-mt-2 mb-3.5 text-[12px] font-semibold text-[#c0392b]",
                  info.hide,
                )}
              >
                For orders placed within the cancellation window, or after 6 PM
                the day before the tour — skip reconfirmation; send directly to
                lunch selection &amp; pickup details.
              </p>
            ) : null}
            <div className={FORM_ROW}>
              <label className={FORM_GROUP}>
                Tour Type
                <SelectMenu
                  value={String(tourType)}
                  options={[
                    {
                      value: "",
                      label: String(
                        tourTypes
                          ? "— Select tour type —"
                          : "Loading tour types…",
                      ),
                    },
                    ...(tourTypes ?? []).map((t) => ({
                      value: String(t.key),
                      label: String(t.label),
                    })),
                  ]}
                  disabled={!tourTypes}
                  onChange={(next) => pickType(next)}
                  className={INPUT}
                />
              </label>
              <label className={FORM_GROUP}>
                Tour Date
                <input
                  type="date"
                  value={tourDate}
                  onChange={(e) => pickDate(e.target.value)}
                  className={INPUT}
                />
              </label>
            </div>
            {tourTypesError ? (
              <p role="alert" className="mb-3.5 text-[12px] text-[#A32D2D]">
                Could not load the tour types: {tourTypesError} Reload the page
                to try again.
              </p>
            ) : null}
            <FileDropZone>
              <div className={FORM_ROW}>
                <label className={FORM_GROUP}>
                  Manifest (.csv)
                  <input
                    key={fileKey}
                    type="file"
                    accept={CSV_ONLY_ACCEPT}
                    onChange={(e) => {
                      const picked = e.target.files?.[0] ?? null;
                      setFile(picked);
                      setUploadError(
                        picked && !isCsvFile(picked) ? CSV_ONLY_MESSAGE : null,
                      );
                    }}
                    className={INPUT}
                  />
                </label>
                <span className="self-end pb-2 text-[11px] text-[#5b6472] max-sm:hidden">
                  Or drag the file here.
                </span>
              </div>
            </FileDropZone>
            <p className={cn(FORM_HINT, info.hide)}>
              Required columns: Order Number, First Name, Last Name, Email,
              Customer Phone, Pick-up Time, Pick-up Location
            </p>
            <button
              type="submit"
              disabled={uploading || !tourTypes}
              className={sendButtonClass(cfg.theme)}
            >
              {uploading
                ? "Uploading…"
                : lane === "last_minute"
                  ? "⚡ Upload & Preview"
                  : "📂 Upload & Preview"}
            </button>
            {uploadError ? (
              <span role="alert" className={INLINE_ERROR}>
                {uploadError}
              </span>
            ) : (
              <span className="ml-3 text-[11px] text-[#1a1a1a]">
                Nothing is sent at this step.
              </span>
            )}
          </form>
          {children}
        </>
      ) : null}

      {step.kind === "preview" ? (
        <TourPreview
          batch={step.batch}
          sendAnyway={sendAnyway}
          onSendAnywayChange={setSendAnyway}
          unpicked={unpicked}
          onUnpickedChange={setUnpicked}
          sendType={sendType}
          onSendTypeChange={setSendType}
          onSend={() => requestSend(step.batch)}
          sendDisabled={apply.kind === "saving"}
          sendError={sendError}
          maybeSent={maybeSent}
          onCancel={reset}
          apply={apply}
          onApply={() => void applyUpload(step.batch)}
        />
      ) : null}

      {step.kind === "sending" || step.kind === "done" ? (
        <TourResults
          lane={lane}
          sending={step.kind === "sending"}
          tourLabel={step.batch.tourLabel}
          tourDate={step.batch.tourDate}
          sendType={step.sendType}
          guests={step.guests}
          results={step.results}
          skipped={step.skipped}
          processed={step.processed}
          stop={step.stop}
          batchId={step.batchId}
          onStartOver={reset}
        />
      ) : null}

      {dialog?.kind === "filename" ? (
        <ConfirmDialog
          title="Filename mismatch"
          confirmLabel="Proceed anyway"
          busyLabel="Uploading…"
          onClose={closeDialog}
          onConfirm={async (): Promise<ActionResult> => {
            setDialog(null);
            void upload(dialog.file);
            return { status: "ok" };
          }}
        >
          {dialog.slug ? (
            <p>
              Tour selected: <b>{labelOf(tourType)}</b>
              {option?.file_slug ? (
                <>
                  {" "}
                  (file names usually contain <b>{option.file_slug}</b>)
                </>
              ) : null}
            </p>
          ) : null}
          {dialog.date ? (
            <p>
              Date selected: <b>{tourDate}</b>
            </p>
          ) : null}
          <p className="break-all">
            Filename: <b>{dialog.file.name}</b>
          </p>
          <p>
            Every guest in the file will get the message for the tour and date
            selected above.
          </p>
        </ConfirmDialog>
      ) : null}

      {dialog?.kind === "confirm" && step.kind === "preview" ? (
        <ConfirmDialog
          title={
            lane === "last_minute"
              ? "Send Last Minute?"
              : "Send tour confirmations?"
          }
          confirmLabel={`Send to ${dialog.guests.length} order${dialog.guests.length === 1 ? "" : "s"}`}
          busyLabel="Starting…"
          onClose={closeDialog}
          onConfirm={() =>
            runSend(step.batch, dialog.guests, dialog.held, dialog.anyway)
          }
        >
          <p>
            <b>{dialog.guests.length}</b> order
            {dialog.guests.length === 1 ? "" : "s"} will get the{" "}
            {lane === "last_minute" ? "Last Minute " : ""}
            <b>{step.batch.tourLabel}</b> message for{" "}
            <b>{step.batch.tourDate}</b> by <b>{sendTypeShort(sendType)}</b>.
          </p>
          {dialog.held.length > 0 ? (
            <p>
              {dialog.held.length} will be skipped (already sent or listed twice
              in this file).
            </p>
          ) : null}
          {dialog.anyway.length > 0 ? (
            <p>
              Send anyway: {dialog.anyway.join(", ")} will be sent once more.
              Sending again later does not send them a third time.
            </p>
          ) : null}
          {dialog.notTicked > 0 ? (
            <p>{dialog.notTicked} not ticked, not sent.</p>
          ) : null}
          <p>Messages go out to real guests and cannot be recalled.</p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
