"use client";

import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { describeError, isStatus } from "@/lib/api-errors";
import {
  createBookingNote,
  createTicketNote,
  fetchBookingNotes,
  fetchTicketNotes,
  toggleTakeAction,
} from "@/lib/booking-notes-api";
import { isInbound } from "@/lib/channels";
import { backendChannel, type ChannelOutcome } from "@/lib/send-outcome";
import { SmsProblem } from "@/components/ui/sms-problem";
import { smsVerdict, toPlainSms } from "@/lib/sms-limit";
import { LA_TIME_ZONE } from "@/lib/la-date";
import { usePermissions } from "@/lib/staff-permissions";
import { AgencyEmails } from "@/components/agency-emails/agency-emails";
import { cn } from "@/lib/utils";
import type { BookingNote, NoteCreate, NoteLine } from "@/types";

import { ModalShell } from "@/components/tracking-ui/modal-shell";
import { ManifestLinks } from "@/components/order-lookup/manifest-links";
import { fetchOrder } from "@/lib/orders-api";
import type { OrderDetail } from "@/types";
import { setVisibleInterval } from "@/lib/visible-poll";
import {
  effectiveMentions,
  MentionTextarea,
  NoteText,
  useMentionDirectory,
  type PickedMention,
} from "@/components/staff-notes/mentions";
import { ProductTag } from "@/components/staff-notes/staff-notes";
import {
  createStaffNote,
  fetchOrderStaffNotes,
  type OrderStaffNotes,
  type StaffNote,
} from "@/lib/staff-notes-api";

/** 弹窗开着时每 20 秒重拉一次对话（与旧页面一致）。 */
const NOTES_POLL_MS = 20_000;

export interface ContactBadge {
  text: string;
  tone: "good" | "bad" | "muted";
}

/**
 * 对话从哪取：
 * - order：按订单号（bookings 表，早班页带 line=morning）。readAllLines：读的时候不带 line（看这单所有线的对话），
 *   写的时候照样带 line —— Tour 页就是这样（同旧页面：读不分线、写记 tour）；
 * - ticket：按门票行 id（tickets_reminders 表，?source=tickets）。
 */
export type ConversationSource =
  | { kind: "order"; line?: NoteLine; readAllLines?: boolean }
  | { kind: "ticket" };

export interface ConversationTarget {
  /** order 来源是 bookings.id，ticket 来源是 tickets_reminders.id；Take action 用它。 */
  bookingId: number;
  orderNumber: string;
  guestName: string;
  phone: string;
  email: string;
  /** 这单早先那条通知的投递结果，写在电话 / 邮箱旁边。 */
  smsBadge: ContactBadge | null;
  emailBadge: ContactBadge | null;
  /** 表格行里的处理人；接口不回处理人时（ticket 来源）用它，表格重拉后跟着变。 */
  actionTakenBy: string;
  /** 客人在确认页填的留言（门票页）：接口里没有，作为一条 Guest 消息按时间插进对话。 */
  guestForm?: { body: string; submittedAt: string | null };
}

const LA_MINUTE_FORMAT = new Intl.DateTimeFormat("en-CA", {
  timeZone: LA_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** ISO → "YYYY-MM-DD HH:MM"（洛杉矶），和接口回的 created_at 同一种写法，好排序。 */
function toLaMinute(iso: string | null): string {
  const time = iso ? new Date(iso).getTime() : NaN;
  if (Number.isNaN(time)) {
    return "";
  }
  const parts = Object.fromEntries(
    LA_MINUTE_FORMAT.formatToParts(time).map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

/** 把确认页留言并进对话；已经有同样文字的 guest_reply 时不重复。 */
function withGuestForm(
  notes: BookingNote[],
  guestForm: ConversationTarget["guestForm"],
): BookingNote[] {
  const body = guestForm?.body.trim();
  if (
    !body ||
    notes.some((n) => n.direction === "guest_reply" && n.body.trim() === body)
  ) {
    return notes;
  }
  return [
    ...notes,
    {
      id: -1,
      booking_id: 0,
      author_username: "",
      direction: "guest_reply",
      body,
      sms_status: null,
      email_status: null,
      created_at: toLaMinute(guestForm?.submittedAt ?? null),
    },
  ];
}

/**
 * 三个旧 tracking 页的对话弹窗各长各的（Annie 2026-10-07：和旧版一模一样）：
 * - morning：早班页，深色（tracking_morning.html 的 .notes-*）；
 * - tickets：门票页，白底绿头，Take Action 是标题下面一行勾选框（tracking_tickets.html）；
 * - tour：Tour 页，白底绿头，底部 ✓ Mark as actioned 按钮（tracking_tour.html）。
 */
export type ConversationTheme = "morning" | "tickets" | "tour";

interface DirectionStyle {
  label: string;
  color: string;
  /** 气泡底色 / 边框（只有门票页按方向分色）。 */
  bubble?: string;
  /** 元信息前面的渠道小圆点（门票 / Tour 页）。 */
  dot?: string;
}

const MORNING_LABELS: Record<string, DirectionStyle> = {
  staff_note: { label: "★ Note", color: "#d4a72c" },
  sms_out: { label: "SMS sent", color: "#6fbf8b" },
  email_out: { label: "Email sent", color: "#6fb6d9" },
  sms_in: { label: "Guest via SMS", color: "#e8a87c" },
  email_in: { label: "Guest via Email", color: "#8ab4f8" },
  guest_reply: { label: "Guest", color: "#a0c0e0" },
  // 电话 AI 替客人留的言（后端 E188）。不进 isInbound：预览照旧写作者、不写 Guest。
  voice_in: { label: "Phone AI", color: "#c3a6f0" },
};

const TOUR_LABELS: Record<string, DirectionStyle> = {
  staff_note: { label: "★ Note", color: "#856404" },
  sms_out: { label: "SMS sent", color: "#155724", dot: "#f97316" },
  email_out: { label: "Email sent", color: "#0c5460", dot: "#3b82f6" },
  sms_in: { label: "Guest via SMS", color: "#9a3412", dot: "#f97316" },
  email_in: { label: "Guest via Email", color: "#1e40af", dot: "#3b82f6" },
  guest_reply: { label: "Guest", color: "#1a3a5c" },
  // 电话 AI 替客人留的言（后端 E188）。客人那一侧，算未处理。
  voice_in: { label: "Phone AI", color: "#6f42c1" },
};

const TICKETS_LABELS: Record<string, DirectionStyle> = {
  staff_note: {
    label: "★ Note",
    color: "#856404",
    bubble: "bg-[#fffbea] border-[#f0d080]",
  },
  sms_out: {
    label: "SMS sent",
    color: "#155724",
    bubble: "bg-[#d4edda] border-[#b7ddc4]",
    dot: "#f97316",
  },
  email_out: {
    label: "Email sent",
    color: "#0c5460",
    bubble: "bg-[#d1ecf1] border-[#a8d8e1]",
    dot: "#3b82f6",
  },
  sms_in: {
    label: "SMS",
    color: "#9a3412",
    bubble: "bg-[#fff7ed] border-[#fcd9b0]",
    dot: "#f97316",
  },
  email_in: {
    label: "Email",
    color: "#1e40af",
    bubble: "bg-[#eff6ff] border-[#bfdbfe]",
    dot: "#3b82f6",
  },
  guest_reply: {
    label: "webPage",
    color: "#1a3a5c",
    bubble: "bg-[#e8f4fd] border-[#b3d9f7]",
  },
};

const LABELS: Record<ConversationTheme, Record<string, DirectionStyle>> = {
  morning: MORNING_LABELS,
  tickets: TICKETS_LABELS,
  tour: TOUR_LABELS,
};

/** 发给客人的消息带投递结果时，标签写结果：不是 sent 一律算没发出去。 */
function noteLabel(
  note: BookingNote,
  theme: ConversationTheme,
): DirectionStyle {
  const base = LABELS[theme][note.direction] ?? {
    label: note.direction,
    color: theme === "morning" ? "#8aa9c8" : "#1a1a1a",
    bubble: "bg-[#f0f0f0] border-[#ddd]",
  };
  if (note.sms_status || note.email_status) {
    const parts: string[] = [];
    let failed = false;
    if (note.sms_status) {
      const ok = note.sms_status === "sent";
      failed ||= !ok;
      parts.push(`SMS ${ok ? "sent" : "failed"}`);
    }
    if (note.email_status) {
      const ok = note.email_status === "sent";
      failed ||= !ok;
      parts.push(`Email ${ok ? "sent" : "failed"}`);
    }
    return {
      ...base,
      label: parts.join(", "),
      color: failed
        ? theme === "morning"
          ? "#e74c3c"
          : "#dc3545"
        : base.color,
    };
  }
  return base;
}

/** 各页的配色，值全部照旧模板。 */
const SKIN = {
  morning: {
    overlay: "bg-black/55",
    panel:
      "flex max-h-[85vh] w-[520px] max-w-[95vw] flex-col overflow-hidden rounded-[12px] border border-white/[.12] bg-[#1a2f4a]",
    head: "bg-[#185FA5]",
    sub: "text-[#cfe4f7]",
    close: "text-[#cfe4f7] hover:text-white",
    body: "max-h-[420px] bg-[#0f2035]",
    empty: "text-[#5a7a9a]",
    meta: "text-[#6f8fae]",
    foot: "border-t border-white/[.08] bg-[#1a2f4a]",
    textarea:
      "rounded-lg border border-white/15 bg-[#0f2035] text-[#e0eaf6] placeholder:text-[#5a7a9a] focus:border-[#185FA5]",
    check: "gap-1 text-[#c8ddf0]",
    save: "border border-white/15 bg-[#1e3a5f] font-normal text-[#c8ddf0] hover:bg-[#24466f] hover:text-white disabled:hover:bg-[#1e3a5f] disabled:hover:text-[#c8ddf0]",
    send: "border border-[#185FA5] bg-[#185FA5] font-medium text-white hover:bg-[#1470c4] disabled:hover:bg-[#185FA5]",
    info: "text-[#8aa9c8]",
    none: "text-[#ff6b6b]",
    badge: {
      good: "font-semibold text-[#2ecc71]",
      bad: "font-semibold text-[#e74c3c]",
      muted: "font-semibold text-[#8aa9c8]",
    },
    error:
      "border border-[rgba(231,76,60,.40)] bg-[rgba(231,76,60,.14)] text-[#f5a3a3]",
    warn: "border border-[rgba(196,122,18,.5)] bg-[rgba(196,122,18,.15)] text-[#f5c98a]",
  },
  tour: {
    overlay: "bg-black/45",
    panel:
      "flex max-h-[85vh] w-[520px] max-w-[95vw] flex-col overflow-hidden rounded-[12px] bg-paper",
    head: "bg-[#2F7851]",
    sub: "text-[#D5F0D8]",
    close: "text-[#D5F0D8] hover:text-white",
    body: "max-h-[380px] bg-[#f8f9fa]",
    empty: "text-[#1a1a1a]",
    meta: "text-[#1a1a1a]",
    foot: "border-t border-[#eee] bg-paper",
    textarea:
      "rounded-lg border border-[#dee2e6] bg-paper bg-[length:16px_16px] bg-[position:right_3px_bottom_3px] bg-no-repeat text-[#1f2d25]",
    check: "gap-1 text-[#1f2d25]",
    save: "border border-[#dee2e6] bg-[#f8f9fa] font-normal text-[#1f2d25]",
    send: "border border-transparent bg-[#2F7851] font-medium text-white",
    info: "text-[#1a1a1a]",
    none: "text-[#b00]",
    badge: {
      good: "font-semibold text-[#2F7851]",
      bad: "font-semibold text-[#dc3545]",
      muted: "font-semibold text-[#1a1a1a]",
    },
    error: "bg-[#FCEBEB] text-[#A32D2D]",
    warn: "bg-[#fff8e1] text-[#856404]",
  },
} as const;

/** 门票页和 Tour 页长得几乎一样，差别写在用到的地方。 */
function skinOf(theme: ConversationTheme) {
  return theme === "morning" ? SKIN.morning : SKIN.tour;
}

/** Tour / 门票页的输入框右下角有一个斜纹拖拽角（旧模板里的内联 SVG）。 */
const GRIP_IMAGE =
  "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><path d='M14 2 L2 14 M14 7 L7 14 M14 12 L12 14' stroke='%236c8f6f' stroke-width='1.6' fill='none' stroke-linecap='round'/></svg>\")";

/** 发给客人的话里有 @（开头或空格后的 @ + 字母；邮箱不算）：同后端合同 v1 第 8 点，前端先挡（Q6 A）。 */
export function guestTextHasMention(text: string): boolean {
  return /(^|\s)@[A-Za-z]/.test(text);
}

/** info：没号码 / 没邮箱这类不算失败的结果（置顶 109，灰字）。 */
type Notice = { tone: "error" | "warn" | "info"; text: string } | null;

/**
 * 一单的对话：看全部往来、写内部备注、发短信 / 邮件给客人、标记已处理。
 * ⚠️ 「Send →」会**真实发送**给客人。
 * 没有 messages.view（后端 d7 53a1a39d，读对话也按勾）：整个不出，也不请求。
 */
export function ConversationModal(
  props: Parameters<typeof ConversationModalInner>[0],
) {
  const canView = usePermissions().canMessages("messages.view");
  return canView ? <ConversationModalInner {...props} /> : null;
}

function ConversationModalInner({
  theme,
  target,
  source,
  onClose,
  onChanged,
  onUnauthorized,
  context,
  sendBoth = false,
}: {
  /** 照哪一个旧页面的样子画（三页的对话窗各不相同）。 */
  theme: ConversationTheme;
  /** 标题下面多写一行（Dashboard 里回复时：产品、团期、渠道）；tracking 页不传，样子不变。 */
  context?: ReactNode;
  target: ConversationTarget;
  source: ConversationSource;
  onClose: () => void;
  /** 写了备注 / 发了消息 / 改了 Take action：表格要重拉。 */
  onChanged: () => void;
  onUnauthorized: () => void;
  /**
   * Live drivers 页签用（Annie 2026-11-02「email sms同时发」）：发完分开写两个渠道的结果（成功绿、失败红、没有的灰）。
   * 默认两个都勾已经是全站的了（2026-11-03）。
   */
  sendBoth?: boolean;
}) {
  const { orderNumber, bookingId, guestForm } = target;
  /**
   * 132（Annie「直接给个跳转到订单的main manifest这条订单并勾选，就跟search bar的那个操作一样」，「D动手」；
   * Q1–Q3 按推荐：所有对话框、标题正下方、开新标签）：打开时读一次这单的订单详情（搜索栏同一个接口），
   * 用它的 manifest_links 在标题下面画「Main manifest:」一行。读不到 / 旧后端没有 manifest_links ⇒ 这一行不出，对话框照旧。
   */
  const [orderInfo, setOrderInfo] = useState<OrderDetail | null>(null);
  useEffect(() => {
    const ac = new AbortController();
    setOrderInfo(null);
    fetchOrder(orderNumber, ac.signal).then(
      (o) => {
        if (!ac.signal.aborted) setOrderInfo(o);
      },
      () => {},
    );
    return () => ac.abort();
  }, [orderNumber]);
  const product = orderInfo ? productLabel(orderInfo) : null;
  const sourceKind = source.kind;
  const line = source.kind === "order" ? source.line : undefined;
  const readLine =
    source.kind === "order" && source.readAllLines ? undefined : line;
  // 处理人以表格行为准的情况：ticket 来源接口不回；readAllLines 时接口回的是这单 id 最大那行
  // （常是早班行），而 Mark as actioned 改的是本行（target.bookingId），用接口的会显示 / 清掉别人的标记。
  const actionByFromRow = source.kind === "ticket" || !!source.readAllLines;
  // 写（回复、内部备注）按 messages.reply（后端 d7 53a1a39d）；partner 永远没有
  // （Annie 2026-10-27「发送只能是我们内部员工发送」）⇒ 只看往来。
  const perms = usePermissions();
  const noReply = !perms.canMessages("messages.reply");
  // ★ Note 打通（Annie 2026-11-21 动手，Q3）：能打开页面的 staff 都能写 ★ Note（Save note），不看 messages.reply；
  // 发给客人照旧按 messages.reply。partner 两样都没有。
  const canNote = !perms.isPartner;
  // ✓ Mark as actioned 是单行 Take action（PUT /api/bookings/{id}/take-action），按这一页的发送项，不按 messages.reply（后端 d7）。
  const canTake = perms.canRowTakeAction(theme);
  const [notes, setNotes] = useState<BookingNote[] | null>(null);
  /** 接口回的处理人（order 来源）；null = 接口不回，用表格行里的。 */
  const [fetchedActionBy, setFetchedActionBy] = useState<string | null>(null);
  /** 刚点过 Mark as actioned、表格行还没重拉回来时，先显示开关接口回的结果。 */
  const [toggled, setToggled] = useState<{ from: string; to: string } | null>(
    null,
  );
  const rowActionBy =
    toggled && toggled.from === target.actionTakenBy
      ? toggled.to
      : target.actionTakenBy;
  const actionBy = actionByFromRow
    ? rowActionBy
    : (fetchedActionBy ?? target.actionTakenBy);
  // 表格行变了就不再用临时结果，免得之后别人改回原值时又显示成旧的。
  useEffect(() => {
    if (toggled && toggled.from !== target.actionTakenBy) {
      setToggled(null);
    }
  }, [toggled, target.actionTakenBy]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [text, setText] = useState("");
  /** ★ Note：这单的产品 + ★ Note（GET /api/staff-notes）；读不到（旧后端）⇒ null，Save note 走旧接口。 */
  const [staffInfo, setStaffInfo] = useState<OrderStaffNotes | null>(null);
  const [picked, setPicked] = useState<PickedMention[]>([]);
  const [noteProduct, setNoteProduct] = useState("");
  const directory = useMentionDirectory();
  const staffById = new Map<number, StaffNote>(
    (staffInfo?.notes ?? []).map((n) => [n.id, n]),
  );
  const noteProducts = staffInfo?.products ?? [];
  const [smsChecked, setSmsChecked] = useState(true);
  // 短信和邮件默认都勾（Annie 2026-11-02「那你把他们都改成两个勾选」）：所有用这个回复框的页面一样；没邮箱的那一格勾不上、不发。
  const [emailChecked, setEmailChecked] = useState(true);
  /** sendBoth：上一次发送每个渠道的结果。 */
  const [results, setResults] = useState<
    { tone: "ok" | "bad" | "muted"; text: string }[] | null
  >(null);
  const [submitting, setSubmitting] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // 输入框随内容自动长高，最矮 70px（同旧页面 `_noteAutoGrow`）；清空后缩回去。
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(el.scrollHeight, 70)}px`;
  }, [text]);
  const onUnauthorizedRef = useRef(onUnauthorized);
  onUnauthorizedRef.current = onUnauthorized;

  const hasPhone = !!target.phone.trim();
  const hasEmail = !!target.email.trim();
  const sendSms = smsChecked && hasPhone;
  const sendEmail = emailChecked && hasEmail;
  // 超了 / 有坏字 ⇒ SMS to guest 灰掉、取消勾选、改勾 Email；改回限内不自动勾回；没邮箱 ⇒ Send 灰掉、红字写怎么改，
  // Save note 照常（Annie 2026-11-17「同意全部推荐，动手」，样稿 KnNXFz77T9jQerCUYBMrNz 题 2 A / 3 A）。
  // 照后端 booking_notes.py 单条回复：原文换排版符号后算段数；没有模板替换，{first_name} 的花括号也算坏字。
  const smsLength = smsVerdict({
    typed: text.trim(),
    finals: [text.trim()],
    placeholders: false,
  });
  const smsBlocked = !noReply && hasPhone && !!text.trim() && smsLength.over;
  if (smsBlocked && (smsChecked || (hasEmail && !emailChecked))) {
    setSmsChecked(false);
    if (hasEmail) setEmailChecked(true);
  }

  const loadNotes = useCallback(
    async (signal?: AbortSignal) => {
      try {
        let list: BookingNote[];
        let fetched: string | null = null;
        if (sourceKind === "ticket") {
          list = await fetchTicketNotes(bookingId, signal);
        } else {
          const data = await fetchBookingNotes(orderNumber, readLine, signal);
          list = data.notes;
          fetched = data.action_taken_by;
        }
        if (signal?.aborted) {
          return;
        }
        const sorted = withGuestForm(list, guestForm).sort((a, b) =>
          (a.created_at ?? "").localeCompare(b.created_at ?? ""),
        );
        setNotes(sorted);
        setFetchedActionBy(fetched);
        setLoadFailed(false);
      } catch (error) {
        if (signal?.aborted) {
          return;
        }
        if (isStatus(error, 401)) {
          onUnauthorizedRef.current();
          return;
        }
        // 拉不到时保留已显示的内容；第一次就失败才提示。
        setLoadFailed(true);
      }
    },
    // guestForm 每次渲染都是新对象，只认里面的值。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      sourceKind,
      bookingId,
      orderNumber,
      readLine,
      guestForm?.body,
      guestForm?.submittedAt,
    ],
  );

  const loadStaffInfo = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const info = await fetchOrderStaffNotes(orderNumber, signal);
        if (!signal?.aborted) setStaffInfo(info);
      } catch {
        // 旧后端没有这个接口 / 这单不在 Order List：Save note 走旧接口，气泡不带产品标签。
      }
    },
    [orderNumber],
  );
  useEffect(() => {
    if (!canNote) return;
    const controller = new AbortController();
    void loadStaffInfo(controller.signal);
    return () => controller.abort();
  }, [loadStaffInfo, canNote]);

  useEffect(() => {
    const controller = new AbortController();
    void loadNotes(controller.signal);
    const stopPoll = setVisibleInterval(
      () => void loadNotes(controller.signal),
      NOTES_POLL_MS,
    );
    return () => {
      stopPoll();
      controller.abort();
    };
  }, [loadNotes]);

  // 新消息到了滚到最底下。
  const noteCount = notes?.length ?? 0;
  useEffect(() => {
    const el = listRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [noteCount]);

  async function submit(kind: "staff_note" | "sms_out") {
    const body = text.trim();
    if (!body || submitting) {
      return;
    }
    const toGuest = kind === "sms_out";
    if (toGuest ? noReply : !canNote) {
      return;
    }
    if (toGuest && guestTextHasMention(body)) {
      setNotice({
        tone: "error",
        text: "Not sent. @mentions are for ★ Notes only. Use Save note, or remove the @mention before sending to the guest.",
      });
      return;
    }
    if (!toGuest && staffInfo) {
      await saveStaffNote(body);
      return;
    }
    if (!toGuest && noReply) {
      return;
    }
    const useSms = sendSms;
    const useEmail = sendEmail;
    if (toGuest && !useSms && !useEmail) {
      setNotice({
        tone: "error",
        text: "Tick SMS or Email to send to the guest, or use Save note.",
      });
      return;
    }
    setSubmitting(true);
    setNotice(null);
    setResults(null);
    try {
      const payload: NoteCreate = {
        body,
        direction: kind,
        send_sms: toGuest && useSms,
        send_email: toGuest && useEmail,
      };
      const res =
        sourceKind === "ticket"
          ? await createTicketNote(bookingId, payload)
          : await createBookingNote(orderNumber, { ...payload, line });
      const note = res.note;
      setText("");
      // 置顶 109 W3（后端 ceba9aaa）：发给客人时后端带 sms_outcome / email_outcome，照它判（同全站：
      // 没号码 / 没邮箱 = 灰字、不算失败；有地址发不出 = 红；没有可用短信渠道 = skipped 灰字带原因）。
      // 旧后端不带 ⇒ 照旧看 note 的状态原文。
      const smsO = toGuest ? backendChannel(res.sms_outcome) : null;
      const emailO = toGuest ? backendChannel(res.email_outcome) : null;
      const fresh = smsO !== null || emailO !== null;
      const missed: string[] = [];
      const quiet: string[] = [];
      if (fresh) {
        if (smsO === "failed") missed.push("SMS");
        if (emailO === "failed") missed.push("email");
        if (smsO === "no_address")
          quiet.push("No number on file, so no SMS was sent.");
        if (emailO === "no_address")
          quiet.push("No email on file, so no email was sent.");
        if (smsO === "skipped")
          quiet.push(`SMS not sent: ${note.sms_status || "skipped"}.`);
        if (emailO === "skipped")
          quiet.push(`Email not sent: ${note.email_status || "skipped"}.`);
      } else {
        if (toGuest && useSms && note.sms_status !== "sent") missed.push("SMS");
        if (toGuest && useEmail && note.email_status !== "sent") {
          missed.push("email");
        }
      }
      if (sendBoth && toGuest) {
        // 两个渠道分开写（后端各管各的：短信渠道判不出 = no_channel，只跳过短信，邮件照发）。
        const line = (
          used: boolean,
          has: boolean,
          status: string | null | undefined,
          outcome: ChannelOutcome | null,
          label: "SMS" | "Email",
          to: string,
          none: string,
        ) => {
          const bad = {
            tone: "bad" as const,
            text: `✗ ${label} NOT delivered${status ? ` (${status})` : ""}. The guest did not get it by ${label === "SMS" ? "text" : "email"}.`,
          };
          if (outcome) {
            switch (outcome) {
              case "sent":
                return {
                  tone: "ok" as const,
                  text: `✓ ${label} sent to ${to}`,
                };
              case "no_address":
                return {
                  tone: "muted" as const,
                  text: `${label} not sent — ${none}`,
                };
              case "skipped":
                return {
                  tone: "muted" as const,
                  text: `${label} not sent: ${status === "no_channel" ? "no channel" : status || "skipped"}`,
                };
              case "not_used":
                return {
                  tone: "muted" as const,
                  text: `${label} not sent — not ticked`,
                };
              case "failed":
                return bad;
            }
          }
          return !has
            ? { tone: "muted" as const, text: `${label} not sent — ${none}` }
            : !used
              ? {
                  tone: "muted" as const,
                  text: `${label} not sent — not ticked`,
                }
              : status === "sent"
                ? { tone: "ok" as const, text: `✓ ${label} sent to ${to}` }
                : status === "no_channel"
                  ? {
                      tone: "bad" as const,
                      text: `${label} not sent: no channel`,
                    }
                  : bad;
        };
        setResults([
          line(
            useSms,
            hasPhone,
            note.sms_status,
            smsO,
            "SMS",
            target.phone,
            "no phone on file",
          ),
          line(
            useEmail,
            hasEmail,
            note.email_status,
            emailO,
            "Email",
            target.email,
            "no email on file",
          ),
        ]);
      } else if (missed.length) {
        setNotice({
          tone: "warn",
          text: `Saved, but NOT delivered to the guest via ${missed.join(" / ")}. The guest has not received this message — please reach them another way.${quiet.length ? ` ${quiet.join(" ")}` : ""}`,
        });
      } else if (quiet.length) {
        setNotice({ tone: "info", text: `Saved. ${quiet.join(" ")}` });
      }
      await loadNotes();
      // 表格的预览和处理状态跟着刷新（发出去后端会把这单记成已处理）。
      onChanged();
    } catch (error) {
      if (isStatus(error, 401)) {
        onUnauthorized();
        return;
      }
      setNotice({
        tone: "error",
        text: `Not sent (${describeError(error)}). Your message has been kept — please try again.`,
      });
    } finally {
      setSubmitting(false);
    }
  }

  /** ★ Note（后端合同 v1 POST /api/staff-notes，source tracking）：多产品要先选「For」。 */
  async function saveStaffNote(body: string) {
    const multi = noteProducts.length > 1;
    if (multi && !noteProduct) {
      setNotice({
        tone: "error",
        text: "Not saved. Choose which product this note is for.",
      });
      return;
    }
    setSubmitting(true);
    setNotice(null);
    setResults(null);
    try {
      await createStaffNote({
        order_number: orderNumber,
        product_code: multi ? noteProduct : (noteProducts[0]?.code ?? null),
        body,
        source: "tracking",
        ...effectiveMentions(body, picked),
      });
      setText("");
      setPicked([]);
      await Promise.all([loadNotes(), loadStaffInfo()]);
      onChanged();
    } catch (error) {
      if (isStatus(error, 401)) {
        onUnauthorized();
        return;
      }
      setNotice({
        tone: "error",
        text: isStatus(error, 404)
          ? "Not saved. This order isn't in Order List yet, so notes can't be added."
          : `Not saved. ${describeError(error)}`,
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleAction() {
    if (toggling || !canTake) {
      return;
    }
    setToggling(true);
    setNotice(null);
    try {
      // 按这里显示的传（G47）：显示「✓ Actioned by …」/ 勾着 ⇒ 撤销；否则 ⇒ 记成本人处理。
      const result = await toggleTakeAction(
        bookingId,
        sourceKind === "ticket" ? "tickets" : undefined,
        actionBy ? "off" : "on",
      );
      // 接口回的是用户名；表格行重拉回来（换成显示名）后以表格为准。
      setToggled({
        from: target.actionTakenBy,
        to: result.action_taken_by ?? "",
      });
      // 接口回的是用户名，重拉一次拿显示名（和表格同一个口径）。
      await loadNotes();
      onChanged();
    } catch (error) {
      if (isStatus(error, 401)) {
        onUnauthorized();
        return;
      }
      setNotice({
        tone: "error",
        text: `Could not update (${describeError(error)}). Please try again.`,
      });
    } finally {
      setToggling(false);
    }
  }

  const titleId = "conversation-title";
  const skin = skinOf(theme);
  const dark = theme === "morning";

  return (
    <ModalShell
      workWindow
      titleId={titleId}
      onDismiss={submitting ? undefined : onClose}
      overlayClassName={skin.overlay}
      panelClassName={skin.panel}
    >
      <div
        className={cn("flex items-center gap-2.5 px-[18px] py-3.5", skin.head)}
      >
        <div className="min-w-0 flex-1">
          <h2
            id={titleId}
            className="flex min-w-0 items-baseline gap-2 text-[14px] font-semibold text-white"
          >
            <span className="shrink-0">Order {orderNumber}</span>
            {product ? (
              // 132 产品名（Annie 2026-11-14「在对话窗口的订单旁边标出是哪个产品」；Q5 A、Q6 B）：
              // 同一行、浅白普通字，最多两行再「…」；一单几个产品写最早那个 + 灰字「+N more」；鼠标移上去看全部产品名。
              <span
                data-conversation-product
                title={product.title}
                className={cn(
                  "flex min-w-0 items-baseline gap-1.5 text-[13px] font-normal",
                  skin.sub,
                )}
              >
                <span className="line-clamp-2 min-w-0 break-words">
                  {product.name}
                </span>
                {product.more > 0 ? (
                  <span
                    data-conversation-product-more
                    className="shrink-0 text-[12px] whitespace-nowrap text-white/55"
                  >
                    +{product.more} more
                  </span>
                ) : null}
              </span>
            ) : null}
          </h2>
          <p className={cn("truncate text-[12px]", skin.sub)}>
            {target.guestName}
          </p>
          {context ? (
            <p
              data-conversation-context
              className={cn("truncate text-[11.5px] opacity-90", skin.sub)}
            >
              {context}
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={submitting}
          aria-label="Close"
          title="Close"
          className={cn(
            "cursor-pointer text-[20px] leading-none disabled:opacity-50",
            skin.close,
          )}
        >
          ×
        </button>
      </div>

      {orderInfo ? (
        <ManifestLinks
          order={orderInfo}
          tone={dark ? "dark" : "light"}
          newTab
          className={cn(
            "border-b px-[18px] py-2",
            dark
              ? "border-white/10 bg-white/[.04]"
              : "border-[#eee] bg-[#fafaf9]",
          )}
        />
      ) : null}

      {/* G444（preview TKhg7Amn5su1Df6HuugVYc，Annie 2026-12-12「动手，今天做完」）：这张单的旅行社邮件，对话上面单独一块
          （客人对话已不带旅行社信）；没有就不出。同订单页那块、同一接口，能回复（messages.reply）。 */}
      <AgencyEmails
        orderNumber={orderNumber}
        variant="drawer"
        tone={dark ? "dark" : "light"}
        canReply={!noReply}
        onUnauthorized={onUnauthorized}
        onReplied={() => {
          // 同回复客人（上面 send 的写法）：抽屉顶的处理状态 + 表格（亮灯 / 需要处理）跟着重读。
          void loadNotes();
          onChanged();
        }}
      />

      {theme === "tickets" ? (
        // 门票页：Take Action 是标题下面一行勾选框（旧页面 #nmActionCb）。
        <div className="flex items-center gap-2 border-b border-[#eee] bg-paper px-3.5 py-2">
          <input
            id="conversation-action"
            type="checkbox"
            checked={!!actionBy}
            disabled={toggling || notes === null}
            onChange={() => void toggleAction()}
            className="size-3.5 cursor-pointer accent-[#2F7851] disabled:cursor-not-allowed"
          />
          <label
            htmlFor="conversation-action"
            className={cn(
              "cursor-pointer text-[12px]",
              actionBy ? "font-semibold text-[#28a745]" : "text-[#1a1a1a]",
            )}
          >
            {actionBy ? `✓ Actioned by ${actionBy}` : "Take Action"}
          </label>
        </div>
      ) : null}

      <div
        ref={listRef}
        className={cn(
          "flex min-h-[200px] flex-1 flex-col gap-2.5 overflow-y-auto p-3.5",
          skin.body,
          theme === "tickets" && "max-h-[360px]",
        )}
      >
        {notes === null ? (
          <p className={cn("py-5 text-center text-[13px]", skin.empty)}>
            {loadFailed ? "Could not load messages. Retrying…" : "Loading…"}
          </p>
        ) : notes.length === 0 ? (
          <p className={cn("py-5 text-center text-[13px]", skin.empty)}>
            No messages yet.
          </p>
        ) : (
          notes.map((note) => (
            <NoteBubble
              key={note.id}
              note={note}
              theme={theme}
              staff={
                note.direction === "staff_note"
                  ? staffById.get(note.id)
                  : undefined
              }
            />
          ))
        )}
      </div>

      <div className={cn("px-3.5 py-3", skin.foot)}>
        {results ? (
          <div
            data-send-results
            className="mb-2 rounded-md px-3 py-2 text-[12px] leading-[1.7]"
          >
            {results.map((r, i) => (
              <div
                key={i}
                data-send-result={r.tone}
                className={cn(
                  "font-semibold",
                  r.tone === "ok" && "text-[#2ecc71]",
                  r.tone === "bad" && "text-[#e74c3c]",
                  r.tone === "muted" && "font-normal text-[#8aa9c8]",
                )}
              >
                {r.text}
              </div>
            ))}
          </div>
        ) : null}
        {notice ? (
          <p
            role={notice.tone === "info" ? "status" : "alert"}
            data-notice-tone={notice.tone}
            className={cn(
              "mb-2 rounded-md px-3 py-2 text-[12px]",
              notice.tone === "error"
                ? skin.error
                : notice.tone === "info"
                  ? theme === "morning"
                    ? "text-[#8aa9c8]"
                    : "text-[#6B6B6B]"
                  : skin.warn,
            )}
          >
            {notice.text}
          </p>
        ) : null}
        {/* 没有 messages.reply：不能发给客人，但能写 ★ Note（Q3）；partner 两样都没有，只看往来。 */}
        {noReply && !canNote ? null : (
          <>
            <MentionTextarea
              textareaRef={inputRef}
              value={text}
              onChange={setText}
              picked={picked}
              onPickedChange={setPicked}
              directory={staffInfo ? directory : null}
              dark={dark}
              ariaLabel="Write a note or message to guest"
              placeholder={
                theme === "tickets"
                  ? "Write a note or reply to guest..."
                  : theme === "tour"
                    ? "Write a note or message to guest..."
                    : "Write a note or message to guest…"
              }
              rows={3}
              style={dark ? undefined : { backgroundImage: GRIP_IMAGE }}
              className={cn(
                "block min-h-[70px] w-full resize-y px-2.5 py-2 font-[inherit] text-[13px] outline-none",
                skin.textarea,
              )}
            />
            {hasPhone && !noReply ? (
              <p
                data-sms-count
                className={cn(
                  "mt-1 text-[11px]",
                  smsLength.over
                    ? "font-semibold text-[#c0392b]"
                    : dark
                      ? "text-[#888]"
                      : "text-[#1a1a1a]",
                )}
              >
                {smsLength.length.toLocaleString("en-US")} / {smsLength.limit}{" "}
                chars
              </p>
            ) : null}
            {smsBlocked ? (
              <SmsProblem
                typed={text.trim()}
                verdict={smsLength}
                placeholders={false}
                noEmail={!hasEmail}
                onReplace={submitting ? undefined : () => setText((t) => toPlainSms(t))}
                dark={dark}
              />
            ) : null}
            <div
              className={cn(
                "mt-2 flex flex-wrap items-center",
                dark ? "gap-2.5" : "gap-2",
              )}
            >
              {noReply ? null : (
                <>
                  <ChannelCheckbox
                    label="SMS to guest"
                    dot="#f97316"
                    className={skin.check}
                    checked={smsChecked}
                    disabled={!hasPhone || smsBlocked}
                    onChange={setSmsChecked}
                  />
                  <ChannelCheckbox
                    label="Email to guest"
                    dot="#3b82f6"
                    className={skin.check}
                    checked={emailChecked}
                    disabled={!hasEmail}
                    onChange={setEmailChecked}
                  />
                </>
              )}
              {noteProducts.length > 1 ? (
                <label
                  className={cn(
                    "flex items-center gap-1.5 text-[11px]",
                    skin.info,
                  )}
                >
                  For
                  <select
                    data-staff-note-product
                    value={noteProduct}
                    onChange={(e) => {
                      setNoteProduct(e.target.value);
                      setNotice(null);
                    }}
                    className={cn(
                      "h-7 max-w-[180px] rounded-md border px-1.5 text-[12px]",
                      dark
                        ? "border-white/15 bg-[#0f2035] text-[#e0eaf6]"
                        : "border-[#dee2e6] bg-paper text-[#1f2d25]",
                    )}
                  >
                    <option value="">Choose a product…</option>
                    {noteProducts.map((p) => (
                      <option key={p.code ?? p.name} value={p.code ?? ""}>
                        {p.name || p.code || "—"}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <div className="ml-auto flex gap-2">
                <button
                  type="button"
                  title="Save as internal note — not visible to guest"
                  onClick={() => void submit("staff_note")}
                  disabled={submitting || !text.trim()}
                  className={cn(
                    "cursor-pointer rounded-md px-3.5 py-1.5 text-[12px] disabled:cursor-default disabled:opacity-50",
                    skin.save,
                  )}
                >
                  {theme === "tickets" ? "★ Save note" : "Save note"}
                </button>
                {noReply ? null : (
                  <button
                    type="button"
                    title={
                      dark
                        ? "Send to guest via the selected channels"
                        : "Send to guest via selected channels"
                    }
                    onClick={() => void submit("sms_out")}
                    disabled={
                      submitting || !text.trim() || (smsBlocked && !hasEmail)
                    }
                    className={cn(
                      "cursor-pointer rounded-md px-3.5 py-1.5 text-[12px] disabled:cursor-default disabled:opacity-50",
                      skin.send,
                    )}
                  >
                    {submitting ? "Sending…" : "Send →"}
                  </button>
                )}
              </div>
            </div>
          </>
        )}
        {/* 收件方式常驻显示（同旧页面 #notesChannelInfo），和表格的 SMS / Email 两列同源。 */}
        <div
          className={cn(
            "mt-1.5 text-[11px] leading-[1.7] break-all",
            skin.info,
          )}
        >
          <ContactLine
            theme={theme}
            dot="#f97316"
            value={target.phone}
            missing="no phone on file"
            badge={target.smsBadge}
          />
          <ContactLine
            theme={theme}
            dot="#3b82f6"
            value={target.email}
            missing="no email on file"
            badge={target.emailBadge}
          />
        </div>
        {theme === "tickets" || !canTake ? null : (
          <div
            className={cn(
              "mt-2 border-t pt-2",
              dark ? "border-white/[.08]" : "border-[#f0f0f0]",
            )}
          >
            <button
              type="button"
              onClick={() => void toggleAction()}
              disabled={toggling || notes === null}
              className={cn(
                "w-full cursor-pointer rounded-md border px-3.5 py-1.5 font-[inherit] text-[12px] font-medium transition-colors disabled:cursor-default disabled:opacity-55",
                dark
                  ? actionBy
                    ? "border-[#1a6b3a] bg-[#1a6b3a] text-white hover:bg-[#145530]"
                    : "border-[#2ecc71] bg-[#1e3a5f] text-[#2ecc71] hover:bg-[#24466f]"
                  : actionBy
                    ? "border-[#9ED3A9] bg-[#D5F0D8] text-[#2F7851]"
                    : "border-[#9ED3A9] bg-[#f8f9fa] text-[#2F7851] hover:border-[#2F7851] hover:bg-[#2F7851] hover:text-white",
              )}
            >
              {actionBy ? `✓ Actioned by ${actionBy}` : "✓ Mark as actioned"}
            </button>
          </div>
        )}
      </div>
    </ModalShell>
  );
}

const OUTBOUND = new Set(["staff_note", "sms_out", "email_out"]);

function NoteBubble({
  note,
  theme,
  staff,
}: {
  note: BookingNote;
  theme: ConversationTheme;
  /** ★ Note 的产品 / @（同一条 booking_notes，按 id 对上 GET /api/staff-notes）；对不上 = 照旧。 */
  staff?: StaffNote;
}) {
  const style = noteLabel(note, theme);
  const inbound = isInbound(note.direction);
  // 气泡靠哪边：早班页按「是不是客人发的」，门票 / Tour 页按方向表（不认识的方向靠左）。
  const right = theme === "morning" ? !inbound : OUTBOUND.has(note.direction);
  // 署名：早班页客人那边不写；门票页客人那边一律是 'guest'，不写；Tour 页照写（同各自旧页面）。
  const showAuthor =
    !!note.author_username &&
    (theme === "morning"
      ? !inbound
      : theme === "tickets"
        ? note.author_username !== "guest"
        : true);
  const meta: string[] = [];
  if (showAuthor) meta.push(note.author_username);
  if (note.created_at) meta.push(note.created_at);

  const bubbleClass =
    theme === "morning"
      ? right
        ? "rounded-[10px_0_10px_10px] border border-white/10 bg-[#17314f] text-[#e0eaf6]"
        : "rounded-[0_10px_10px_10px] border border-[rgba(122,179,224,.28)] bg-[#24425f] text-[#e0eaf6]"
      : theme === "tickets"
        ? cn(
            "border-[0.5px] text-[#1a1a1a]",
            right ? "rounded-[10px_0_10px_10px]" : "rounded-[0_10px_10px_10px]",
            style.bubble ?? "border-[#ddd] bg-[#f0f0f0]",
          )
        : right
          ? "rounded-[10px_0_10px_10px] border border-[#dee2e6] bg-paper text-[#212529]"
          : "rounded-[0_10px_10px_10px] border border-[#cdd8e3] bg-[#f0f4f8] text-[#212529]";

  return (
    <div
      className={cn(
        "flex max-w-[88%] flex-col",
        theme === "tickets" ? "gap-0.5" : "gap-[3px]",
        right ? "self-end" : "self-start",
      )}
    >
      <div
        className={cn(
          "px-3 py-[9px] text-[13px] leading-[1.5] break-words whitespace-pre-wrap",
          bubbleClass,
        )}
      >
        {staff ? (
          <NoteText
            text={note.body}
            mentions={staff.mentions}
            teams={staff.mention_teams}
            dark={theme === "morning"}
          />
        ) : (
          note.body
        )}
      </div>
      <div
        className={cn(
          "px-1 text-[11px]",
          theme === "morning" ? "text-[#6f8fae]" : "text-[#1a1a1a]",
          right && "text-right",
        )}
      >
        {style.dot ? (
          <span
            aria-hidden
            className="mr-[3px] inline-block size-[7px] rounded-full align-middle"
            style={{ background: style.dot }}
          />
        ) : null}
        <span className="font-semibold" style={{ color: style.color }}>
          {style.label}
        </span>
        {meta.map((part, index) => (
          <span key={index}> · {part}</span>
        ))}
        {staff ? <ProductTag note={staff} dark={theme === "morning"} /> : null}
      </div>
    </div>
  );
}

function ContactLine({
  theme,
  dot,
  value,
  missing,
  badge,
}: {
  theme: ConversationTheme;
  dot: string;
  value: string;
  missing: string;
  badge: ContactBadge | null;
}) {
  const skin = skinOf(theme);
  return (
    <div>
      <span
        aria-hidden
        className="mr-1.5 inline-block size-2 rounded-full align-middle"
        style={{ background: dot }}
      />
      {value.trim() ? (
        <>
          {value}
          {badge ? (
            <span
              className={
                theme === "tickets"
                  ? cn(
                      "text-[12px] font-bold",
                      badge.tone === "bad"
                        ? "text-[#dc3545]"
                        : "text-[#166534]",
                    )
                  : skin.badge[badge.tone]
              }
            >
              {" "}
              {badge.text}
            </span>
          ) : null}
        </>
      ) : (
        <span className={skin.none}>{missing}</span>
      )}
    </div>
  );
}

function ChannelCheckbox({
  label,
  dot,
  className,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  dot: string;
  className: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      className={cn(
        "flex items-center text-[12px]",
        className,
        disabled ? "cursor-not-allowed opacity-45" : "cursor-pointer",
      )}
    >
      <input
        type="checkbox"
        checked={checked && !disabled}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span
        aria-hidden
        className="mr-0.5 inline-block size-2 rounded-full"
        style={{ background: dot }}
      />
      {label}
    </label>
  );
}

/**
 * 132 标题旁的产品名：订单详情的 product.name（后端给的是出发最早的那个产品），
 * item_count > 1 时后面「+N more」，鼠标提示列出 items_detail 里的全部产品名（Rezdy 是 productName，TripGuru 是 product.name）。
 * 没有产品名 ⇒ null，标题照旧只写单号。
 */
function productLabel(
  o: OrderDetail,
): { name: string; more: number; title: string } | null {
  const name = (o.product?.name ?? "").trim();
  if (!name || name === "—") return null;
  const more = Math.max(0, (o.product.item_count ?? 1) - 1);
  const names = Array.isArray(o.items_detail)
    ? (
        o.items_detail as {
          productName?: unknown;
          product?: { name?: unknown };
        }[]
      )
        .map((it) => String(it?.productName ?? it?.product?.name ?? "").trim())
        .filter(Boolean)
    : [];
  const title = more > 0 && names.length > 1 ? names.join("\n") : name;
  return { name, more, title };
}
