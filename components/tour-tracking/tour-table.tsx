"use client";

import { isNoAddressLabel } from "@/lib/send-outcome";
import {
  type DragEvent,
  Fragment,
  type ReactNode,
  useRef,
  useState,
} from "react";

import { FarmOutViewCard } from "@/components/farm-out/farm-out-view-card";
import { ChannelIcon, WHATSAPP_GREEN } from "@/components/ui/channel-icon";
import { ColResizer, useColumnSizing } from "@/components/ui/column-sizing";
import { ConversationPreview } from "@/components/ui/conversation-preview";
import { SelectMenu } from "@/components/ui/select-menu";
import { frozenIndex, useFrozenColumns } from "@/lib/tablet";
import { cn } from "@/lib/utils";
import type { TourTrackingRow } from "@/types";

import {
  type BubbleTone,
  type ColumnKey,
  type DeliveryTone,
  displayName,
  emailLabel,
  FREEZABLE,
  isFileColumn,
  isModifyStatus,
  isShuttleTourType,
  isUnsent,
  mtlvBubble,
  mtlvCells,
  notesBubble,
  ORDER_STATE_LABEL,
  orderStateOf,
  smsLabel,
  STATUS_CLASS,
  STATUS_OPTIONS,
  statusOf,
  shuttleProductLabel,
  type SystemColumnKey,
  ticketsBubble,
  ticketValue,
  type TourMeta,
  UNSENT_ROW_BG,
  uploadedValue,
} from "./config";

const HEAD: Record<SystemColumnKey, ReactNode> = {
  order_number: "Order #",
  order_status: "Order Status",
  status: "Status",
  tour: "Tour",
  tour_date: "Tour Date",
  guest_name: "Guest Name",
  phone: "Phone",
  party: "Party",
  email: "📧 Email",
  sms: "📱 SMS",
  turkey: "🦃 T",
  veggie: "🥗 V",
  beef: "🥩 B",
  mtlv: "🏛️ MTLV",
  tickets: "🎟️ Tickets",
  notes: "Notes",
  whatsapp: "WhatsApp",
  submitted: "Submitted",
};

// 旧页面 .sp-sent / .sp-delivered / .sp-failed（Undelivered 单独是琥珀色 .sp-undelivered，见下面）。
const TONE_CLASS: Record<DeliveryTone, string> = {
  good: "text-[#1e7a45]",
  sent: "text-[#1e7a45]",
  bad: "text-[#c94040]",
  none: "",
};

/** 旧页面表头格（.track-tbl thead td）。 */
const TH =
  "relative border-b border-[#d0e0d4] px-2.5 py-[9px] text-left text-[11px] font-bold tracking-[.02em] whitespace-nowrap select-none";

export interface TourTableProps {
  /** 搜索不限日期跳过来的那一单（整行描黄，Q6 A）；null = 没有。 */
  hitOrder?: string | null;
  rows: TourTrackingRow[];
  columns: ColumnKey[];
  meta: TourMeta;
  onMoveColumn: (from: SystemColumnKey, to: SystemColumnKey) => void;
  /** 状态下拉改了还没存的（按行 id）：显示 ✓ 存 / ✕ 撤销。 */
  drafts: ReadonlyMap<number, string>;
  onDraft: (row: TourTrackingRow, value: string | null) => void;
  onSaveStatus: (row: TourTrackingRow) => void;
  onEditLunch: (row: TourTrackingRow) => void;
  onTicketStatus: (
    row: TourTrackingRow,
    value: "pending_send" | "sent" | "cancel",
  ) => void;
  onOpenConversation: (row: TourTrackingRow) => void;
  onToggleAction: (row: TourTrackingRow, want: "on" | "off") => void;
  /** 正在保存的单（状态 / 票 / Take action），防连点。 */
  busyId: number | null;
  now: number;
  placeholder: string | null;
}

/** 搜索不限日期跳过来的那一单：整行淡黄 + 橙黄描边（同页面上「改了没存」的橙黄）。 */
const HIT_ROW_STYLE = {
  background: "#fff7e0",
  outline: "2px solid #f59e0b",
  outlineOffset: "-2px",
} as const;

export function TourTable({
  rows,
  columns,
  meta,
  onMoveColumn,
  drafts,
  onDraft,
  onSaveStatus,
  onEditLunch,
  onTicketStatus,
  onOpenConversation,
  onToggleAction,
  busyId,
  now,
  placeholder,
  hitOrder = null,
}: TourTableProps) {
  // 转单订单点「⇄ Farmed out」展开两套上车资料（按行 id）。
  const [farmOpen, setFarmOpen] = useState<ReadonlySet<number>>(new Set());
  const toggleFarm = (id: number) =>
    setFarmOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const [dragging, setDragging] = useState<SystemColumnKey | null>(null);
  const [dropTarget, setDropTarget] = useState<SystemColumnKey | null>(null);
  // 拖表头右边缘调宽 + 按内容自动定列宽（照旧页面，宽度不存）。每次画完行都量，拖过以后不再量。
  const tableRef = useRef<HTMLTableElement>(null);
  const startResize = useColumnSizing(tableRef, [rows, columns, placeholder]);
  // 平板：Order # / Guest Name 冻结在左边（Annie 2026-12-22 ①② Q3 A）；电脑上不量、不冻结。
  useFrozenColumns(tableRef);
  const bubbles: Partial<
    Record<SystemColumnKey, { count: number; tone: BubbleTone }>
  > = {
    notes: notesBubble(rows),
    mtlv: mtlvBubble(rows),
    tickets: ticketsBubble(rows),
  };

  function endDrag() {
    setDragging(null);
    setDropTarget(null);
  }

  return (
    <>
      <table
        ref={tableRef}
        data-freeze-table="tour"
        className="w-max min-w-full border-collapse text-[12px] tabular-nums"
      >
        <thead>
          <tr>
            {columns.map((key, index) => {
              if (isFileColumn(key)) {
                return (
                  <th
                    key={key}
                    scope="col"
                    title="From the uploaded file"
                    className={cn(TH, "bg-[#fff8dd] text-[#8a6d00]")}
                  >
                    {key.slice(5)}
                  </th>
                );
              }
              const bubble = bubbles[key];
              return (
                <th
                  key={key}
                  scope="col"
                  data-col={key}
                  data-freeze={frozenIndex(columns, FREEZABLE, index)}
                  // Notes 200 / WhatsApp 180 是旧页面写死的宽度，不参与自动列宽（装的是客人整段的话）。
                  data-autofit={
                    key === "notes" || key === "whatsapp" ? "skip" : undefined
                  }
                  style={
                    key === "notes"
                      ? { width: 200 }
                      : key === "whatsapp"
                        ? { width: 180 }
                        : undefined
                  }
                  draggable
                  onDragStart={(event: DragEvent) => {
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", key);
                    setDragging(key);
                  }}
                  onDragOver={(event: DragEvent) => {
                    if (dragging) {
                      event.preventDefault();
                      setDropTarget(key);
                    }
                  }}
                  onDragLeave={() =>
                    setDropTarget((t) => (t === key ? null : t))
                  }
                  onDrop={(event: DragEvent) => {
                    event.preventDefault();
                    if (dragging && dragging !== key)
                      onMoveColumn(dragging, key);
                    endDrag();
                  }}
                  onDragEnd={endDrag}
                  className={cn(
                    TH,
                    "cursor-grab bg-[linear-gradient(180deg,#edf5ef_0%,#e4ede7_100%)] text-[#1a3a2a]",
                    dragging === key && "bg-[#d4e8d8] opacity-40",
                    dropTarget === key &&
                      dragging !== key &&
                      "shadow-[inset_2px_0_0_#2f5e46]",
                  )}
                >
                  {key === "notes" || key === "whatsapp" ? (
                    <span className="mr-[5px] inline-flex items-center gap-[3px] align-middle">
                      {key === "notes" ? (
                        <>
                          <ChannelIcon channel="sms" inherit />
                          <ChannelIcon channel="email" inherit />
                          <ChannelIcon channel="web" inherit />
                        </>
                      ) : (
                        <ChannelIcon channel="whatsapp" inherit />
                      )}
                    </span>
                  ) : null}
                  {HEAD[key]}
                  {bubble ? (
                    <>
                      {" "}
                      <Bubble {...bubble} col={key} />
                    </>
                  ) : null}
                  {/* 拖动把手在列名后面（同旧页面这一页）。 */}
                  <span
                    aria-hidden
                    className="mr-1 text-[10px] tracking-[1px] text-[#1a1a1a]"
                  >
                    ⠿
                  </span>
                  <ColResizer
                    onMouseDown={startResize}
                    hoverClass="hover:bg-[rgba(47,94,70,.25)] data-[active]:bg-[rgba(47,94,70,.25)]"
                  />
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {placeholder ? (
            <tr>
              <td
                colSpan={Math.max(columns.length, 1)}
                className="p-6 text-center text-[#1a1a1a]"
              >
                {placeholder}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <Fragment key={row.id}>
                <tr
                  data-id={row.id}
                  // G180：还没发过的整行灰底（取代 preview 早先的粉红），字 #1a1a1a；发过的照旧。
                  data-unsent={isUnsent(row) ? "" : undefined}
                  data-anydate-hit={hitOrder && row.order_number.trim().toUpperCase() === hitOrder.trim().toUpperCase() ? "" : undefined}
                  style={
                    hitOrder && row.order_number.trim().toUpperCase() === hitOrder.trim().toUpperCase()
                      ? HIT_ROW_STYLE
                      : isUnsent(row)
                        ? { background: UNSENT_ROW_BG }
                        : undefined
                  }
                  className={cn(
                    "border-b border-[rgba(208,224,212,0.5)] last:border-b-0",
                    isUnsent(row)
                      ? "text-[#1a1a1a]"
                      : "even:bg-[rgba(244,240,230,0.35)] hover:bg-[#ddede1]",
                  )}
                >
                  {columns.map((key, index) => (
                    <Cell
                      key={key}
                      farmOpen={farmOpen.has(row.id)}
                      onToggleFarm={toggleFarm}
                      columnKey={key}
                      row={row}
                      meta={meta}
                      freeze={frozenIndex(columns, FREEZABLE, index)}
                      // WhatsApp 没人处理而被顶上来的行，第一格画一道绿条说明原因。
                      floated={index === 0 && row.wa_unhandled}
                      draft={drafts.get(row.id)}
                      busy={busyId === row.id}
                      // 一次只存一单：别的单在存时这一行的下拉和 ✓ 也先关着（不然点了没反应）。
                      locked={busyId !== null}
                      now={now}
                      onDraft={onDraft}
                      onSaveStatus={onSaveStatus}
                      onEditLunch={onEditLunch}
                      onTicketStatus={onTicketStatus}
                      onOpenConversation={onOpenConversation}
                      onToggleAction={onToggleAction}
                    />
                  ))}
                </tr>
                {row.farm_out_view && farmOpen.has(row.id) ? (
                  <tr data-farm-out-row={row.id}>
                    <td
                      colSpan={Math.max(columns.length, 1)}
                      className="px-2.5 pt-1 pb-3"
                    >
                      <div className="max-w-[560px]">
                        <FarmOutViewCard
                          farmOutView={row.farm_out_view}
                          ourPickup={
                            row.pickup_needs_choice ? (
                              // G446 后续：时间还没选（pickup_time 空串），只写地点会让人以为时间正常。
                              <>
                                <span
                                  data-pickup-needs-choice-farm
                                  className="font-semibold text-[#A32D2D]"
                                >
                                  {PICKUP_CHOICE_TEXT}
                                </span>
                                {row.pickup_location
                                  ? ` · ${row.pickup_location}`
                                  : null}
                              </>
                            ) : (
                              [row.pickup_time, row.pickup_location]
                                .filter(Boolean)
                                .join(" · ") || "—"
                            )
                          }
                        />
                      </div>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            ))
          )}
        </tbody>
      </table>
    </>
  );
}

const BUBBLE_TITLE: Partial<
  Record<SystemColumnKey, Record<BubbleTone, string>>
> = {
  notes: {
    none: "No messages",
    todo: "Orders with messages nobody has actioned yet",
    done: "Orders with messages (all actioned)",
  },
  mtlv: {
    none: "No MTLV guests",
    todo: "MTLV guests not settled yet (no reply, or ticket not sent / cancelled)",
    done: "MTLV guests, all settled",
  },
  tickets: {
    none: "No MTLV tickets to send",
    todo: "MTLV tickets still to send",
    done: "MTLV tickets sent or cancelled",
  },
};

function Bubble({
  count,
  tone,
  col,
}: {
  count: number;
  tone: BubbleTone;
  col: SystemColumnKey;
}) {
  return (
    <span
      data-bubble={col}
      title={BUBBLE_TITLE[col]?.[tone]}
      className={cn(
        "ml-0.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[9px] border-[1.5px] px-[5px] align-middle text-[10px] font-bold",
        tone === "none" && "border-[#ced4da] bg-paper text-[#aaa]",
        tone === "todo" && "border-[#dc3545] bg-[#dc3545] text-white",
        tone === "done" && "border-[#28a745] bg-[#28a745] text-white",
      )}
    >
      {count}
    </span>
  );
}

const DASH = <span className="text-[#1a1a1a]">—</span>;

/** G446 后续：接客时间待选（pickup_needs_choice）的红框文字，Order # 格和 ⇄ Farmed out 卡共用。 */
const PICKUP_CHOICE_TEXT = "Pickup time needs a choice";

/**
 * Order # 格：单号 + 红框「Pickup time needs a choice」+ 蓝字 Choose（新标签页开订单页三选一，
 * 链接同 Main Manifest manifests-view.tsx PickupTimeTag）。行底色不变（preview Q1 A）。
 * 电脑版同一行；手机 <640px 红框和 Choose 竖排在单号下面。
 */
function PickupChoiceTag({ row }: { row: TourTrackingRow }) {
  const href = `/orders/${encodeURIComponent(row.order_number)}?tour_date=${encodeURIComponent(row.tour_date)}`;
  return (
    <span
      data-pickup-needs-choice={row.id}
      className="inline-flex items-center gap-1.5 align-middle max-sm:flex max-sm:flex-col max-sm:items-start max-sm:gap-[3px]"
    >
      <span>{row.order_number || "—"}</span>
      <span
        data-pickup-needs-choice-tag
        className="inline-block rounded-[4px] border border-[#f1a9a9] bg-[#fde2e2] px-1.5 py-px text-[11px] font-semibold text-[#A32D2D] [-webkit-print-color-adjust:exact] [print-color-adjust:exact]"
      >
        {PICKUP_CHOICE_TEXT}
      </span>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        data-pickup-needs-choice-link
        className="text-[12px] font-normal text-[#3b82f6] hover:underline print:hidden"
      >
        Choose
      </a>
    </span>
  );
}

function Cell({
  farmOpen,
  onToggleFarm,
  columnKey,
  row,
  meta,
  freeze,
  floated,
  draft,
  busy,
  locked,
  now,
  onDraft,
  onSaveStatus,
  onEditLunch,
  onTicketStatus,
  onOpenConversation,
  onToggleAction,
}: {
  farmOpen: boolean;
  onToggleFarm: (id: number) => void;
  columnKey: ColumnKey;
  row: TourTrackingRow;
  meta: TourMeta;
  /** 平板上冻结的第几列（0 / 1）；不冻结 = undefined。 */
  freeze?: number;
  floated: boolean;
  draft: string | undefined;
  busy: boolean;
  locked: boolean;
  now: number;
  onDraft: TourTableProps["onDraft"];
  onSaveStatus: TourTableProps["onSaveStatus"];
  onEditLunch: TourTableProps["onEditLunch"];
  onTicketStatus: TourTableProps["onTicketStatus"];
  onOpenConversation: TourTableProps["onOpenConversation"];
  onToggleAction: TourTableProps["onToggleAction"];
}) {
  const style = floated
    ? { boxShadow: `inset 3px 0 0 ${WHATSAPP_GREEN}` }
    : undefined;
  const base = "px-2.5 py-[9px] align-middle text-[#1f2d25]";

  if (isFileColumn(columnKey)) {
    return (
      <td
        style={style}
        className={cn(base, "bg-[rgba(255,248,221,0.35)] font-normal")}
      >
        {uploadedValue(row, columnKey.slice(5)) || "—"}
      </td>
    );
  }

  // 同旧页面：没消息的 Notes 格整格可点开对话；空的 WhatsApp 格不可点（客人先发才有对话），不显示手形。
  if (columnKey === "notes" || columnKey === "whatsapp") {
    const emptyWa = columnKey === "whatsapp" && !row.wa_count;
    const emptyNotes = columnKey === "notes" && !row.notes_count && !row.notes;
    return (
      <td
        style={style}
        data-c={columnKey}
        onClick={emptyNotes ? () => onOpenConversation(row) : undefined}
        className={cn("p-0 align-middle", !emptyWa && "cursor-pointer")}
      >
        <ConversationPreview
          theme="tour"
          kind={columnKey}
          // Tour 的确认页留言在 notes 里：Notes 列没有消息时显示它（同旧页面）。
          // 状态是 Modify / Modified 时 notes 是改期请求原文，排在预览最前面（同旧页面 notesBody）。
          row={{
            ...row,
            guest_notes: row.notes,
            modify_note: isModifyStatus(statusOf(row)) ? row.notes : "",
          }}
          now={now}
          toggling={busy}
          onOpen={() => onOpenConversation(row)}
          onToggleAction={(want) => onToggleAction(row, want)}
        />
      </td>
    );
  }

  const status = statusOf(row);
  const lunchOpen = meta.hasLunch(row.tour_type) && status === "yes";
  let content: ReactNode;
  let className = "";
  const shuttle = isShuttleTourType(row.tour_type);
  switch (columnKey) {
    case "order_number":
      content = (
        <>
          {row.pickup_needs_choice ? (
            <PickupChoiceTag row={row} />
          ) : (
            row.order_number || "—"
          )}
          {row.farm_out_view ? (
            <button
              type="button"
              data-farm-out-toggle={row.id}
              aria-expanded={farmOpen}
              title="Show both pick-up sets"
              onClick={() => onToggleFarm(row.id)}
              className={cn(
                "ml-1.5 cursor-pointer text-[11px] font-bold text-[#5b21b6]",
                // 手机上红框竖排时这颗键换到下一行，跟单号左对齐。
                row.pickup_needs_choice && "max-sm:ml-0",
              )}
            >
              ⇄ Farmed out {farmOpen ? "▴" : "▾"}
            </button>
          ) : null}
        </>
      );
      className = "font-semibold whitespace-nowrap text-[#2F7851]";
      break;
    case "order_status": {
      // Order List 里订单本身的状态（题 3 A：灰行也照写）。
      const state = orderStateOf(row);
      content = ORDER_STATE_LABEL[state];
      className = cn(
        "whitespace-nowrap",
        state === "on_hold" && "font-bold text-[#b45309]",
        state === "cancelled" && "font-bold text-[#b91c1c]",
      );
      break;
    }
    case "status":
      // 题 2 A：还没发过的，客人没收到，写「—」、不出下拉。
      if (isUnsent(row)) {
        content = DASH;
        break;
      }
      content = (
        <StatusCell
          row={row}
          draft={draft}
          busy={locked}
          onDraft={onDraft}
          onSave={onSaveStatus}
        />
      );
      break;
    case "tour":
      // shuttle 单（G189）：橙色 Shuttle 标签 + 产品名。
      if (shuttle) {
        content = (
          <span data-shuttle-tour={row.order_number}>
            <span className="mr-1 inline-block rounded-[4px] border border-[#fdba74] bg-[#ffedd5] px-1.5 text-[10px] font-semibold text-[#9a3412]">
              Shuttle
            </span>
            {shuttleProductLabel(row)}
          </span>
        );
        className = "text-[11px] font-semibold text-[#1a1a1a]";
        break;
      }
      content = meta.abbr(row.tour_type);
      className = "text-[11px] font-semibold text-[#2F7851]";
      break;
    case "tour_date":
      content = row.tour_date || "—";
      className = "text-[11px] whitespace-nowrap";
      break;
    case "guest_name":
      content = displayName(row);
      break;
    case "phone":
      content = row.phone || "—";
      className = "text-[11px] whitespace-nowrap text-[#1a1a1a]";
      break;
    case "party":
      // 同旧页面 `quantities || '—'`：空字符串也写 —。
      content = row.quantities || "—";
      className = "text-center";
      break;
    case "email":
    case "sms": {
      const s =
        columnKey === "email" ? emailLabel(row) : smsLabel(row.sms_status);
      content =
        s.label === "—" ? (
          DASH
        ) : (
          <span
            className={cn(
              "inline-block text-[11px] font-semibold",
              s.label === "Undelivered"
                ? "text-[#c97a00]"
                : isNoAddressLabel(s.label)
                  ? "text-[#6B6B6B]"
                  : TONE_CLASS[s.tone],
            )}
          >
            {s.label}
          </span>
        );
      break;
    }
    case "turkey":
    case "veggie":
    case "beef": {
      // shuttle 没有午餐：空着不显示（G189）。
      if (shuttle) break;
      const value =
        columnKey === "turkey"
          ? row.lunch_turkey
          : columnKey === "veggie"
            ? row.lunch_veggie
            : row.lunch_beef;
      const show =
        lunchOpen && (columnKey !== "beef" || meta.hasBeef(row.tour_type));
      content = show ? (
        <button
          type="button"
          title="Edit lunch selection"
          onClick={() => onEditLunch(row)}
          className="cursor-pointer border-b border-dashed border-[#d0e0d4] font-semibold text-[#1f2d25] hover:text-[#2f5e46]"
        >
          {value || 0}
        </button>
      ) : (
        DASH
      );
      className = "text-center";
      break;
    }
    case "mtlv": {
      if (shuttle) break;
      const m = mtlvCells(row);
      content =
        m.kind === "none" ? (
          DASH
        ) : m.kind === "cancel" ? (
          <span className="text-[11px] text-[#aaa] line-through">0</span>
        ) : m.kind === "waiting" ? (
          <span className="inline-block rounded-[10px] bg-[#dbeafe] px-2 py-0.5 text-[11px] font-bold text-[#1e40af]">
            Pending
          </span>
        ) : (
          <span className="inline-block rounded-[3px] bg-[#ede7f6] px-2 py-0.5 text-[11px] font-bold whitespace-nowrap text-[#512da8]">
            🎫 {m.qty}
          </span>
        );
      className = "text-center";
      break;
    }
    case "tickets": {
      if (shuttle) break;
      const m = mtlvCells(row);
      if (m.kind === "none") {
        content = DASH;
      } else {
        const value = ticketValue(row);
        content = (
          <span className="flex flex-col items-start gap-0.5">
            <SelectMenu
              aria-label={`MTLV tickets for ${row.order_number}`}
              value={value}
              disabled={locked}
              options={[
                { value: "pending_send", label: "Pending" },
                { value: "sent", label: "Sent" },
                { value: "cancel", label: "Cancel" },
              ]}
              onChange={(next) =>
                onTicketStatus(row, next as "pending_send" | "sent" | "cancel")
              }
              className={cn(
                "cursor-pointer rounded border-none bg-transparent px-1 py-0.5 text-[11px] font-semibold outline-none focus:outline-1 focus:outline-[#2f5e46] disabled:opacity-60",
                value === "sent"
                  ? "text-[#1e7a45]"
                  : value === "cancel"
                    ? "text-[#aaa] line-through"
                    : "text-[#185FA5]",
              )}
            />
            {m.kind === "qty" && m.sent && row.mtlv_ticket_sent_by ? (
              <span className="text-[10px] leading-tight whitespace-nowrap">
                <span className="font-semibold text-[#2F7851]">
                  ✓ {row.mtlv_ticket_sent_by}
                </span>
                {row.mtlv_ticket_sent_at ? (
                  <span className="block text-[#1a1a1a]">
                    {row.mtlv_ticket_sent_at}
                  </span>
                ) : null}
              </span>
            ) : null}
          </span>
        );
      }
      break;
    }
    case "submitted":
      content = row.submitted_at || "—";
      className = "text-[11px] whitespace-nowrap text-[#1a1a1a]";
      break;
  }
  return (
    <td
      style={style}
      data-c={columnKey}
      data-freeze={freeze}
      className={cn(base, className)}
    >
      {content}
    </td>
  );
}

function StatusCell({
  row,
  draft,
  busy,
  onDraft,
  onSave,
}: {
  row: TourTrackingRow;
  draft: string | undefined;
  busy: boolean;
  onDraft: TourTableProps["onDraft"];
  onSave: TourTableProps["onSaveStatus"];
}) {
  const saved = statusOf(row);
  const value = draft ?? saved;
  const known = STATUS_OPTIONS.some((o) => o.value === value);
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <SelectMenu
        aria-label={`Status for ${row.order_number}`}
        value={value}
        disabled={busy}
        options={[
          ...(!known ? [{ value, label: value, disabled: true }] : []),
          ...STATUS_OPTIONS,
        ]}
        onChange={(next) => onDraft(row, next === saved ? null : next)}
        className={cn(
          "cursor-pointer rounded border-none bg-transparent px-1 py-0.5 font-bold outline-none focus:outline-1 focus:outline-[#2f5e46] disabled:opacity-60",
          STATUS_CLASS[value] ?? "text-[#1f2d25]",
        )}
      />
      {row.submission_count > 1 ? (
        <span
          title="The guest submitted the form more than once"
          className="ml-0.5 text-[11px] text-[#e74c3c]"
        >
          ★
        </span>
      ) : null}
      {draft !== undefined ? (
        <>
          <button
            type="button"
            aria-label={`Save status for ${row.order_number}`}
            title="Save"
            disabled={busy}
            onClick={() => onSave(row)}
            className="inline-flex size-5 cursor-pointer items-center justify-center rounded border-none bg-[#2f5e46] text-[11px] text-white hover:bg-[#1a3a2a] disabled:opacity-50"
          >
            ✓
          </button>
          <button
            type="button"
            aria-label={`Undo status for ${row.order_number}`}
            title="Undo"
            disabled={busy}
            onClick={() => onDraft(row, null)}
            className="inline-flex size-5 cursor-pointer items-center justify-center rounded border-none bg-[#eee] text-[11px] text-[#1a1a1a] hover:bg-[#ddd] disabled:opacity-50"
          >
            ✕
          </button>
        </>
      ) : null}
    </span>
  );
}
