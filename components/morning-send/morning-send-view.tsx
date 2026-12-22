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
  SendHowTo,
  SendPageHeader,
  sendButtonClass,
  TrackingButton,
} from "@/components/tickets-send/legacy-ui";
import type { ActionResult } from "@/components/ui/action-result";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { MessagePreviewPanel } from "@/components/ui/message-preview-panel";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  CSV_NO_FILE_MESSAGE,
  CSV_ONLY_ACCEPT,
  CSV_ONLY_MESSAGE,
  isCsvFile,
} from "@/lib/csv-only";
import {
  fetchMorningMessagePreview,
  previewMorningManifest,
  sendMorningBatch,
} from "@/lib/morning-send-api";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";
import { chunk, SEND_BATCH_SIZE } from "@/lib/send-batches";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import type {
  MorningManifestRow,
  MorningSendResult,
  MorningSendType,
} from "@/types";

import {
  MESSAGE_PREVIEW_TABS,
  MORNING_SEND_TYPE,
  sendTypeShort,
} from "./config";
import { MorningPreviewStep } from "./morning-preview";
import { MorningResults, type MorningSendStop } from "./morning-results";
import { FileDropZone } from "@/components/ui/file-drop";
import { usePhoneInfo } from "@/components/ui/phone";
import { confirmDateField, otherDayLabel, otherDayOf } from "@/lib/other-day";
import { cn } from "@/lib/utils";

interface Manifest {
  /** 发送时要把同一个文件再传给后端（后端按文件重新解析）。 */
  file: File;
  rows: MorningManifestRow[];
  /** 预览接口给的服务器时间，每一批原样带回（Send anyway 只认这一刻之前发出去的单）。 */
  previewAt: string;
  /** 转单客人不在名单里：被排除几位（G40）。 */
  farmOutLeftOut: number;
  /** 140（G311）：文件的团期（预览接口 file_date）；不是今天时点发送先弹红日期框。null = 读不出 / 旧后端，不弹。 */
  fileDate: string | null;
}

type Step =
  | { kind: "form" }
  | { kind: "preview"; manifest: Manifest }
  | {
      kind: "sending" | "done";
      manifest: Manifest;
      sendType: MorningSendType;
      orders: string[];
      results: MorningSendResult[];
      stop: MorningSendStop | null;
    };

/** 选中的单里人数算不出的（只有 Rezdy CSV 的行有 pax_ok）：有一个就整批不能发，同服务端只查要发的单（后端 2026-10-06）。 */
export function badPaxOrders(
  rows: readonly MorningManifestRow[],
  selected: ReadonlySet<string>,
): string[] {
  return [
    ...new Set(
      rows
        .filter((r) => r.pax_ok === false && selected.has(r.order_number))
        .map((r) => r.order_number || "?"),
    ),
  ];
}

/** 按文件顺序列出选中的订单号，去重。 */
function selectedInFileOrder(
  rows: readonly MorningManifestRow[],
  selected: ReadonlySet<string>,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const row of rows) {
    if (selected.has(row.order_number) && !seen.has(row.order_number)) {
      seen.add(row.order_number);
      out.push(row.order_number);
    }
  }
  return out;
}

export function MorningSendView() {
  // 手机上上传说明收进标题后的「i」（手机版规则）。
  const info = usePhoneInfo("About this upload", { onPaper: true });
  const [file, setFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const [step, setStep] = useState<Step>({ kind: "form" });
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  // 出错后回到预览页（照旧 send_morning.html，Annie 2026-10-20「改回」#2）：红字写在发送键旁，发送键恢复可点。
  // 旧页面一次请求发完整批；现在分小批，已经发出去的几批下次点 Send 会被服务端防重发跳过，不会重发。
  const [sendError, setSendError] = useState("");

  const redirectingRef = useRef(false);
  const redirectToLogin = useCallback(() => {
    if (!redirectingRef.current) {
      redirectingRef.current = true;
      window.location.href = buildLegacyLoginRedirectUrl(window.location.href);
    }
  }, []);

  // 离开页面后不再发下一批：剩下的批次留在后台发，staff 看不到结果、容易再传再发。
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // 发送中离开页面（关标签、刷新、点侧栏、浏览器后退）先问。
  useLeaveGuard(
    step.kind === "sending",
    "Messages are still being sent. Leave this page anyway? You will not see the results.",
  );

  async function handleUpload() {
    setUploadError(null);
    if (!file) {
      setUploadError(CSV_NO_FILE_MESSAGE);
      return;
    }
    if (!isCsvFile(file)) {
      setUploadError(CSV_ONLY_MESSAGE);
      return;
    }
    setUploading(true);
    try {
      const data = await previewMorningManifest(file);
      if (data.rows.length === 0) {
        const out = data.farm_out_excluded_count ?? 0;
        setUploadError(
          out > 0
            ? `All ${out} ${out === 1 ? "booking" : "bookings"} in this file ${out === 1 ? "is" : "are"} farmed out, so ${out === 1 ? "it gets" : "they get"} the farm out notice instead. Nothing to send here.`
            : "No bookings found in this file.",
        );
        return;
      }
      // 默认勾选 = 今天还没发过、车号没问题的全部；已发过的、车号无效的一个都不勾。
      setSelected(
        new Set(
          data.rows
            .filter((r) => !r.duplicate && !r.van_invalid)
            .map((r) => r.order_number),
        ),
      );
      setStep({
        kind: "preview",
        manifest: {
          file,
          rows: data.rows,
          previewAt: data.preview_at ?? "",
          farmOutLeftOut: data.farm_out_excluded_count ?? 0,
          fileDate: data.file_date ?? null,
        },
      });
    } catch (error) {
      if (isStatus(error, 401)) redirectToLogin();
      else setUploadError(describeError(error));
    } finally {
      setUploading(false);
    }
  }

  /** 分小批依次发送；任何一批出错就停，不自动重试（那一批可能已经发出去了）。 */
  async function runSend(
    manifest: Manifest,
    orders: string[],
    confirm: { confirm_date?: string } = {},
  ) {
    const type = MORNING_SEND_TYPE;
    setSendError("");
    const results: MorningSendResult[] = [];
    const base = { manifest, sendType: type, orders } as const;
    // 下面那块（今天发过）里勾中的 = Send anyway。
    const alreadySent = new Set(
      manifest.rows.filter((r) => r.duplicate).map((r) => r.order_number),
    );
    // 勾中的车号无效的单 = van_anyway（已发过又车号无效的，两个数组都要带）。
    const vanInvalid = new Set(
      manifest.rows.filter((r) => r.van_invalid).map((r) => r.order_number),
    );
    setStep({ kind: "sending", ...base, results: [], stop: null });

    for (const group of chunk(orders, SEND_BATCH_SIZE)) {
      if (!mountedRef.current) return;
      try {
        const response = await sendMorningBatch(manifest.file, group, {
          sendAnyway: group.filter((o) => alreadySent.has(o)),
          vanAnyway: group.filter((o) => vanInvalid.has(o)),
          previewAt: manifest.previewAt,
          confirmDate: confirm.confirm_date,
        });
        // 后端对文件里每一行都返回一条：没选中的是 skipped、没有 reason，不列；
        // 服务端查重跳过的（Already sent today / Listed twice in this file）带 reason，列出来。
        results.push(...response.results.filter((r) => !r.skipped || r.reason));
        setStep({
          kind: "sending",
          ...base,
          results: [...results],
          stop: null,
        });
      } catch (error) {
        if (isStatus(error, 401)) {
          setStep({
            kind: "done",
            ...base,
            results,
            stop: { reason: "Your login expired.", uncertain: [] },
          });
          redirectToLogin();
          return;
        }
        // 回到预览页：原因写在发送键旁，发送键可再点（旧页面：Network error: … / 服务端原话 / Server error N）。
        setStep({ kind: "preview", manifest });
        setSendError(
          error instanceof TypeError
            ? `Network error: ${error.message}`
            : describeError(error),
        );
        return;
      }
    }
    setStep({ kind: "done", ...base, results, stop: null });
  }

  function startOver() {
    setSendError("");
    setStep({ kind: "form" });
    setFile(null);
    setFileInputKey((k) => k + 1);
    setUploadError(null);
    setSelected(new Set());
  }

  const closeConfirm = useCallback(() => setConfirming(false), []);

  const pendingOrders =
    step.kind === "preview"
      ? selectedInFileOrder(step.manifest.rows, selected)
      : [];
  const resendCount =
    step.kind === "preview"
      ? step.manifest.rows.filter(
          (r) => r.duplicate && selected.has(r.order_number),
        ).length
      : 0;
  const vanCount =
    step.kind === "preview"
      ? new Set(
          step.manifest.rows
            .filter((r) => r.van_invalid && selected.has(r.order_number))
            .map((r) => r.order_number),
        ).size
      : 0;
  // 140：确认框里写哪天的提醒（文件日期不是今天时写那一天）。只在弹框开着时用，点发送那一刻再按 confirmDateField 算一次。
  const otherDay =
    step.kind === "preview" ? otherDayOf(step.manifest.fileDate) : null;

  return (
    <main data-phone-compact className="text-stone-800">
      <TrackingButton href="/morning-pickup/tracking" color="bg-[#185FA5]" />
      <SendPageHeader title="Morning Pickup — Send" />

      {step.kind === "form" ? (
        <>
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void handleUpload();
            }}
            className={SEND_CARD}
          >
            <h2 className={SEND_CARD_TITLE}>
              📋 Step 1 — Upload Manifest{info.button}
            </h2>
            <FileDropZone>
              <div className={FORM_ROW}>
                <label className={FORM_GROUP}>
                  Manifest (.csv)
                  <input
                    key={fileInputKey}
                    type="file"
                    accept={CSV_ONLY_ACCEPT}
                    onChange={(e) => {
                      const picked = e.target.files?.[0] ?? null;
                      setFile(picked);
                      setUploadError(
                        picked && !isCsvFile(picked) ? CSV_ONLY_MESSAGE : null,
                      );
                    }}
                    className={inputClass("blue")}
                  />
                </label>
                <span className="self-end pb-2 text-[11px] text-[#5b6472] max-sm:hidden">
                  Or drag the file here.
                </span>
              </div>
            </FileDropZone>
            <p className={cn(FORM_HINT, info.hide)}>
              Required columns: Order Number, Name, Phone, Pax, Pickup Time,
              Pickup Location, Agent, Driver, Bus#
            </p>
            <button
              type="submit"
              disabled={uploading}
              className={sendButtonClass("blue")}
            >
              {uploading ? "Uploading…" : "📂 Upload & Preview"}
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
          <MessagePreviewPanel
            tabs={MESSAGE_PREVIEW_TABS}
            loadKey="morning"
            load={fetchMorningMessagePreview}
            tone="blue"
          />
        </>
      ) : null}

      {/* 旧页面的 How to use 在表单外面：预览、结果时也一直在（在它们上面）。 */}
      <MorningHowToUse />

      {step.kind === "preview" ? (
        <MorningPreviewStep
          fileName={step.manifest.file.name}
          rows={step.manifest.rows}
          selected={selected}
          onSelectedChange={setSelected}
          badPax={badPaxOrders(step.manifest.rows, selected)}
          farmOutLeftOut={step.manifest.farmOutLeftOut}
          onSend={() => {
            setSendError("");
            setConfirming(true);
          }}
          sendError={sendError}
          onStartOver={startOver}
        />
      ) : null}

      {step.kind === "sending" || step.kind === "done" ? (
        <MorningResults
          sending={step.kind === "sending"}
          sendType={step.sendType}
          orders={step.orders}
          results={step.results}
          notSelected={
            step.manifest.rows.filter(
              (r) => !step.orders.includes(r.order_number),
            ).length
          }
          stop={step.stop}
          onStartOver={startOver}
        />
      ) : null}

      {confirming && step.kind === "preview" && pendingOrders.length > 0 ? (
        <ConfirmDialog
          title="Send morning pickup reminders?"
          confirmLabel={`Send to ${pendingOrders.length} order${pendingOrders.length === 1 ? "" : "s"}`}
          submit
          busyLabel="Starting…"
          onClose={closeConfirm}
          sendFor={
            step.manifest.fileDate
              ? {
                  date: step.manifest.fileDate,
                  what: `the morning pickup reminder to ${pendingOrders.length} order${pendingOrders.length === 1 ? "" : "s"}`,
                }
              : undefined
          }
          onConfirm={async (): Promise<ActionResult> => {
            const manifest = step.manifest;
            setConfirming(false);
            // 140：不是今天才带 confirm_date（staff 在红日期框点了 Yes 才走到这里）；点的那一刻算。
            void runSend(
              manifest,
              pendingOrders,
              manifest.fileDate ? confirmDateField(manifest.fileDate) : {},
            );
            return { status: "ok" };
          }}
        >
          <p>
            <b>{pendingOrders.length}</b> order
            {pendingOrders.length === 1 ? "" : "s"} will get{" "}
            {otherDay ? (
              <>
                the pickup reminder for <b>{otherDayLabel(otherDay)}</b>
              </>
            ) : (
              <>today&apos;s pickup reminder</>
            )}{" "}
            by <b>{sendTypeShort(MORNING_SEND_TYPE)}</b>.
          </p>
          {resendCount > 0 ? (
            <p className="font-medium text-[#A32D2D]">
              {resendCount} of them already got today&apos;s message and will
              get a second one.
            </p>
          ) : null}
          {vanCount > 0 ? (
            <p className="font-medium text-[#A32D2D]">
              {vanCount} of them {vanCount === 1 ? "has" : "have"} no valid
              Vehicle #. The message is sent, but the guest gets no tracking
              button.
            </p>
          ) : null}
          <p>Messages go out to real guests and cannot be recalled.</p>
        </ConfirmDialog>
      ) : null}
    </main>
  );
}

/** 文字照旧页面（后端 2026-10-06 版），按 ops 的实际按钮改写。 */
function MorningHowToUse() {
  return (
    <SendHowTo
      tone="blue"
      title="How to use — Morning Pickup Reminder"
      listClassName="mt-2"
      footerClassName="text-[#185FA5]"
      footer={
        <>
          ⚠️ Never delete or overwrite the header row in the file. This will
          break the upload and no reminders will be sent. ⚠️Error Handling
          Network Error: Usually caused by temporary network congestion. Wait
          1–2 minutes, refresh the page, then upload and send again. Internal
          Server Error: Stop sending immediately. Take a screenshot and notify
          Annie. Use alternative channels for urgent communications. Non-urgent
          orders should wait until the issue is resolved. Most system issues are
          fixed within 2 hours.
        </>
      }
    >
      <li>
        Export the manifest from Rezdy for today&apos;s tours as a .csv file.
        Only CSV files can be uploaded. It needs the columns below, including
        Driver and Bus#. You can also drag the file onto the Manifest box.
      </li>
      <li>
        Do not remove or rename any header row. The following columns must be
        present and spelled exactly:
        <div className="mt-1.5 mb-1 overflow-x-auto rounded-md border border-[#b5d4f4] bg-paper px-3 py-2 font-mono text-[11px] tracking-[0.2px] whitespace-nowrap text-[#185FA5]">
          Order Number &nbsp;·&nbsp; Name &nbsp;·&nbsp; Phone &nbsp;·&nbsp; Pax
          &nbsp;·&nbsp; Bus# &nbsp;·&nbsp; Driver &nbsp;·&nbsp; Pickup Time
          &nbsp;·&nbsp; Pickup Location &nbsp;·&nbsp; Agent
        </div>
        Missing or renamed columns will cause the upload to fail.
      </li>
      {/* 后端 2026-10-08 `f83d270` / `95e5606`（pickup-offset）：这一条和最后两条照旧页面改。 */}
      <li>
        Pickup Time: the system automatically subtracts 15 minutes from the
        Pickup Time before it is saved or sent to the guest.
      </li>
      <li>
        Click Upload &amp; Preview. Guests are grouped by pickup location for
        easy review.
      </li>
      <li>
        If a red box says the guest count was not found, nothing can be sent.
        Fix the quantity in Rezdy, download the file again and upload it.
      </li>
      <li>
        Use the location toggle buttons to select or deselect an entire pickup
        group at once.
      </li>
      <li>
        Use the Select all / Deselect all buttons to manage all rows, or check
        individual rows to include or exclude specific guests.
      </li>
      <li>
        Guests who already got today&apos;s message are listed separately in the{" "}
        <span className="rounded bg-[#1A3A5C] px-1.5 py-px text-[11px] font-semibold text-[#dbe6f2]">
          dark panel
        </span>{" "}
        below the list, and are never picked up by Select all or the location
        toggles. To send someone a second message, tick them there (Send
        anyway). Each tick sends one more message only.
      </li>
      <li>
        A red pill such as SMS failed in the dark panel means one way failed and
        the other got through (for example Email delivered). Decide case by case
        whether to send again.
      </li>
      <li>
        If both SMS and email failed earlier, the guest is not counted as sent.
        They stay in the main list, ticked, and Send tries again.
      </li>
      <li>
        Every reminder goes out by SMS and email. A guest with no email address
        gets the SMS only, and a guest with no phone number gets the email only.
      </li>
      <li>
        The file must be for today. If it is for another day, a box shows that
        date in red: click Yes, I need to send for that date only if you really
        mean to send for that day, or Cancel to send nothing.
      </li>
      <li>
        Click Send to Selected to send reminders only to checked guests. Guests
        who were already sent today show as Already sent today in the results
        and get nothing. If an order appears twice in the file with the same
        details, only the first row is sent; the other shows Listed twice in
        this file.
      </li>
      <li>
        If an order appears twice with different details (for example two
        different pickup times), neither row is sent for that order — it shows
        Listed twice in this file with different details. The rest of the file
        still sends normally. Reservations gets an email about the skipped order
        so it doesn&apos;t get missed; check the Order List and send that guest
        manually.
      </li>
      <li>
        If the preview is wider than the window, a scrollbar shows along the
        bottom of the window. Drag it to see the columns on the right without
        scrolling down to the end of the list.
      </li>
    </SendHowTo>
  );
}
