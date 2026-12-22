"use client";

import { type ReactNode, useState } from "react";

import { cellBody } from "@/components/morning-tracking/tracking-table";
import {
  type ColumnKey,
  COLUMNS,
  emailStatusOf,
  formatCheckinTime,
  smsStatusOf,
} from "@/components/morning-tracking/config";
import { ChannelIcon } from "@/components/ui/channel-icon";
import { isInbound } from "@/lib/channels";
import { partnerLiveMapHref } from "@/lib/partner-tracking-api";
import { cn } from "@/lib/utils";
import type { MorningTrackingRow } from "@/types";

/**
 * 合作方页的表（preview A1Fq2p3oHwqVPLjmZBNgU8 v2「页面上的规则」）：
 * - 列和顺序照 staff 页默认顺序，Driver mark 不出（只给旧后端）；Email 紧跟 Phone（Q1 点名要邮箱）。固定顺序，不能拖列。
 * - 只读：没有 Take action、不能改 Relay / Bus、没有回复；staff 页「没处理置顶 / 红底」不出，No show 字照样红。
 * - Bus #：有地图的车号链到 /api/partner/morning-tracking/live-map（新标签页，后端 302）；没有的是普通字。
 * - Driver：只写名字（staff 页的名字链接走员工专用的 /tracking/vehicle-live，合作方进不去）。
 * 其余格子的写法和 staff 页同一份（cellBody）。
 */
export type PartnerColumnKey = Exclude<ColumnKey, "driver_mark"> | "email";

const LABEL: Record<PartnerColumnKey, string> = {
  ...(Object.fromEntries(COLUMNS.map((c) => [c.key, c.label])) as Record<
    ColumnKey,
    string
  >),
  email: "Email",
};

/** 这一天要出的列：Arrived at / Left at 跟 staff 页一样，后端带了才出。 */
export function partnerColumns(rows: MorningTrackingRow[]): PartnerColumnKey[] {
  const showArrivals = rows.some((r) => "arrived_at" in r);
  const out: PartnerColumnKey[] = [];
  for (const { key } of COLUMNS) {
    if (key === "driver_mark") continue;
    if (!showArrivals && (key === "arrived_at" || key === "left_at")) continue;
    out.push(key);
    if (key === "phone") out.push("email");
  }
  return out;
}

const noop = () => {};

const TONE: Record<string, string> = {
  good: "text-[#2ecc71]",
  bad: "text-[#e74c3c]",
  neutral: "text-[#e0eaf6]",
  none: "text-[#aaa]",
};

/** 一格的内容（电脑表格、手机详情共用）。返回 [内容, className]。 */
export function partnerCell(
  key: PartnerColumnKey,
  row: MorningTrackingRow,
  operatorId: number | null,
  onOpenNotes: (row: MorningTrackingRow) => void,
): [ReactNode, string] {
  switch (key) {
    case "email":
      return [row.email || "—", "text-[12px] text-[#a0c0e0]"];
    case "vehicle_no": {
      const href = partnerLiveMapHref(row.live_url, operatorId);
      return [
        row.vehicle_no && href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            title="Open live location (new tab)"
            data-live-map
            className="text-[#5ba3d9] underline"
          >
            {row.vehicle_no}
          </a>
        ) : (
          row.vehicle_no || "—"
        ),
        "font-semibold",
      ];
    }
    case "driver":
      return [row.driver || "—", ""];
    case "sms_status": {
      const s = smsStatusOf(row.sms_status);
      return [
        <span key="s" className={cn("text-[11px] font-semibold", TONE[s.tone])}>
          {s.label}
        </span>,
        "",
      ];
    }
    case "email_status": {
      const s = emailStatusOf(row.email_state);
      return [
        <span key="e" className={cn("text-[11px] font-semibold", TONE[s.tone])}>
          {s.label}
        </span>,
        "",
      ];
    }
    case "notes":
    case "whatsapp":
      return [
        <MessagePreview
          key={key}
          kind={key}
          row={row}
          onOpen={() => onOpenNotes(row)}
        />,
        "",
      ];
    default:
      return cellBody(key, row, {
        isNew: false,
        canTake: false,
        toggling: false,
        onToggleAction: noop,
      });
  }
}

/** Notes / WhatsApp：最新一条（谁 + 说了什么）+「View N」开只读对话框；没有消息「—」。 */
function MessagePreview({
  kind,
  row,
  onOpen,
}: {
  kind: "notes" | "whatsapp";
  row: MorningTrackingRow;
  onOpen: () => void;
}) {
  const isWa = kind === "whatsapp";
  const count = isWa ? row.wa_count : row.notes_count;
  if (!count) return <span className="text-[#5a7a9a]">—</span>;
  const direction = isWa ? row.latest_wa_direction : row.latest_note_direction;
  const author = isWa ? row.latest_wa_author : row.latest_note_author;
  const body = isWa ? row.latest_wa_body : row.latest_note_body;
  const who = isInbound(direction) ? "Guest" : author || "Staff";
  return (
    <div data-partner-msg={kind} className="max-w-[240px]">
      <p className="line-clamp-2 text-[12px] leading-[1.4] whitespace-normal text-[#c8ddf0]">
        <span className="text-[#8aa9c8]">
          {isWa ? (
            <span className="mr-1 inline-flex align-middle">
              <ChannelIcon channel="whatsapp" inherit />
            </span>
          ) : null}
          {who}:{" "}
        </span>
        {body || "—"}
      </p>
      <button
        type="button"
        data-partner-view={kind}
        onClick={onOpen}
        className="mt-0.5 cursor-pointer p-0 text-[11.5px] text-[#5ba3d9] underline"
      >
        View {count}
      </button>
    </div>
  );
}

export function PartnerTable({
  rows,
  columns,
  operatorId,
  onOpenNotes,
}: {
  rows: MorningTrackingRow[];
  columns: PartnerColumnKey[];
  operatorId: number | null;
  onOpenNotes: (row: MorningTrackingRow) => void;
}) {
  return (
    <table
      data-partner-table
      className="w-max min-w-full border-collapse text-[13px] tabular-nums"
    >
      <thead>
        <tr>
          {columns.map((key) => (
            <th
              key={key}
              scope="col"
              className="border-b border-white/[.08] bg-[#0f2035] px-3 py-[9px] text-left text-[11px] font-bold tracking-[.05em] whitespace-nowrap text-[#7a9bbe] uppercase"
            >
              {LABEL[key]}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr
            key={row.id}
            data-partner-row={row.order_number}
            className="border-b border-white/5 last:border-b-0 hover:bg-white/[.03]"
          >
            {columns.map((key) => {
              const [content, cls] = partnerCell(
                key,
                row,
                operatorId,
                onOpenNotes,
              );
              return (
                <td
                  key={key}
                  className={cn(
                    "px-3 py-2.5 align-middle [overflow-wrap:anywhere] text-[#c8ddf0]",
                    cls,
                  )}
                >
                  {content}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * 手机（< 640px）：一位客人一行（绿点已签到、红点没签到，名字，人数 · 接客时间，No show 红字），
 * 点一下展开这位客人的全部信息（同电脑版各列），再点收起；一次只开一位（同 staff 手机列表）。
 */
export function PartnerPhoneList({
  rows,
  columns,
  operatorId,
  onOpenNotes,
}: {
  rows: MorningTrackingRow[];
  columns: PartnerColumnKey[];
  operatorId: number | null;
  onOpenNotes: (row: MorningTrackingRow) => void;
}) {
  const [openId, setOpenId] = useState<number | null>(null);
  return (
    <ul
      data-partner-phone-list
      className="overflow-hidden rounded-[10px] border border-white/[.08] bg-[#1a2f4a]"
    >
      {rows.map((row) => {
        const open = openId === row.id;
        const noShow =
          row.relay_mark?.value === "no_show" ||
          row.bus_mark?.value === "no_show";
        return (
          <li
            key={row.id}
            data-partner-phone-row={row.order_number}
            className="border-t border-white/[.08] first:border-t-0"
          >
            <button
              type="button"
              aria-expanded={open}
              data-phone-keep
              onClick={() => setOpenId(open ? null : row.id)}
              className={cn(
                "flex min-h-[34px] w-full cursor-pointer items-center gap-2 px-2.5 py-1.5 text-left text-[13px]",
                open && "bg-[#13263d]",
              )}
            >
              <span aria-hidden className="w-2.5 text-[11px] text-[#5a7a9a]">
                {open ? "▾" : "▸"}
              </span>
              <span
                data-checkin-dot={row.checkin_status}
                title={
                  row.checkin_status === "checked_in"
                    ? "Checked in"
                    : "Not checked in yet"
                }
                className={cn(
                  "h-[9px] w-[9px] flex-none rounded-full",
                  row.checkin_status === "checked_in"
                    ? "bg-[#22c55e]"
                    : "bg-[#ef4444]",
                )}
              />
              <span className="sr-only">
                {row.checkin_status === "checked_in"
                  ? "Checked in. "
                  : "Not checked in yet. "}
              </span>
              <span className="min-w-0 flex-1 truncate text-white">
                {row.name || row.order_number || "—"}
              </span>
              {noShow ? (
                <span className="text-[11px] font-bold whitespace-nowrap text-[#fca5a5]">
                  No show
                </span>
              ) : null}
              <span className="font-mono text-[11px] whitespace-nowrap text-[#7a93ad] tabular-nums">
                {row.quantities || "—"} · {row.pickup_time || "—"}
              </span>
            </button>
            {open ? (
              <dl
                data-partner-phone-detail
                className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-t border-dashed border-white/[.08] bg-[#13263d] px-2.5 pt-1.5 pb-2.5 pl-[30px] text-[12px]"
              >
                {columns
                  .filter((k) => k !== "name" && k !== "checkin_time")
                  .map((key) => {
                    const [content] =
                      key === "checkin_status"
                        ? [
                            row.checkin_status === "checked_in" ? (
                              <span className="font-semibold text-[#2ecc71]">
                                ✓ Checked In
                                {row.checkin_time ? (
                                  <span className="ml-1 font-normal text-[#7a9bbe]">
                                    {formatCheckinTime(row.checkin_time)}
                                  </span>
                                ) : null}
                              </span>
                            ) : (
                              <span className="font-semibold text-[#e67e22]">
                                ⏳ Pending
                              </span>
                            ),
                          ]
                        : partnerCell(key, row, operatorId, onOpenNotes);
                    return (
                      <div key={key} className="contents">
                        <dt className="whitespace-nowrap text-[#5a7a9a]">
                          {key === "checkin_status" ? "Check-in" : LABEL[key]}
                        </dt>
                        <dd className="min-w-0 [overflow-wrap:anywhere] text-[#dbe7f3]">
                          {content}
                        </dd>
                      </div>
                    );
                  })}
              </dl>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
