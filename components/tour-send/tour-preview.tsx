import {
  DARK_BUTTON,
  DUP_BADGE,
  MaybeSentBox,
  PREVIEW_CARD,
  previewHeaderClass,
  RED_BOX,
  SEND_ANYWAY_ALL,
  SEND_ANYWAY_LABEL,
  SEND_ICON,
  SendErrorText,
  SendTypePicker,
  sendButtonClass,
  TABLE,
  TABLE_WRAP,
  TD,
  TH,
  THEME,
  TR,
  YELLOW_BOX,
} from "@/components/tickets-send/legacy-ui";
import { PhoneOneLine } from "@/components/ui/phone";
import {
  type ApplyState,
  CompareBadge,
  UploadComparePanel,
} from "@/components/ui/upload-compare-panel";
import { sendBatchHref } from "@/lib/send-log-api";
import { useTick } from "@/lib/use-tick";
import { cn } from "@/lib/utils";
import type {
  TourLane,
  TourManifestRow,
  TourRemovedOrder,
  TourSendType,
} from "@/types";

import {
  blockReasons,
  isCsvRow,
  LANES,
  noHotelRow,
  mtlvLabel,
  paxText,
  SEND_TYPES,
  sendTypeShort,
} from "./config";

export interface TourBatch {
  lane: TourLane;
  tourType: string;
  tourLabel: string;
  tourDate: string;
  fileName: string;
  rows: TourManifestRow[];
  /** 预览时的服务器时间，发送时原样带回（Send anyway 只对这之前发过的单生效）。 */
  previewAt: string;
  conflicts: string[];
  warning: string;
  /** 这个团期（这一块）已有订单时才有：比对结果。 */
  compare: { removed: TourRemovedOrder[] } | null;
}

/** 旧页面 tr.removed-row td：灰字、浅灰底、划掉（说明那一格不划）。 */
const REMOVED_TD = "bg-[#fafafa] px-2.5 py-2 text-[#aaa] line-through";
const REMOVED_NOTE = "bg-[#fafafa] px-2.5 py-2 text-[#aaa]";
/** 这一页旧模板有一条全页的 .btn:hover（浅灰底深字），↩ Start Over / ✕ Cancel 悬停时也是这样。 */
const TOUR_DARK_BUTTON = DARK_BUTTON.replace(
  "hover:bg-white/[.08]",
  "hover:bg-[#ebebe8] hover:text-[#222]",
);

export function TourPreview({
  batch,
  sendAnyway,
  onSendAnywayChange,
  unpicked,
  onUnpickedChange,
  sendType,
  onSendTypeChange,
  onSend,
  sendDisabled = false,
  sendError = "",
  maybeSent = null,
  onCancel,
  apply,
  onApply,
}: {
  batch: TourBatch;
  sendAnyway: ReadonlySet<number>;
  onSendAnywayChange: (value: ReadonlySet<number>) => void;
  /** 没发过、被取消勾选的行（按行号）。所有发送表格都要全选 / 单选 / Send anyway（Annie 2026-10-13）。 */
  unpicked: ReadonlySet<number>;
  onUnpickedChange: (value: ReadonlySet<number>) => void;
  sendType: TourSendType;
  onSendTypeChange: (value: TourSendType) => void;
  onSend: () => void;
  /** Apply 正在存时不让发（同一单两边同时写库会多出一行）。 */
  sendDisabled?: boolean;
  /** 第 1 组被服务器拒绝：确定没发，原因写在发送键旁（旧页面 #send-err）。 */
  sendError?: string;
  /** 断线 / 服务器出错：可能已发，红框 + View this send（旧页面 #send-maybe-sent）。 */
  maybeSent?: { confirmed: number; batchId: number | null } | null;
  onCancel: () => void;
  apply: ApplyState;
  onApply: () => void;
}) {
  // 员工也按勾（Annie 2026-10-30 置顶 10c）：没勾 tour.send 看不到 Send 键；总开关关着照旧全给，Super Admin 全给。
  const canSend = useTick("tour.send");
  const { rows } = batch;
  const lane = LANES[batch.lane];
  const csv = rows.length > 0 && isCsvRow(rows[0]);
  // 文件里第二次出现的同一单不发，也不给 Send anyway（客人只收一条）。
  const dupIdx = rows.flatMap((r, i) =>
    r.duplicate && !r.listed_twice ? [i] : [],
  );
  const twice = rows.filter((r) => r.listed_twice).length;
  const skippedDups = dupIdx.filter((i) => !sendAnyway.has(i)).length;
  // 单选：没发过、也不是文件里第二次出现的行默认勾上；表头 Select all 只管这些（碰不到发过的，同早班页）。
  const pickable = rows.flatMap((r, i) =>
    !r.duplicate && !r.listed_twice ? [i] : [],
  );
  const notTicked = pickable.filter((i) => unpicked.has(i)).length;
  const allPicked = pickable.length > 0 && notTicked === 0;
  const toSend = rows.length - skippedDups - twice - notTicked;
  // 旧页面 Last Minute 默认是 ⚡，换了方式才是方式的图标。
  const sendIcon =
    batch.lane === "last_minute" && sendType === "combined"
      ? "⚡"
      : SEND_ICON[sendType];
  const sendText = `${sendIcon} ${lane.sendLabel} — ${toSend} order${toSend === 1 ? "" : "s"} (${sendTypeShort(sendType)})`;
  const blocked = blockReasons(rows, batch.conflicts);
  const allDups = dupIdx.length > 0 && dupIdx.every((i) => sendAnyway.has(i));
  const guests = csv ? rows.reduce((s, r) => s + (r.pax || 0), 0) : null;
  const noEmail = rows.filter((r) => !r.email).map((r) => r.order_number);
  const noPhone = rows.filter((r) => !r.phone).map((r) => r.order_number);
  const noHotel = rows.filter(noHotelRow).map((r) => r.order_number || r.name);
  const dups = rows.filter((r) => r.duplicate).length;
  const meta = blocked.length
    ? {
        tone: "text-[#A32D2D]",
        text: "⛔ Fix the problems in the red box before sending",
      }
    : dups > 0
      ? {
          tone: "text-[#BA7517]",
          text: `⚠️ ${dups} previously sent order${dups === 1 ? "" : "s"} will be skipped unless you tick Send anyway`,
        }
      : {
          tone: "text-[#3B6D11]",
          text: "✅ All orders are ready for processing",
        };

  function toggle(i: number, on: boolean) {
    const next = new Set(sendAnyway);
    if (on) next.add(i);
    else next.delete(i);
    onSendAnywayChange(next);
  }

  return (
    <div>
      {batch.compare ? (
        <UploadComparePanel
          rows={rows}
          removed={batch.compare.removed}
          rowDetail={(r) =>
            `${paxText(r)} pax · ${r.pickup_location} ${r.pickup_time}`
          }
          removedDetail={(r) =>
            `${r.pax ?? "—"} pax · ${r.pickup_location} ${r.pickup_time}`
          }
          apply={apply}
          onApply={onApply}
        />
      ) : null}

      <section aria-label={`${lane.title} preview`} className={PREVIEW_CARD}>
        <div className={previewHeaderClass(lane.theme)}>
          <h2
            className={cn("text-[13px] font-semibold", THEME[lane.theme].text)}
          >
            {batch.lane === "last_minute"
              ? "⚡ Last Minute Preview"
              : "✅ Preview"}{" "}
            — {rows.length} bookings
            {guests !== null ? ` · ${guests} guests` : ""} · {batch.tourLabel} ·{" "}
            {batch.tourDate}
          </h2>
          <span className="text-[12px] text-[#1a1a1a]">{batch.fileName}</span>
        </div>
        <div className={TABLE_WRAP}>
          <table className={TABLE}>
            <thead>
              <tr>
                <th className={TH}>
                  <input
                    type="checkbox"
                    aria-label="Select all"
                    checked={allPicked}
                    disabled={!pickable.length}
                    onChange={(e) =>
                      onUnpickedChange(
                        e.target.checked ? new Set() : new Set(pickable),
                      )
                    }
                  />
                </th>
                <th className={TH}>Order #</th>
                <th className={TH}>Name</th>
                <th className={TH}>Email</th>
                <th className={TH}>Phone</th>
                <th className={TH}>Qty</th>
                {csv ? <th className={TH}>Quantities</th> : null}
                <th className={TH}>MTLV</th>
                <th className={TH}>Pickup Time</th>
                <th className={TH}>Pickup Location</th>
                <th className={TH}>Note</th>
                <th className={TH}>
                  {dupIdx.length > 0 ? (
                    <label className={SEND_ANYWAY_ALL}>
                      <input
                        type="checkbox"
                        checked={allDups}
                        onChange={(e) =>
                          onSendAnywayChange(
                            e.target.checked ? new Set(dupIdx) : new Set(),
                          )
                        }
                      />
                      Send anyway (all)
                    </label>
                  ) : null}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr
                  key={i}
                  data-order={r.order_number}
                  className={cn(
                    TR,
                    (isCsvRow(r) && !r.pax_ok) ||
                      r.listed_twice_conflict ||
                      noHotelRow(r)
                      ? "bg-[#fdecec]"
                      : (r.duplicate || r.listed_twice) && "bg-[#fff8e1]",
                  )}
                >
                  <td className={TD}>
                    <input
                      type="checkbox"
                      data-pick={r.order_number}
                      aria-label={`Send to ${r.order_number || "this row"}`}
                      // 发过的由 Send anyway 决定、文件里第二次出现的不发：这两种的框只跟着显示。
                      checked={
                        r.listed_twice
                          ? false
                          : r.duplicate
                            ? sendAnyway.has(i)
                            : !unpicked.has(i)
                      }
                      disabled={r.listed_twice || r.duplicate}
                      onChange={(e) => {
                        const next = new Set(unpicked);
                        if (e.target.checked) next.delete(i);
                        else next.add(i);
                        onUnpickedChange(next);
                      }}
                    />
                  </td>
                  <td className={TD}>{r.order_number || "—"}</td>
                  <td className={TD}>{r.name}</td>
                  <td className={cn(TD, "text-[11px]")}>
                    {r.email || <span className="text-[#1a1a1a]">—</span>}
                  </td>
                  <td className={cn(TD, "text-[11px]")}>
                    {r.phone || <span className="text-[#1a1a1a]">—</span>}
                  </td>
                  <td
                    className={cn(
                      TD,
                      "font-bold",
                      isCsvRow(r) && !r.pax_ok && "text-[#A32D2D]",
                    )}
                  >
                    {paxText(r)}
                  </td>
                  {csv ? (
                    <td className={cn(TD, "text-[11px] text-[#1a1a1a]")}>
                      {r.qty_label}
                    </td>
                  ) : null}
                  <td
                    className={cn(
                      TD,
                      "text-center text-[11px] font-semibold text-[#2F7851]",
                    )}
                  >
                    {mtlvLabel(r.mtlv_promo) || (
                      <span className="font-normal text-[#1a1a1a]">—</span>
                    )}
                  </td>
                  <td className={TD}>{r.pickup_time}</td>
                  <td data-no-hotel={noHotelRow(r) || undefined} className={TD}>
                    {r.pickup_location}
                  </td>
                  <td className={TD}>
                    {batch.compare && r.upload_status ? (
                      <CompareBadge kind={r.upload_status} />
                    ) : null}
                    {r.listed_twice_conflict ? (
                      <span
                        className={cn(DUP_BADGE, "bg-[#fdecec] text-[#A32D2D]")}
                      >
                        Listed twice, details differ
                      </span>
                    ) : r.listed_twice ? (
                      <span className={DUP_BADGE}>
                        Listed twice in this file
                      </span>
                    ) : null}
                    {r.duplicate ? (
                      <span className={DUP_BADGE}>
                        {r.sent_label || "Already sent"}
                      </span>
                    ) : null}
                  </td>
                  <td className={TD}>
                    {r.duplicate && !r.listed_twice ? (
                      <label className={SEND_ANYWAY_LABEL}>
                        <input
                          type="checkbox"
                          checked={sendAnyway.has(i)}
                          onChange={(e) => toggle(i, e.target.checked)}
                        />
                        Send anyway
                      </label>
                    ) : null}
                  </td>
                </tr>
              ))}
              {/* Removed：系统里有、这次文件里没有。不在发送名单里，永远不会被发送。 */}
              {batch.compare?.removed.map((r) => (
                <tr
                  key={`removed-${r.order_number}`}
                  data-removed
                  className={TR}
                >
                  <td className={REMOVED_TD} />
                  <td className={REMOVED_TD}>{r.order_number}</td>
                  <td className={REMOVED_TD}>{r.name}</td>
                  <td className={REMOVED_TD} />
                  <td className={REMOVED_TD} />
                  <td className={REMOVED_TD}>{r.pax ?? ""}</td>
                  {csv ? <td className={REMOVED_TD} /> : null}
                  <td className={REMOVED_TD} />
                  <td className={REMOVED_TD}>{r.pickup_time}</td>
                  <td className={REMOVED_TD}>{r.pickup_location}</td>
                  <td className={REMOVED_NOTE} colSpan={2}>
                    <CompareBadge kind="removed" />
                    <span className="text-[11px]">
                      Not in the new file. No message is sent.
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="mb-5">
        {blocked.length ? (
          <div role="alert" className={RED_BOX}>
            <p className="font-semibold">
              ⛔ Nothing can be sent until this is fixed.
            </p>
            {blocked.map((r) => (
              <p key={r}>{r}</p>
            ))}
          </div>
        ) : null}
        {batch.warning || noHotel.length || noEmail.length || noPhone.length ? (
          <div data-testid="missing-info" className={YELLOW_BOX}>
            {/* 手机上压成一行 + More（手机版规则）：电脑上照旧一段一行，手机上接成一段。 */}
            <PhoneOneLine>
              {batch.warning ? (
                <span className="sm:block">⚠️ {batch.warning} </span>
              ) : null}
              {noHotel.length ? (
                <span data-no-hotel-line className="sm:block">
                  ⚠️ <strong>Pickup location is empty in Rezdy</strong> (not
                  sent, shown in red; staff on shift get a Notice):{" "}
                  {noHotel.join(", ")}{" "}
                </span>
              ) : null}
              {noEmail.length || noPhone.length ? (
                <span className="sm:block">
                  ⚠️ Some bookings have missing information:{" "}
                </span>
              ) : null}
              {noEmail.length ? (
                <span className="sm:block sm:pl-2">
                  • <strong>No email</strong> (email will be skipped):{" "}
                  {noEmail.join(", ")}{" "}
                </span>
              ) : null}
              {noPhone.length ? (
                <span className="sm:block sm:pl-2">
                  • <strong>No phone</strong> (SMS will be skipped):{" "}
                  {noPhone.join(", ")}
                </span>
              ) : null}
            </PhoneOneLine>
          </div>
        ) : null}
        <p className={cn("mb-2 text-[12px]", meta.tone)}>{meta.text}</p>
        <SendTypePicker
          types={SEND_TYPES}
          value={sendType}
          onChange={onSendTypeChange}
        />
        <div className="flex flex-wrap items-center gap-2.5">
          {canSend ? (
            <button
              type="button"
              disabled={
                toSend === 0 ||
                blocked.length > 0 ||
                sendDisabled ||
                maybeSent !== null
              }
              onClick={onSend}
              className={sendButtonClass(lane.theme)}
            >
              {/* 整句拼成一个字串放进一个 span，按字换 key：浏览器翻译会把裸文字节点换成 <font>，
                  React 再删 / 插「s」那段文字节点就报 removeChild 整页崩（2026-12-21 现场）。 */}
              <span key={sendText}>{sendText}</span>
            </button>
          ) : null}
          <button
            type="button"
            // Apply 存的时候不能换批：存完的结果会盖回旧的预览。
            disabled={sendDisabled}
            onClick={onCancel}
            className={TOUR_DARK_BUTTON}
          >
            {batch.lane === "last_minute" ? "✕ Cancel" : "↩ Start Over"}
          </button>
          {sendError ? <SendErrorText>{sendError}</SendErrorText> : null}
        </div>
        {maybeSent ? (
          <MaybeSentBox
            noun="message"
            theme={lane.theme}
            confirmed={maybeSent.confirmed}
            viewHref={
              maybeSent.batchId ? sendBatchHref(maybeSent.batchId) : null
            }
            restart={batch.lane === "last_minute" ? "Cancel" : "Start Over"}
          />
        ) : null}
      </div>
    </div>
  );
}
