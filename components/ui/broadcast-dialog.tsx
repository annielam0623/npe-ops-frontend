"use client";

import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";

import { describeError, isStatus } from "@/lib/api-errors";
import {
  type BroadcastAlreadySent,
  type BroadcastCheckResult,
  type BroadcastSendResult,
  type BroadcastTemplate,
  type NoConfirmLink,
  BROADCAST_EMAIL_VARS,
  BROADCAST_SMS_VARS,
  EMPTY_EMAIL_TEXT,
  EMPTY_SMS_TEXT,
  alreadyGot,
  alreadyGotLine,
  channelList,
  checkBroadcast,
  fetchBroadcastTemplates,
  noLinkNote,
  noLinkResultLine,
  sendBroadcast,
  skippedLabel,
  templateEmailBody,
  tickedNoLink,
} from "@/lib/broadcast-api";
import { InsertBar, insertAtCursor } from "@/components/ui/insert-bar";
import { PhoneOneLine } from "@/components/ui/phone";
import { LA_TIME_ZONE } from "@/lib/la-date";
import { SmsProblem } from "@/components/ui/sms-problem";
import {
  broadcastSmsText,
  CONFIRM_LINK_PREFIX,
  confirmLinkFor,
  smsFirstName,
  smsVerdict,
  toPlainSms,
  usesConfirmLink,
} from "@/lib/sms-limit";
import {
  type ChannelOutcome,
  type GuestOutcome,
  OUTCOME_GREY,
  OUTCOME_RED,
  channelCell,
  countOutcomes,
  failedReason,
  legacyChannel,
  outcomeStats,
  resolveOutcome,
} from "@/lib/send-outcome";
import { cn } from "@/lib/utils";

import { ModalShell } from "@/components/tracking-ui/modal-shell";
import { SelectMenu } from "@/components/ui/select-menu";

/**
 * 群发候选人（一张单一行）。
 * 门票页（audience="status"）：group 为 null 的（改期 / 取消等）任何群发都不发。
 * Tour 页（audience="mtlv"）：不看 group，人群是 General（所选团的全部客人）/ MTLV（mtlv 为 true 的），同旧页面。
 */
export interface BroadcastCandidate {
  key: string;
  orderNumber: string;
  name: string;
  firstName: string;
  phone: string;
  email: string;
  tourType: string;
  group: "pending" | "confirmed" | null;
  /** Tour 页：MTLV 资格。 */
  mtlv?: boolean;
  /** Tour 页「By pickup location」用：原始接站点文本、对上的 Settings 站点名（"" = 对不上）、接客时刻。 */
  pickupLocation?: string;
  pickupHotelName?: string;
  pickupTime?: string;
  /** Tour 页名单每行写的团全名（shuttle = 产品名；"" = 没设团）。 */
  tourName?: string;
}

/** 没填接站点的客人归进这一组，不丢（同旧页面 `_pickupKeyFor()` 的固定文案）。 */
const NO_PICKUP = "(no pickup location on file)";

/**
 * 一位客人在 By pickup location 里归哪一组：对上站点就是站点名；对不上就是原始文本；空的归 NO_PICKUP。
 * 分组和筛收件人必须用同一条判据（同旧页面注释），所以只有这一个函数。
 */
function pickupKey(c: BroadcastCandidate): string {
  return c.pickupHotelName || (c.pickupLocation ?? "").trim() || NO_PICKUP;
}

interface PickupGroup {
  name: string;
  count: number;
  /** 这一组里出现的团（显示名）。 */
  tours: string[];
  /** 合并进来的其他写法（对上站点的组才有）。 */
  raws: string[];
}

/** 对上站点的一组、对不上的一组，各按名字排序（旧 `_pickupGroups()` + `_renderPickupChecks()`）。 */
function pickupGroups(
  candidates: BroadcastCandidate[],
  tourLabel: (value: string) => string,
): { matched: PickupGroup[]; unknown: PickupGroup[] } {
  const matched = new Map<string, BroadcastCandidate[]>();
  const unknown = new Map<string, BroadcastCandidate[]>();
  for (const c of candidates) {
    const into = c.pickupHotelName ? matched : unknown;
    const key = pickupKey(c);
    into.set(key, [...(into.get(key) ?? []), c]);
  }
  const build = (m: Map<string, BroadcastCandidate[]>, withRaws: boolean) =>
    [...m.keys()]
      .sort((a, b) => a.localeCompare(b))
      .map((name) => {
        const rows = m.get(name) ?? [];
        return {
          name,
          count: rows.length,
          tours: [
            ...new Set(rows.map((r) => tourLabel(r.tourType)).filter(Boolean)),
          ],
          raws: withRaws
            ? [
                ...new Set(
                  rows
                    .map((r) => (r.pickupLocation ?? "").trim())
                    .filter(
                      (raw) => raw && raw.toLowerCase() !== name.toLowerCase(),
                    ),
                ),
              ]
            : [],
        };
      });
  return { matched: build(matched, true), unknown: build(unknown, false) };
}

type Group = "all" | "pending" | "sent" | "general" | "mtlv";
type Mode = "tour" | "pickup";
type Channel = "both" | "sms" | "email";

/**
 * 模板接口挂了时的兜底（同旧页面那份内置副本）。用的时候弹窗里会明说。
 * ⚠️ Content Studio 里是空就是空，不能拿它顶上——只有接口失败才用。
 * 正文不写问候：后端 broadcast_send.sms_message 每条短信自动加 "Hi {first_name}, "（G151），写了客人会收到两遍（ae 2026-11-18）。
 */
const FALLBACK_TEMPLATES: BroadcastTemplate[] = [
  {
    name: "tour_cancelled",
    label: "Tour cancelled",
    body: "Your National Park Express tour on {tour_date} has been cancelled. Please contact us at 702-948-4190 for assistance.",
  },
  {
    name: "time_changed",
    label: "Pickup time updated",
    body: "Your pickup time for your National Park Express tour on {tour_date} has been updated. Please contact us at 702-948-4190 for details.",
  },
  {
    name: "weather_delay",
    label: "Weather delay",
    body: "Due to weather conditions your National Park Express tour on {tour_date} may experience delays. We will keep you updated.",
  },
  { name: "custom", label: "Custom message", body: "" },
];

const MTLV_GROUPS: readonly { value: Group; label: string; hint: string }[] = [
  {
    value: "general",
    label: "General",
    hint: "All guests in selected tours",
  },
  { value: "mtlv", label: "MTLV", hint: "MTLV eligible guests only" },
];

const GROUPS: readonly { value: Group; label: string; hint: string }[] = [
  {
    value: "all",
    label: "All",
    hint: "Everyone still on this tour (replied yes + no reply yet)",
  },
  { value: "pending", label: "Pending", hint: "No reply yet" },
  { value: "sent", label: "Confirmed", hint: "Guest replied yes" },
];

const CHANNELS: readonly { value: Channel; label: string }[] = [
  { value: "both", label: "Both" },
  { value: "sms", label: "SMS only" },
  { value: "email", label: "Email only" },
];

type Phase =
  | { kind: "edit"; error: string | null }
  /** 问后端谁已经收过这条一模一样的消息（G62）。 */
  | { kind: "checking" }
  | { kind: "confirm"; check: BroadcastCheckResult }
  | { kind: "sending"; check: BroadcastCheckResult }
  | { kind: "done"; result: BroadcastSendResult };

const SENT_AT = new Intl.DateTimeFormat("en-US", {
  timeZone: LA_TIME_ZONE,
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function sentWhen(iso: string): string {
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? iso : SENT_AT.format(t).replace(/\s/g, " ");
}

/**
 * 📣 群发：选产品 → 选人群 → 写消息（可套模板）→ 选渠道 → 核对收件人 → 确认后发送。
 * ⚠️ **真实**发短信 / 邮件给每位勾选的客人。
 */
export function BroadcastDialog({
  theme,
  module,
  templateSet,
  audience = "status",
  byPickup = false,
  tourDate,
  tours: toursProp,
  candidates,
  onClose,
  onSent,
  onUnauthorized,
}: {
  /** 照哪一页的旧弹窗画：门票页深色、Tour 页奶油色（Annie 2026-10-07：和旧版一模一样）。 */
  theme: "tickets" | "tour";
  module: "tickets" | "tour";
  templateSet: "tix" | "tour";
  /** 人群怎么分：status = All / Pending / Confirmed（门票页）；mtlv = General / MTLV（Tour 页）。 */
  audience?: "status" | "mtlv";
  /**
   * Step 1 多一个「By tour / By pickup location」切换（Tour 页，后端 2026-10-09 `a5b3bfd`）：
   * 按接站点选客人，不分团；发出去的 group_filter 是 'pickup'。每次打开都回到 By tour。
   */
  byPickup?: boolean;
  tourDate: string;
  /** 这天出现的产品；label 是屏幕上的短名（也存进群发记录）。 */
  tours: { value: string; label: string }[];
  candidates: BroadcastCandidate[];
  onClose: () => void;
  /** 发完（不论成败多少）：群发记录要重拉。 */
  onSent: () => void;
  onUnauthorized: () => void;
}) {
  const [templates, setTemplates] = useState<BroadcastTemplate[] | null>(null);
  const [signature, setSignature] = useState("");
  const [usingFallback, setUsingFallback] = useState(false);
  const [selectedTours, setSelectedTours] = useState<string[]>([]);
  const [mode, setMode] = useState<Mode>("tour");
  const [selectedPickups, setSelectedPickups] = useState<string[]>([]);
  const [group, setGroup] = useState<Group>(
    audience === "mtlv" ? "general" : "all",
  );
  const groups = audience === "mtlv" ? MTLV_GROUPS : GROUPS;
  const [templateName, setTemplateName] = useState("");
  // 12-10 群发 SMS / Email 分开写（preview https://claude.ai/artifact/M97pQokQ5m3Ckt7Eti3FBN ，Annie「群发分开写动手」）：
  // 两格，选模板时一起带出、都能改；Channel 只出要发的那格。
  const [body, setBody] = useState("");
  const [emailText, setEmailText] = useState("");
  const [channel, setChannel] = useState<Channel>("both");
  /** 取消勾选的收件人（默认全勾）。 */
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  const [phase, setPhase] = useState<Phase>({ kind: "edit", error: null });
  /** 收过这条消息、勾了 Send anyway 的订单号。 */
  const [anyway, setAnyway] = useState<ReadonlySet<string>>(() => new Set());
  const smsRef = useRef<HTMLTextAreaElement>(null);
  const emailRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let cancelled = false;
    fetchBroadcastTemplates(templateSet)
      .then((set) => {
        if (!cancelled) {
          setTemplates(set.templates);
          setSignature(set.signature);
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (isStatus(error, 401)) {
          onUnauthorized();
          return;
        }
        setTemplates(FALLBACK_TEMPLATES);
        setUsingFallback(true);
      });
    return () => {
      cancelled = true;
    };
  }, [templateSet, onUnauthorized]);

  // 打开时拍一份候选人快照：外面每分钟自动刷新，不能让 staff 没看过的人混进「Yes, send now」。
  const [snapshot] = useState(candidates);
  // 产品按钮也用打开时那份，和候选人对得上。
  const [tours] = useState(toursProp);

  const pickups = useMemo(
    () =>
      byPickup
        ? pickupGroups(
            snapshot,
            (v) => tours.find((t) => t.value === v)?.label ?? v,
          )
        : { matched: [], unknown: [] },
    [byPickup, snapshot, tours],
  );
  /** 勾选框的显示顺序（对上的在前、Not found 在后），也是存进群发记录的顺序。 */
  const pickupOrder = [...pickups.matched, ...pickups.unknown].map(
    (g) => g.name,
  );

  // 人群的唯一判据，计数和清单都从这里来。
  // 门票页只有 yes + pending 能收群发；Tour 页是所选团（或所选接站点）的全部客人（同旧页面，不按状态筛）。
  const pool = useMemo(
    () =>
      snapshot.filter(
        (c) =>
          (audience === "mtlv" || c.group !== null) &&
          (mode === "pickup"
            ? selectedPickups.includes(pickupKey(c))
            : selectedTours.includes(c.tourType)),
      ),
    [snapshot, selectedTours, selectedPickups, mode, audience],
  );
  const byGroup: Record<Group, BroadcastCandidate[]> = {
    all: pool,
    pending: pool.filter((c) => c.group === "pending"),
    sent: pool.filter((c) => c.group === "confirmed"),
    general: pool,
    mtlv: pool.filter((c) => c.mtlv),
  };
  const recipients = byGroup[group];
  const picked = recipients.filter((c) => !unticked.has(c.key));
  const wantSms = channel !== "email";
  const wantEmail = channel !== "sms";
  const smsReach = picked.filter((c) => c.phone).length;
  const emailReach = picked.filter((c) => c.email).length;

  const trimmed = body.trim();
  const emailTrimmed = emailText.trim();
  // 签名一份，两段后面都接（空的那段不接）。
  const withSignature = (t: string) =>
    t && signature ? `${t}\n${signature}` : t;
  const finalBody = withSignature(trimmed);
  const finalEmail = withSignature(emailTrimmed);
  const checkedNow =
    phase.kind === "confirm" || phase.kind === "sending" ? phase.check : null;
  // {confirm_link}（后端 fd3877f9）：check 之后没有链接的单（只留勾了的渠道）；Review 时字数也不算他们（他们的短信不发）。
  // Tracking 的 check 只带单号、后端按勾的渠道全算（booking_notes broadcast_check, check_address=False）⇒
  // 这里再按名单里有没有手机号 / 邮箱过滤：只列他本来能收到的渠道，一个都不剩的单不列（发送回包本来就按地址算）。
  const reachable = (list: readonly NoConfirmLink[]) =>
    list
      .map((x) => ({
        ...x,
        channels: x.channels.filter((ch) =>
          picked.some(
            (c) =>
              c.orderNumber === x.order_number &&
              !!(ch === "sms" ? c.phone : c.email).trim(),
          ),
        ),
      }))
      .filter((x) => x.channels.length);
  const noLink = reachable(
    tickedNoLink(checkedNow?.no_confirm_link, wantSms, wantEmail),
  );
  const noLinkOf = new Map(noLink.map((x) => [x.order_number, x.channels]));
  const maxLink = checkedNow?.confirm_link_max_chars ?? 0;
  /**
   * 这位客人的 {confirm_link} 估多长：编辑时按「前缀 + 单号 + -TC」；Review 后用后端回的 confirm_link_max_chars
   * （找到的链接里最长几个字，preview 第 6 节）。
   */
  const linkFor = (order: string) =>
    maxLink > 0
      ? CONFIRM_LINK_PREFIX.padEnd(maxLink, "x").slice(0, maxLink)
      : confirmLinkFor(order);
  // 照后端 broadcast_send.sms_overflow 算：每位有手机号的客人实际收到的短信（"Hi 名字, " + 展开 + 签名）取最紧的那条，
  // 坏字只查 staff 写的（含签名，挖掉 {first_name} {tour_date} {confirm_link}）。
  const sms = smsVerdict({
    typed: finalBody,
    finals: picked
      .filter((c) => c.phone && !noLinkOf.get(c.orderNumber)?.includes("sms"))
      .map((c) =>
        broadcastSmsText(
          finalBody,
          smsFirstName(c.firstName, c.name),
          tourDate,
          linkFor(c.orderNumber),
        ),
      ),
    placeholders: true,
    display: broadcastSmsText(
      finalBody,
      "Guest",
      tourDate,
      linkFor(picked[0]?.orderNumber ?? ""),
    ),
  });
  // 12-10（preview 已定第 5 条）：超了 / 有坏字不再自动改 Email only——SMS 格红字红框、Send 不能按，staff 自己改短或选 Email only。
  const smsBlocked = wantSms && trimmed !== "" && sms.over;
  const smsCounterText = `${sms.length.toLocaleString("en-US")} / ${sms.limit} chars`;

  function productLabel(): string {
    // By pickup location：存勾选的站点 / 原始写法，不是产品名（同旧页面，Annie 定）。
    if (mode === "pickup") {
      return pickupOrder
        .filter((name) => selectedPickups.includes(name))
        .join(", ")
        .slice(0, 200);
    }
    if (!selectedTours.length) return "";
    if (selectedTours.length === tours.length && tours.length > 1) return "All";
    return tours
      .filter((t) => selectedTours.includes(t.value))
      .map((t) => t.label)
      .join(", ")
      .slice(0, 200);
  }

  function validate(): string | null {
    if (wantSms && !trimmed) return EMPTY_SMS_TEXT;
    if (wantEmail && !emailTrimmed) return EMPTY_EMAIL_TEXT;
    if (smsBlocked) return "Shorten the SMS text, or choose Email only.";
    if (mode === "pickup") {
      if (!selectedPickups.length)
        return "Please select at least one pickup location.";
    } else if (!selectedTours.length) {
      return "Please select at least one tour.";
    }
    if (!picked.length) return "No recipients selected.";
    return null;
  }

  /** 确认之前问后端：勾的人里谁这个团期已经收过一模一样的消息（Manifests 发的也算）。 */
  async function check() {
    setPhase({ kind: "checking" });
    try {
      const result = await checkBroadcast({
        tour_date: tourDate,
        message_body: wantSms ? finalBody : "",
        ...(wantEmail ? { email_body: finalEmail } : {}),
        order_numbers: [...new Set(picked.map((c) => c.orderNumber))],
        send_sms: wantSms,
        send_email: wantEmail,
      });
      setAnyway(new Set());
      setPhase({ kind: "confirm", check: result });
    } catch (error) {
      if (isStatus(error, 401)) {
        onUnauthorized();
        return;
      }
      setPhase({
        kind: "edit",
        error: `Could not check who already got this message: ${describeError(error)}`,
      });
    }
  }

  async function send(checked: BroadcastCheckResult) {
    setPhase({ kind: "sending", check: checked });
    const again = checked.already_sent
      .map((s) => s.order_number)
      .filter((o) => anyway.has(o));
    try {
      const result = await sendBroadcast({
        ...(again.length
          ? { send_anyway: again, preview_at: checked.checked_at }
          : {}),
        module,
        // By pickup location 存 'pickup'（Broadcasting Log 显示绿色 Pickup 标签），不再分 General / MTLV。
        group_filter: mode === "pickup" ? "pickup" : group,
        status_filter: "all",
        tour_date: tourDate,
        product_label: productLabel(),
        template_name:
          templates
            ?.find((t) => t.name === templateName)
            ?.label.slice(0, 200) || null,
        message_body: wantSms ? finalBody : "",
        ...(wantEmail ? { email_body: finalEmail } : {}),
        recipients: picked.map((c) => ({
          order_number: c.orderNumber,
          customer_name: c.name,
          first_name: c.firstName,
          phone: c.phone,
          email: c.email,
        })),
        send_sms: wantSms,
        send_email: wantEmail,
      });
      setPhase({ kind: "done", result });
      onSent();
    } catch (error) {
      if (isStatus(error, 401)) {
        onUnauthorized();
        return;
      }
      // 409：同一团期别人正在群发，后端什么都没发（G62）。
      if (isStatus(error, 409)) {
        setPhase({
          kind: "edit",
          error: `Nothing was sent: ${describeError(error)}`,
        });
        return;
      }
      // 请求失败时后端有可能已经发出一部分：让 staff 先去核对，别直接再发。
      setPhase({
        kind: "edit",
        error: `Send failed: ${describeError(error)}. Some messages may already have gone out — check the Send Log before sending again.`,
      });
      onSent();
    }
  }

  const titleId = "broadcast-title";
  const busy = phase.kind === "sending" || phase.kind === "checking";
  const checked = checkedNow;
  // 12-10 按渠道查重：只算这次勾了的渠道；收过的那样跳过、没收过的照发，两样都收过 = 整单跳过。
  const already = (checked?.already_sent ?? []).filter((s) =>
    alreadyGot(s).some((ch) => (ch === "sms" ? wantSms : wantEmail)),
  );
  const alreadyOf = new Map<string, BroadcastAlreadySent>(
    already.map((s) => [s.order_number, s]),
  );
  /** 这一单这一样会不会发（没收过，或勾了 Send anyway；用到 {confirm_link} 的渠道还要有链接）。 */
  const goes = (order: string, ch: "sms" | "email") => {
    if (noLinkOf.get(order)?.includes(ch)) return false;
    const a = alreadyOf.get(order);
    return !a || anyway.has(order) || !alreadyGot(a).includes(ch);
  };
  const noLinkText = noLinkNote(noLink.length, {
    smsUses: wantSms && usesConfirmLink(finalBody),
    emailUses: wantEmail && usesConfirmLink(finalEmail),
    sendSms: wantSms,
    sendEmail: wantEmail,
  });
  const willGet = picked.filter(
    (c) =>
      (wantSms && goes(c.orderNumber, "sms")) ||
      (wantEmail && goes(c.orderNumber, "email")),
  );
  const allAgain =
    already.length > 0 && already.every((s) => anyway.has(s.order_number));
  const nameOf = new Map(picked.map((c) => [c.orderNumber, c.name]));
  const toggleAgain = (orders: string[], on: boolean) =>
    setAnyway((prev) => {
      const next = new Set(prev);
      for (const o of orders)
        if (on) next.add(o);
        else next.delete(o);
      return next;
    });
  const skin = theme === "tickets" ? TICKETS_SKIN : TOUR_SKIN;
  /** 发完：没有确认链接、那个渠道没发的单（只留勾了的、他本来能收到的渠道）。 */
  const doneNoLink =
    phase.kind === "done"
      ? reachable(
          tickedNoLink(phase.result.no_confirm_link, wantSms, wantEmail),
        )
      : [];
  // 置顶 109 W3（后端 ceba9aaa）：后端带逐单 results 就按客人写 Sent / Failed / No contact；旧后端 = null，照旧写渠道计数。
  const doneOutcomes =
    phase.kind === "done" && Array.isArray(phase.result.results)
      ? phase.result.results.map((r) => {
          const o = resolveOutcome(r, {
            sms: legacyChannel(r.sms_status, wantSms),
            email: legacyChannel(r.email_status, wantEmail),
          });
          return {
            order: r.order_number,
            name: nameOf.get(r.order_number) ?? "",
            ...o,
            smsReason: failedReason(r.sms_status),
            emailReason: failedReason(r.email_status),
          };
        })
      : null;

  return (
    <ModalShell
      titleId={titleId}
      onDismiss={busy ? undefined : onClose}
      overlayClassName={skin.overlay}
      panelClassName={skin.panel}
    >
      <div className={cn("flex items-center px-[18px] py-3.5", skin.head)}>
        <h2
          id={titleId}
          className={cn("flex-1 text-[15px] font-bold", skin.headText)}
        >
          📣 Broadcast message
        </h2>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          disabled={busy}
          className="cursor-pointer text-[22px] leading-none text-black/40 disabled:opacity-50"
        >
          ×
        </button>
      </div>

      {phase.kind === "done" ? (
        <>
          <div
            className={cn(
              "flex flex-col gap-2 px-[18px] py-4 text-[13px]",
              skin.text,
            )}
          >
            <p className="font-semibold">
              {phase.result.broadcast_id === null
                ? "Nothing was sent: everyone already got this message."
                : doneOutcomes?.length &&
                    !doneOutcomes.some((o) => o.outcome === "sent")
                  ? "No message went out. See below."
                  : "Broadcast sent."}
            </p>
            {phase.result.skipped?.length ? (
              <p data-broadcast-skipped>
                Skipped {phase.result.skipped.length} (already got this
                message): {phase.result.skipped.map(skippedLabel).join(", ")}.
              </p>
            ) : null}
            {doneNoLink.length ? (
              <p data-broadcast-no-link-result>
                {noLinkResultLine(doneNoLink, (o) => nameOf.get(o) ?? "")}
              </p>
            ) : null}
            {doneOutcomes ? (
              <BroadcastOutcomeLines
                outcomes={doneOutcomes}
                noLink={doneNoLink}
                skipped={phase.result.skipped ?? []}
              />
            ) : null}
            {wantSms && !doneOutcomes ? (
              <p>
                SMS: {phase.result.sms_sent} sent,{" "}
                <span className={phase.result.sms_failed ? skin.failText : ""}>
                  {phase.result.sms_failed} failed
                </span>
              </p>
            ) : null}
            {wantEmail && !doneOutcomes ? (
              <p>
                Email: {phase.result.email_sent} sent,{" "}
                <span
                  className={phase.result.email_failed ? skin.failText : ""}
                >
                  {phase.result.email_failed} failed
                </span>
              </p>
            ) : null}
          </div>
          <div
            className={cn(
              "flex justify-end gap-2 border-t px-[18px] py-3",
              skin.footBorder,
            )}
          >
            <button type="button" onClick={onClose} className={skin.sendBtn}>
              Done
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto px-[18px] py-4">
            <Step
              title={
                byPickup
                  ? "Step 1 — Select recipients"
                  : "Step 1 — Select tours"
              }
              className={skin.step}
            >
              {byPickup ? (
                <div className="mb-2.5 flex gap-3.5">
                  {(
                    [
                      ["tour", "By tour"],
                      ["pickup", "By pickup location"],
                    ] as const
                  ).map(([value, label]) => (
                    <label
                      key={value}
                      className={cn(
                        "flex cursor-pointer items-center gap-[5px] text-[12px]",
                        skin.text,
                      )}
                    >
                      <input
                        type="radio"
                        name="broadcast-mode"
                        value={value}
                        checked={mode === value}
                        disabled={phase.kind !== "edit"}
                        onChange={() => setMode(value)}
                        style={{ accentColor: skin.accent }}
                      />{" "}
                      {label}
                    </label>
                  ))}
                </div>
              ) : null}
              {mode === "pickup" ? (
                <PickupChecks
                  groups={pickups}
                  order={pickupOrder}
                  selected={selectedPickups}
                  disabled={phase.kind !== "edit"}
                  onChange={setSelectedPickups}
                />
              ) : (
                <>
                  <div className="mb-1.5 flex flex-wrap gap-1.5">
                    <Chip
                      checked={
                        tours.length > 0 &&
                        selectedTours.length === tours.length
                      }
                      disabled={phase.kind !== "edit"}
                      onChange={(on) =>
                        setSelectedTours(on ? tours.map((t) => t.value) : [])
                      }
                      label="All"
                      className={skin.allChip}
                      textClassName={skin.allChipText}
                      accent={skin.accent}
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {tours.map((t) => (
                      <Chip
                        key={t.value}
                        checked={selectedTours.includes(t.value)}
                        disabled={phase.kind !== "edit"}
                        onChange={(on) =>
                          setSelectedTours((list) =>
                            on
                              ? [...list, t.value]
                              : list.filter((v) => v !== t.value),
                          )
                        }
                        label={t.label}
                        // 两页的产品勾选都是白底黄边（旧页面就是这样，门票页的深色弹窗里也是）。
                        className="border-[#e8b84b] bg-paper"
                        textClassName="text-[12px] text-[#7a4f00]"
                        accent="#ee8e00"
                      />
                    ))}
                    {tours.length === 0 ? (
                      <span className={cn("text-[12px]", skin.muted)}>
                        No tours on this date.
                      </span>
                    ) : null}
                  </div>
                </>
              )}
            </Step>

            <Step title="Step 2 — Recipients" className={skin.step}>
              <div className="flex gap-2">
                {groups.map((g) => (
                  <label
                    key={g.value}
                    className={cn(
                      "flex flex-1 cursor-pointer items-center gap-1.5 rounded-[7px] border px-3.5 py-[7px]",
                      group === g.value ? skin.radioOn : skin.radioOff,
                    )}
                  >
                    <input
                      type="radio"
                      name="broadcast-group"
                      value={g.value}
                      checked={group === g.value}
                      disabled={phase.kind !== "edit"}
                      onChange={() => setGroup(g.value)}
                      style={{ accentColor: skin.accent }}
                    />
                    <span>
                      <span
                        className={cn(
                          "block text-[13px] font-medium",
                          skin.radioTitle,
                        )}
                      >
                        {g.label}
                      </span>
                      <span className={cn("block text-[11px]", skin.muted)}>
                        {g.hint}
                      </span>
                    </span>
                    <span
                      className={cn(
                        "ml-auto text-[12px] whitespace-nowrap",
                        skin.muted,
                      )}
                    >
                      {byGroup[g.value].length} guests
                    </span>
                  </label>
                ))}
              </div>
            </Step>

            <Step title="Step 3 — Message" className={skin.step}>
              {usingFallback ? (
                <p
                  className={cn(
                    "mb-2 rounded-md border px-2.5 py-[7px] text-[11px] leading-[1.5]",
                    skin.warnBox,
                  )}
                >
                  ⚠️ Couldn&rsquo;t load templates from Content Studio — showing
                  built-in defaults. Any edits made in Content Studio are{" "}
                  <b>not</b> shown here. You can still type a message and send.
                </p>
              ) : null}
              <SelectMenu
                aria-label="Template"
                value={String(templateName)}
                options={[
                  {
                    value: "",
                    label: String(
                      templates === null
                        ? "Loading templates…"
                        : "— Select template —",
                    ),
                  },
                  ...(templates ?? []).map((t) => ({
                    value: String(t.name),
                    label: String(t.label),
                  })),
                ]}
                disabled={phase.kind !== "edit" || templates === null}
                onChange={(next) => {
                  setTemplateName(next);
                  const t = templates?.find((x) => x.name === next);
                  if (t) {
                    setBody(t.body);
                    setEmailText(templateEmailBody(t));
                  }
                }}
                className={cn(
                  "mb-2 w-full rounded-md border px-2.5 py-[7px] text-[13px]",
                  skin.select,
                )}
              />
              {wantSms ? (
                <div data-broadcast-sms-box className="mb-2">
                  <label
                    htmlFor="broadcast-sms-text"
                    className={cn("mb-0.5 block text-[11.5px] font-bold", skin.text)}
                  >
                    SMS text
                  </label>
                  <textarea
                    ref={smsRef}
                    id="broadcast-sms-text"
                    aria-label="SMS text"
                    value={body}
                    disabled={phase.kind !== "edit"}
                    onChange={(event) => setBody(event.target.value)}
                    rows={3}
                    placeholder="SMS text... (supports {first_name}, {tour_date} and {confirm_link})"
                    className={cn(
                      "block w-full resize-y rounded-md border px-2.5 py-2 font-[inherit] text-[13px]",
                      skin.textarea,
                      (smsBlocked ||
                        (phase.kind === "edit" &&
                          phase.error === EMPTY_SMS_TEXT)) &&
                        "border-[#dc2626] outline outline-1 outline-[#dc2626]",
                    )}
                  />
                  {phase.kind === "edit" ? (
                    <InsertBar
                      vars={BROADCAST_SMS_VARS}
                      tone={theme === "tickets" ? "dark" : "light"}
                      onInsert={(v) => insertAtCursor(smsRef, body, setBody, v)}
                    />
                  ) : null}
                  {trimmed ? (
                    <p
                      data-sms-count
                      className={cn(
                        "mt-1 text-[11px]",
                        sms.over
                          ? "font-semibold text-[#c0392b]"
                          : skin.counter,
                      )}
                    >
                      {smsCounterText}
                    </p>
                  ) : null}
                  {smsBlocked ? (
                    <SmsProblem
                      typed={finalBody}
                      verdict={sms}
                      placeholders
                      choose
                      counted={'counting the "Hi (name)," greeting, the signature and the longest guest name'}
                      tail={
                        picked.length - emailReach
                          ? `${picked.length - emailReach} selected guest(s) have no email and will not get it.`
                          : null
                      }

                      onReplace={
                        phase.kind === "edit"
                          ? () => setBody((b) => toPlainSms(b))
                          : undefined
                      }
                      dark={theme === "tickets"}
                    />
                  ) : null}
                </div>
              ) : null}
              {wantEmail ? (
                <div data-broadcast-email-box>
                  <label
                    htmlFor="broadcast-email-text"
                    className={cn("mb-0.5 block text-[11.5px] font-bold", skin.text)}
                  >
                    Email text
                  </label>
                  <textarea
                    ref={emailRef}
                    id="broadcast-email-text"
                    aria-label="Email text"
                    value={emailText}
                    disabled={phase.kind !== "edit"}
                    onChange={(event) => setEmailText(event.target.value)}
                    rows={5}
                    placeholder="Email text... (supports {full_name}, {tour_date} and {confirm_link})"
                    className={cn(
                      "block w-full resize-y rounded-md border px-2.5 py-2 font-[inherit] text-[13px]",
                      skin.textarea,
                      phase.kind === "edit" &&
                        phase.error === EMPTY_EMAIL_TEXT &&
                        "border-[#dc2626] outline outline-1 outline-[#dc2626]",
                    )}
                  />
                  {phase.kind === "edit" ? (
                    <InsertBar
                      vars={BROADCAST_EMAIL_VARS}
                      tone={theme === "tickets" ? "dark" : "light"}
                      onInsert={(v) =>
                        insertAtCursor(emailRef, emailText, setEmailText, v)
                      }
                    />
                  ) : null}
                </div>
              ) : null}
              <p className={cn("mt-1 text-[11px]", skin.muted)}>
                {[
                  wantSms
                    ? "SMS supports {first_name}, {tour_date} and {confirm_link}"
                    : "",
                  wantEmail
                    ? "Email supports {full_name}, {tour_date} and {confirm_link}"
                    : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
                {signature ? " · the signature is added automatically" : ""}
              </p>
            </Step>

            <Step title="Step 4 — Channel" className={skin.step}>
              <div className="flex gap-1.5">
                {CHANNELS.map((c) => (
                  <button
                    key={c.value}
                    type="button"
                    aria-pressed={channel === c.value}
                    disabled={phase.kind !== "edit"}
                    onClick={() => {
                      setChannel(c.value);
                      if (phase.kind === "edit" && phase.error)
                        setPhase({ kind: "edit", error: null });
                    }}
                    className={cn(
                      "cursor-pointer rounded-md px-4 py-[7px] text-[12px] disabled:cursor-not-allowed",
                      channel === c.value
                        ? cn("border border-transparent font-bold", skin.active)
                        : cn("border font-semibold", skin.idle),
                    )}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </Step>

            <div
              data-recipient-list
              className={cn(
                "overflow-y-auto rounded-lg border px-3 py-2.5",
                skin.listBox,
              )}
            >
              <div
                className={cn(
                  "mb-[5px] flex items-center gap-3 text-[12px]",
                  skin.listCount,
                )}
              >
                <span>{recipients.length} recipient(s)</span>
                {/* 全选（Annie 2026-10-13：所有发送表格都要全选 / 单选）。只管这一组名单里的人。 */}
                {recipients.length ? (
                  <label className="inline-flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      data-select-all
                      checked={picked.length === recipients.length}
                      disabled={phase.kind !== "edit"}
                      style={{ accentColor: skin.accent }}
                      onChange={(event) =>
                        setUnticked((set) => {
                          const next = new Set(set);
                          for (const c of recipients)
                            if (event.target.checked) next.delete(c.key);
                            else next.add(c.key);
                          return next;
                        })
                      }
                    />
                    Select all
                  </label>
                ) : null}
              </div>
              <div className="flex flex-col gap-[3px]">
                {recipients.map((c) => (
                  <label
                    key={c.key}
                    className={cn(
                      "flex items-center gap-2 rounded border px-1.5 py-[3px] text-[12px] max-sm:flex-wrap max-sm:gap-y-0",
                      skin.listItem,
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={!unticked.has(c.key)}
                      disabled={phase.kind !== "edit"}
                      style={{ accentColor: skin.accent }}
                      onChange={(event) =>
                        setUnticked((set) => {
                          const next = new Set(set);
                          if (event.target.checked) next.delete(c.key);
                          else next.add(c.key);
                          return next;
                        })
                      }
                    />
                    <span className={cn("flex-1 font-medium", skin.listName)}>
                      {c.name || "—"}
                    </span>
                    {/* Tour 页每行多一段（Annie 2026-11-17「按tour选的时候，每个订单带上它的pick up location，选loction的订单带上tour的名字」，
                        样稿 1A / 2A / 3A）：By tour 写接站点 · 时间，By pickup location 写团全名 · 时间；空的灰色斜体。
                        电脑上排在联系方式前面；手机上挪到名字下面第二行，不截断。 */}
                    {byPickup ? <RecipientLabel c={c} mode={mode} /> : null}
                    <span className={cn("text-[11px]", skin.listContact)}>
                      {c.phone || c.email || "—"}
                    </span>
                  </label>
                ))}
              </div>
            </div>
            <p className={cn("text-[12px]", skin.text)}>
              {picked.length ? (
                <>
                  Will send:{" "}
                  {wantSms ? (
                    <>
                      📱 SMS <b>{smsReach}</b>
                    </>
                  ) : null}
                  {wantSms && wantEmail ? " · " : null}
                  {wantEmail ? (
                    <>
                      ✉ Email <b>{emailReach}</b>
                    </>
                  ) : null}
                  <span className={skin.summaryExtra}>
                    {"  "}({picked.length} of {recipients.length} selected
                    {wantSms && picked.length - smsReach
                      ? ` · ${picked.length - smsReach} no phone`
                      : ""}
                    {wantEmail && picked.length - emailReach
                      ? ` · ${picked.length - emailReach} no email`
                      : ""}
                    )
                  </span>
                </>
              ) : recipients.length ? (
                <span className={skin.noneSelected}>
                  No recipients selected.
                </span>
              ) : null}
            </p>
          </div>

          <div
            className={cn(
              "flex flex-col gap-2 border-t px-[18px] py-3",
              skin.footBorder,
            )}
          >
            {phase.kind === "edit" && phase.error ? (
              <p
                role="alert"
                className={cn(
                  "rounded-md border px-2.5 py-[7px] text-[12px]",
                  skin.warnBox,
                )}
              >
                {phase.error}
              </p>
            ) : null}
            {checked ? (
              <div
                className={cn(
                  "rounded-md border px-3 py-2 text-[13px]",
                  skin.confirmBox,
                )}
              >
                <p className="font-semibold">
                  {willGet.length || !already.length
                    ? `Send this message to ${willGet.length} guest(s) now?`
                    : "Everyone already got this message. Tick Send anyway to send it again."}
                </p>
                {/* 12-10：确认时两段都看得到（preview ③）。 */}
                <div data-broadcast-confirm-texts className="my-1.5 flex flex-col gap-1 text-[12px]">
                  {wantSms ? (
                    <div>
                      <b className="text-[11px]">SMS text</b>
                      <p className="line-clamp-3 whitespace-pre-wrap">{finalBody}</p>
                    </div>
                  ) : null}
                  {wantEmail ? (
                    <div>
                      <b className="text-[11px]">Email text</b>
                      <p className="line-clamp-3 whitespace-pre-wrap">{finalEmail}</p>
                    </div>
                  ) : null}
                </div>
                {already.length ? (
                  <div data-broadcast-already className="my-1.5">
                    <p>
                      {already.length} already got the same text for this tour
                      date. What they already got is skipped unless you tick
                      Send anyway. Anything they have not got still goes out.
                    </p>
                    <label className="mt-1 inline-flex cursor-pointer items-center gap-1.5 text-[12px] font-semibold">
                      <input
                        type="checkbox"
                        checked={allAgain}
                        disabled={busy}
                        style={{ accentColor: skin.accent }}
                        onChange={(event) =>
                          toggleAgain(
                            already.map((s) => s.order_number),
                            event.target.checked,
                          )
                        }
                      />
                      Send anyway (all)
                    </label>
                    <div className="mt-1 flex flex-col gap-[3px]">
                      {already.map((s) => (
                        <label
                          key={s.order_number}
                          data-already={s.order_number}
                          className="flex cursor-pointer flex-wrap items-center gap-2 rounded border border-[#f0d080] bg-[#fff8e1] px-1.5 py-[3px] text-[12px] text-[#7C4A00]"
                        >
                          <input
                            type="checkbox"
                            data-anyway={s.order_number}
                            checked={anyway.has(s.order_number)}
                            disabled={busy}
                            style={{ accentColor: skin.accent }}
                            onChange={(event) =>
                              toggleAgain(
                                [s.order_number],
                                event.target.checked,
                              )
                            }
                          />
                          <span className="font-medium text-[#1a1a1a]">
                            {nameOf.get(s.order_number) || s.order_number}
                          </span>
                          <span className="rounded-md bg-[#FAEEDA] px-1.5 py-0.5 text-[10px] text-[#BA7517]">
                            Sent by {s.sent_by || "staff"} on{" "}
                            {sentWhen(s.sent_at)}
                          </span>
                          <span data-already-got className="text-[11px]">
                            {alreadyGotLine(s, wantSms, wantEmail)}
                          </span>
                          <span className="ml-auto text-[11px]">
                            Send anyway
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                ) : null}
                {noLink.length ? (
                  <div data-broadcast-no-link className="my-1.5">
                    <p>
                      <PhoneOneLine>
                        <b>{noLinkText.head}</b> {noLinkText.body}
                      </PhoneOneLine>
                    </p>
                    <div className="mt-1 flex flex-col gap-[3px]">
                      {noLink.map((x) => (
                        <div
                          key={x.order_number}
                          data-no-link={x.order_number}
                          className="flex flex-wrap items-center gap-2 rounded border border-[#f0d080] bg-[#fff8e1] px-1.5 py-[3px] text-[12px] text-[#7C4A00]"
                        >
                          <span className="font-medium text-[#1a1a1a]">
                            {nameOf.get(x.order_number) || x.order_number}
                          </span>
                          <span className="text-[11px]">{x.order_number}</span>
                          <span data-no-link-channels className="text-[11px]">
                            Not sent: {channelList(x.channels)}
                          </span>
                          <span data-no-link-why className="ml-auto text-[11px]">
                            {x.reason}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
                {willGet.length ? (
                  <p>
                    {[
                      wantSms
                        ? `${willGet.filter((c) => c.phone && goes(c.orderNumber, "sms")).length} SMS`
                        : null,
                      wantEmail
                        ? `${willGet.filter((c) => c.email && goes(c.orderNumber, "email")).length} email(s)`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" and ")}{" "}
                    will go out. This cannot be undone.
                  </p>
                ) : null}
                {picked.length !== recipients.length ? (
                  <p className={cn("mt-1", skin.failText)}>
                    {recipients.length - picked.length} selected recipient(s)
                    will NOT receive this message.
                  </p>
                ) : null}
              </div>
            ) : null}
            <div className="flex justify-end gap-2">
              {phase.kind === "edit" ? (
                <>
                  <button
                    type="button"
                    onClick={onClose}
                    className={skin.cancelBtn}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const problem = validate();
                      if (problem) setPhase({ kind: "edit", error: problem });
                      else void check();
                    }}
                    disabled={smsBlocked}
                    title={
                      smsBlocked
                        ? "Shorten the SMS text, or choose Email only."
                        : undefined
                    }
                    className={skin.sendBtn}
                  >
                    📣 Send broadcast
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setPhase({ kind: "edit", error: null })}
                    disabled={busy}
                    className={skin.cancelBtn}
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={() => checked && void send(checked)}
                    disabled={busy || !checked || !willGet.length || smsBlocked}
                    className={skin.sendBtn}
                  >
                    {phase.kind === "checking"
                      ? "Checking…"
                      : phase.kind === "sending"
                        ? "Sending…"
                        : "Yes, send now"}
                  </button>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </ModalShell>
  );
}

/** 名单一行的接站点（By tour）或团名（By pickup location）+ 接客时间。 */
function RecipientLabel({
  c,
  mode,
}: {
  c: BroadcastCandidate;
  mode: string;
}) {
  const main =
    mode === "pickup"
      ? (c.tourName ?? "")
      : c.pickupHotelName || (c.pickupLocation ?? "").trim();
  return (
    <span
      data-recipient-label={mode === "pickup" ? "tour" : "pickup"}
      className={cn(
        "text-[11px] whitespace-nowrap max-sm:order-last max-sm:basis-full max-sm:pl-[21px] max-sm:whitespace-normal",
        main ? "text-[#8a6d1f]" : "text-[#a08a64] italic",
      )}
    >
      {main
        ? `${main}${c.pickupTime ? ` · ${c.pickupTime}` : ""}`
        : mode === "pickup"
          ? "No tour set"
          : "No pickup on file"}
    </span>
  );
}

/** 门票页的群发弹窗：深色（tracking_tickets.html #broadcastOverlay）。 */
const TICKETS_SKIN = {
  overlay: "bg-black/70",
  panel:
    "flex max-h-[90vh] w-[580px] max-w-[95vw] flex-col overflow-hidden rounded-[14px] border border-white/15 bg-[#111a2b]",
  head: "bg-[linear-gradient(135deg,#f7cf6d,#f4b23c)]",
  headText: "text-[#2c1b00]",
  step: "text-white/40",
  text: "text-[#d9e8ff]",
  muted: "text-white/40",
  accent: "#f4b23c",
  allChip: "border-white/15 bg-white/[.08]",
  allChipText: "text-[12px] font-semibold text-[#d9e8ff]",
  radioOn: "border-white/15 bg-white/[.08]",
  radioOff: "border-white/15 bg-white/[.04]",
  radioTitle: "text-[#d9e8ff]",
  warnBox: "border-[#f87171] bg-[rgba(220,38,38,.18)] text-[#fecaca]",
  select: "border-white/15 bg-[#1e2d45] text-[#d9e8ff]",
  textarea: "border-white/15 bg-white/[.07] text-white",
  counter: "text-white/45",
  active: "bg-[linear-gradient(135deg,#f7cf6d,#f4b23c)] text-[#2c1b00]",
  idle: "border-white/15 bg-white/[.08] text-[#d9e8ff]",
  listBox: "max-h-[220px] border-white/[.12] bg-white/[.04]",
  listCount: "text-white/50",
  listItem: "border-white/10 bg-white/[.06]",
  listName: "text-[#d9e8ff]",
  listContact: "text-white/40",
  summaryExtra: "text-white/45",
  noneSelected: "text-[#f4b23c]",
  footBorder: "border-white/10",
  confirmBox:
    "border-[rgba(244,178,60,.45)] bg-[rgba(244,178,60,.12)] text-[#f7cf6d]",
  failText: "font-semibold text-[#f87171]",
  cancelBtn:
    "cursor-pointer rounded-md border border-white/15 bg-white/[.08] px-4 py-[7px] text-[13px] text-[#d9e8ff] disabled:opacity-50",
  sendBtn:
    "cursor-pointer rounded-md border-none bg-[linear-gradient(135deg,#f7cf6d,#f4b23c)] px-[18px] py-[7px] text-[13px] font-bold text-[#2c1b00] disabled:opacity-60",
};

/** Tour 页的群发弹窗：奶油色（tracking_tour.html #broadcastOverlay）。 */
const TOUR_SKIN: typeof TICKETS_SKIN = {
  overlay: "bg-black/45",
  panel:
    "flex max-h-[90vh] w-[580px] max-w-[95vw] flex-col overflow-hidden rounded-[12px] border border-[#e8b84b] bg-[#FFFDF5]",
  head: "bg-[linear-gradient(135deg,#ffce21,#ee8e00)]",
  headText: "text-[#1a1a1a]",
  step: "text-[#b86a00]",
  text: "text-[#7a4f00]",
  muted: "text-[#b86a00]",
  accent: "#ee8e00",
  allChip: "border-[#e8b84b] bg-[#fff3cd]",
  allChipText: "text-[12px] font-semibold text-[#7a4f00]",
  radioOn: "border-[#e8b84b] bg-[#fff3cd]",
  radioOff: "border-[#e8b84b] bg-[#FFFDF5]",
  radioTitle: "text-[#7a4f00]",
  warnBox: "border-[#dc2626] bg-[#fef2f2] text-[#991b1b]",
  select: "border-[#e8b84b] bg-paper text-[#7a4f00]",
  textarea: "border-[#e8b84b] bg-paper text-[#1a1a1a]",
  counter: "text-[#a07a3a]",
  active: "bg-[linear-gradient(135deg,#ffce21,#ee8e00)] text-[#1a1a1a]",
  idle: "border-[#e8b84b] bg-paper text-[#7a4f00]",
  listBox: "max-h-[150px] border-[#e8b84b] bg-[#fff8e1]",
  listCount: "text-[#b86a00]",
  listItem: "border-[#e8b84b] bg-paper",
  listName: "text-[#1a1a1a]",
  listContact: "text-[#b86a00]",
  summaryExtra: "text-[#a07a3a]",
  noneSelected: "font-semibold text-[#b45309]",
  footBorder: "border-[#f5e6c8]",
  confirmBox: "border-[#e8b84b] bg-[#fff3cd] text-[#7a4f00]",
  failText: "font-semibold text-[#dc2626]",
  cancelBtn:
    "cursor-pointer rounded-md border border-[#e8b84b] bg-paper px-4 py-[7px] text-[13px] text-[#7a4f00] disabled:opacity-50",
  sendBtn:
    "cursor-pointer rounded-md border-none bg-[linear-gradient(135deg,#ffce21,#ee8e00)] px-[18px] py-[7px] text-[13px] font-bold text-[#1a1a1a] disabled:opacity-60",
};

function Step({
  title,
  className,
  children,
}: {
  title: string;
  className: string;
  children: ReactNode;
}) {
  return (
    <section>
      <h3
        className={cn(
          "mb-2 text-[11px] font-semibold tracking-[.05em] uppercase",
          className,
        )}
      >
        {title}
      </h3>
      {children}
    </section>
  );
}

/**
 * By pickup location 的勾选（旧 tracking_tour.html `#bcast-step1-pickup`）：All、对上 Settings 的站点
 * （人数 · 哪几个团、Also written as 其他写法）、对不上的放在「Not found in Settings → Pickup Locations」下面。
 */
function PickupChecks({
  groups,
  order,
  selected,
  disabled,
  onChange,
}: {
  groups: { matched: PickupGroup[]; unknown: PickupGroup[] };
  order: string[];
  selected: string[];
  disabled: boolean;
  onChange: (next: string[]) => void;
}) {
  function toggle(name: string, on: boolean) {
    onChange(
      on
        ? order.filter((n) => n === name || selected.includes(n))
        : selected.filter((n) => n !== name),
    );
  }
  const box = (name: string) => (
    <input
      type="checkbox"
      value={name}
      checked={selected.includes(name)}
      disabled={disabled}
      onChange={(event) => toggle(name, event.target.checked)}
      style={{ accentColor: "#ee8e00" }}
    />
  );
  return (
    <div data-pickup-checks>
      <div className="mb-1.5 flex flex-wrap gap-1.5">
        <Chip
          checked={order.length > 0 && selected.length === order.length}
          disabled={disabled}
          onChange={(on) => onChange(on ? order : [])}
          label="All"
          className="border-[#e8b84b] bg-[#fff3cd]"
          textClassName="text-[12px] font-semibold text-[#7a4f00]"
          accent="#ee8e00"
        />
      </div>
      <div className="flex flex-col gap-[5px]">
        {groups.matched.map((g) => (
          <label
            key={g.name}
            data-pickup={g.name}
            className="block cursor-pointer rounded-lg border border-[#e8b84b] bg-paper px-2.5 py-1.5"
          >
            <span className="flex items-center gap-1.5">
              {box(g.name)}
              <span className="text-[12px] font-semibold text-[#1a1a1a]">
                {g.name}
              </span>
              <span className="ml-auto text-[11px] whitespace-nowrap text-[#b86a00]">
                {g.count} guest(s) · {g.tours.join(", ")}
              </span>
            </span>
            {g.raws.length ? (
              <span className="mt-0.5 ml-6 block text-[11px] text-[#3B6D11]">
                Also written as: {g.raws.join(", ")}
              </span>
            ) : null}
          </label>
        ))}
        {groups.matched.length === 0 ? (
          <div className="text-[12px] text-[#1a1a1a]">
            No guests for this date.
          </div>
        ) : null}
      </div>
      {groups.unknown.length ? (
        <div data-pickup-unknown className="mt-2.5">
          <div className="mb-[5px] text-[11px] font-semibold text-[#9a6b1f]">
            Not found in Settings &rarr; Pickup Locations
          </div>
          <div className="flex flex-col gap-[5px]">
            {groups.unknown.map((g) => (
              <label
                key={g.name}
                data-pickup={g.name}
                className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#e8b84b] bg-paper px-2.5 py-[5px]"
              >
                {box(g.name)}
                <span className="text-[12px] text-[#1a1a1a]">{g.name}</span>
                <span className="ml-auto text-[11px] text-[#b86a00]">
                  {g.count} guest(s)
                </span>
              </label>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Chip({
  checked,
  disabled,
  onChange,
  label,
  className,
  textClassName,
  accent,
}: {
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  className: string;
  textClassName: string;
  accent: string;
}) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-center gap-[5px] rounded-[20px] border px-2.5 py-[3px]",
        className,
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        style={{ accentColor: accent }}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className={textClassName}>{label}</span>
    </label>
  );
}

/** 群发结果一位客人（置顶 109 W3）。 */
interface BroadcastOutcome {
  order: string;
  name: string;
  outcome: GuestOutcome;
  sms: ChannelOutcome;
  email: ChannelOutcome;
  smsReason: string;
  emailReason: string;
}

/**
 * 群发结果（置顶 109 W3，全站同一口径）：一行 Sent 绿 / Failed 红 / No contact 灰（Not sent 有才出）；
 * 下面只列要处理的：发失败的单红字带原因；两个渠道都没地址的、只缺一个渠道的灰字 No contact / No number / No email。
 */
function BroadcastOutcomeLines({
  outcomes,
  noLink,
  skipped,
}: {
  outcomes: BroadcastOutcome[];
  /** {confirm_link}：没有确认链接、那个渠道没发的单。 */
  noLink: readonly NoConfirmLink[];
  /** 收过一模一样消息、这次跳过的（G62；也有只跳过一个渠道的）。 */
  skipped: readonly BroadcastAlreadySent[];
}) {
  const c = countOutcomes(outcomes.map((o) => o.outcome));
  // 同 Main manifest 的结果（send-dialogs BroadcastResults，全站发送汇报一样）：两个渠道都因为没链接没发的
  // （后端 outcome = not_sent）算 Skipped、不算 Not sent；收过一样的整单跳过（不在 results 里）也算 Skipped。
  const noLinkOrders = new Set(noLink.map((x) => x.order_number));
  const noLinkSkipped = outcomes.filter(
    (o) => o.outcome === "not_sent" && noLinkOrders.has(o.order),
  ).length;
  c.not_sent -= noLinkSkipped;
  const inResults = new Set(outcomes.map((o) => o.order));
  const skippedCount =
    noLinkSkipped +
    new Set(
      skipped
        .map((s) => s.order_number)
        .filter((o) => !inResults.has(o)),
    ).size;
  const who = (list: BroadcastOutcome[]) =>
    list.map((o) => (o.name ? `${o.order} (${o.name})` : o.order)).join(", ");
  const failed = outcomes.filter((o) => o.outcome === "failed");
  const noContact = outcomes.filter((o) => o.outcome === "no_contact");
  const noNumber = outcomes.filter(
    (o) => o.outcome !== "no_contact" && o.sms === "no_address",
  );
  const noEmail = outcomes.filter(
    (o) => o.outcome !== "no_contact" && o.email === "no_address",
  );
  const why = (o: BroadcastOutcome) =>
    [
      o.sms === "failed"
        ? `SMS ${channelCell("sms", "failed", o.smsReason).label}`
        : "",
      o.email === "failed"
        ? `Email ${channelCell("email", "failed", o.emailReason).label}`
        : "",
    ]
      .filter(Boolean)
      .join("; ");
  return (
    <>
      <p data-broadcast-outcomes className="flex flex-wrap gap-x-3">
        {outcomeStats(c).map((s) => (
          <span key={s.label} className={cn("font-semibold", s.className)}>
            {s.label} {s.value}
          </span>
        ))}
        {skippedCount ? (
          <span
            data-broadcast-skipped-count
            className="font-semibold text-[#BA7517]"
          >
            Skipped {skippedCount}
          </span>
        ) : null}
      </p>
      {failed.map((o) => (
        <p
          key={o.order}
          data-broadcast-failed={o.order}
          className={OUTCOME_RED}
        >
          Failed: {who([o])} — {why(o)}
        </p>
      ))}
      {noContact.length ? (
        <p data-broadcast-no-contact className={OUTCOME_GREY}>
          No contact (no phone number or email): {who(noContact)}.
        </p>
      ) : null}
      {noNumber.length ? (
        <p data-broadcast-no-number className={OUTCOME_GREY}>
          No number: {who(noNumber)}.
        </p>
      ) : null}
      {noEmail.length ? (
        <p data-broadcast-no-email className={OUTCOME_GREY}>
          No email: {who(noEmail)}.
        </p>
      ) : null}
    </>
  );
}
