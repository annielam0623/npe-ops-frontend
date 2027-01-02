"use client";

import { type ReactNode, useState } from "react";

import {
  CARD_CLASS,
  CARD_HEADER_CLASS,
  CARD_TITLE_CLASS,
  INLINE_INPUT_BASE,
  resultClass,
} from "@/components/pickup-locations/legacy-ui";
import type { ActionResult } from "@/components/ui/action-result";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { cn } from "@/lib/utils";
import type { AutoSendHoover } from "@/types/auto-send";

import { LABEL, NOTE, num, SAVE_BTN } from "./shared";

/** 司机蓝、导游紫，跟 Working Record 同色（Annie 2026-12-29 题 3 A）；客人不变。 */
const WHO_TAG = {
  drivers:
    "bg-[#dbeafe] text-[#1d4ed8] night:bg-[#1e3a8a]/50 night:text-[#93c5fd]",
  guides:
    "bg-[#ede9fe] text-[#7c3aed] night:bg-[#4c1d95]/50 night:text-[#c4b5fd]",
};
function WhoTag({ who }: { who: "drivers" | "guides" }) {
  return (
    <b className={cn("rounded-[4px] px-1.5 py-px", WHO_TAG[who])}>
      {who === "drivers" ? "Drivers:" : "Guides:"}
    </b>
  );
}

type Edits = Partial<
  Pick<
    AutoSendHoover,
    "enabled" | "time" | "send_guests" | "send_drivers" | "send_guides"
  >
>;

const WHO: {
  key: "send_guests" | "send_drivers" | "send_guides";
  text: ReactNode;
}[] = [
  {
    key: "send_guests",
    text: "Guests: the morning pickup reminder (text and email)",
  },
  {
    key: "send_drivers",
    text: (
      <>
        <WhoTag who="drivers" /> a text with the link to their page
      </>
    ),
  },
  {
    key: "send_guides",
    text: (
      <>
        <WhoTag who="guides" /> a text with the link to their page
      </>
    ),
  },
];

/**
 * Hoover Dam 每天自动发（G491 第二步，Annie 2026-12-29 答题、2027-01-01「从今天开始……都在8：30自动发送」）。
 * 后端 GET 带 `config.hoover` 才画。开关、时间、勾全部先选后存，按这张卡的 Save 一起存（新开关的规矩，Annie 2026-11-19）；
 * 旁边两张老卡的开关照旧点了确认就存。只记改过的键，别的键（manifest_id、以后加的）原样带回。
 */
export function HooverCard({
  saved,
  readable,
  nextRun,
  onSave,
}: {
  saved: AutoSendHoover;
  /** false = 设置读不出来，按关处理。 */
  readable: boolean;
  nextRun: string | null;
  onSave: (edits: Edits) => Promise<ActionResult>;
}) {
  const [edits, setEdits] = useState<Edits>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);

  const base = { ...saved, enabled: readable && saved.enabled };
  const now = { ...base, ...edits };
  const changed = (Object.keys(edits) as (keyof Edits)[]).filter(
    (k) => edits[k] !== base[k],
  );
  const dirty = changed.length > 0;
  useLeaveGuard(
    dirty,
    "Your Hoover Dam changes are not saved. Leave without saving?",
  );
  const edit = (next: Edits) => {
    setResult(null);
    setEdits((e) => ({ ...e, ...next }));
  };

  async function save() {
    if (!dirty || busy) return;
    setBusy(true);
    setResult(null);
    const r = await onSave(
      Object.fromEntries(changed.map((k) => [k, edits[k]])),
    );
    setBusy(false);
    if (r.status === "ok") {
      setEdits({});
      setResult({ tone: "ok", text: "Saved." });
    } else if (r.status === "error")
      setResult({ tone: "error", text: r.message });
  }

  return (
    <section aria-label="Hoover Dam morning reminder" className={CARD_CLASS}>
      <div className={CARD_HEADER_CLASS}>
        <div className="flex flex-wrap items-center gap-3">
          <span className={CARD_TITLE_CLASS}>Hoover Dam morning reminder</span>
          <span className={NOTE}>Tour bus pick up, Hoover Dam only</span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={now.enabled}
          aria-label="Hoover Dam auto-send"
          data-hoover-switch
          disabled={busy}
          onClick={() => edit({ enabled: !now.enabled })}
          className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-white/12 bg-[#0c1a2b] py-1 pr-3 pl-1 text-left disabled:cursor-default"
        >
          <span
            aria-hidden
            className={cn(
              "relative h-5 w-9 flex-none rounded-full transition-colors",
              now.enabled ? "bg-[#16a34a]" : "bg-[#475569]",
            )}
          >
            <span
              className={cn(
                "absolute top-[2.5px] size-[15px] rounded-full bg-white transition-[left]",
                now.enabled ? "left-[19px]" : "left-[2.5px]",
              )}
            />
          </span>
          <b className="text-[12px] text-white">{now.enabled ? "ON" : "OFF"}</b>
          {/* 下一次只按存好的写：没存的不会发。 */}
          {now.enabled && !dirty && nextRun ? (
            <span data-next-run className="text-[11.5px] text-[#94a3b8]">
              {nextRun}
            </span>
          ) : null}
        </button>
      </div>
      <fieldset
        disabled={busy}
        className="m-0 flex min-w-0 flex-col gap-3.5 border-0 px-4 py-3.5"
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor="hoover-time" className={LABEL}>
            Send time (Las Vegas time)
          </label>
          <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-[#1a1a1a] night:text-white/80">
            <input
              id="hoover-time"
              type="time"
              value={now.time}
              onChange={(e) => edit({ time: e.target.value })}
              className={cn(
                INLINE_INPUT_BASE,
                "w-[120px] [color-scheme:light]",
              )}
            />
            Every day, for that day&apos;s Hoover Dam tour. 9:00 AM at the
            latest.
          </div>
          <p className={cn(NOTE, "m-0")}>
            If this is off at the send time, nothing goes out that day, even if
            you turn it on later. It starts at the next send time.
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className={LABEL}>Who gets it</span>
          {WHO.map(({ key, text }) =>
            typeof saved[key] === "boolean" ? (
              <label
                key={key}
                className="flex cursor-pointer items-start gap-2 text-[12.5px] text-[#1a1a1a] night:text-white/80"
              >
                <input
                  type="checkbox"
                  data-hoover={key}
                  checked={now[key]}
                  onChange={(e) => edit({ [key]: e.target.checked })}
                  className="mt-[3px] accent-[#3b82f6]"
                />
                <span>{text}</span>
              </label>
            ) : null,
          )}
          <p className={cn(NOTE, "m-0")}>
            Drivers and guides: only the people assigned to a Hoover Dam tour
            bus. They get it even if they were already texted for Morning Relay.
            Guests already sent for the day are not sent again.
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className={LABEL}>If something can&apos;t be sent</span>
          <p className={cn(NOTE, "m-0")}>
            A bus that isn&apos;t complete is not sent; the other buses still go
            out. If a bus has a red card, only its driver and guide are not
            sent. The people on shift get a Notice right away. If nobody is on
            shift, Super Admins get it.
          </p>
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center justify-end gap-3 border-t-[0.5px] border-black/[.08] px-4 py-3 night:border-white/10">
        {result ? (
          <span role="status" className={resultClass(result.tone)}>
            {result.text}
          </span>
        ) : dirty && !busy ? (
          <span data-not-saved className={resultClass("error")}>
            Not saved yet
          </span>
        ) : null}
        <button
          type="button"
          disabled={busy || !dirty}
          onClick={() => void save()}
          className={SAVE_BTN}
        >
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </section>
  );
}

/** How to use 里 Hoover 那几条（英文稿 2026-12-29 + Annie 的答案，照后端实际行为写）。 */
export function HooverHowTo() {
  return (
    <>
      <li data-howto-hoover>
        Hoover Dam morning reminder: every day at the send time, guests on that
        day&apos;s Hoover Dam tour get the morning pickup reminder (text and
        email), and the drivers and guides assigned to its tour buses get a text
        with the link to their page. Morning Relay drivers are not part of this.
        It uses the schedule saved on Dispatch at that time. If there is no
        Hoover Dam tour that day, nothing happens. The switch, the time and the
        ticks on this card take effect only after you click Save.
      </li>
      <li data-howto-hoover>
        The Hoover Dam send time can be 9:00 AM at the latest. If the switch is
        off at the send time, nothing goes out that day, even if you turn it on
        later. It starts at the next send time. If you also move the time to
        later that morning, it runs at the new time.
      </li>
      <li data-howto-hoover>
        Hoover Dam guests already sent for the day are skipped. Drivers and
        guides already texted for Hoover Dam are skipped too, unless their link
        will have expired by the first pickup. If someone also works another run
        that day, such as Morning Relay, a link texted manually on Dispatch
        doesn&apos;t count: they still get the Hoover Dam text. If you change a
        driver or guide after the send time, text the new one from Dispatch.
      </li>
      <li data-howto-hoover>
        Someone who is both the driver and the guide of a Hoover Dam bus gets
        one text, with the link to the driver page, and is counted under Drivers
        in Recent runs. If Drivers is not ticked and Guides is, they get the
        link to the guide page instead and are counted under Guides.
      </li>
      <li data-howto-hoover>
        A Hoover Dam bus that isn&apos;t complete is not sent: not its guests,
        drivers or guides. The other buses still go out. If CCL removed a bus
        that is still on Dispatch (red card), only that bus&apos;s drivers and
        guides are not texted; its guests still get the reminder.
      </li>
      <li data-howto-hoover>
        If someone is sending on Dispatch at the Hoover Dam send time, Auto Send
        tries again for up to 10 minutes, but never past the first pickup.
      </li>
      <li data-howto-hoover>
        If anything for Hoover Dam could not be sent, the Reservation Team
        members on shift get a Notice with a link to Dispatch; if none are on
        shift, their manager gets it, or Super Admins if no manager is set. If
        anyone is still not sent 10 minutes after the send time, the same people
        also get an email, with a copy to reservations@. Send what is missing
        from Dispatch: tick Send manually, then click Preview &amp; send. The
        Notice clears itself once everyone is sent.
      </li>
    </>
  );
}

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** 一类人的数：发了几个、已经发过几个……全是 0 写 0 sent；后端没给这一类 ⇒ null，不写。 */
function countsText(v: unknown): string | null {
  const c = obj(v);
  if (!Object.keys(c).length) return null;
  const parts = [
    num(c.sent) ? `${num(c.sent)} sent` : "",
    num(c.already_sent) ? `${num(c.already_sent)} already sent` : "",
    num(c.failed) ? `${num(c.failed)} failed` : "",
    num(c.no_contact) ? `${num(c.no_contact)} no contact` : "",
  ].filter(Boolean);
  return parts.join(", ") || "0 sent";
}

const names = (v: unknown) =>
  (Array.isArray(v) ? v : []).map(str).filter(Boolean);

/** 哪台车没发、为什么、几张单、哪几位司机导游。原因里已经带了的车号和名字不再写一遍。 */
function notSentText(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((row) => {
      const r = obj(row);
      const car = str(r.car);
      const why = names(r.problems)
        .map((x) => x.replace(/\.$/, ""))
        .join("; ");
      const text = [car && !why.includes(car) ? car : "", why]
        .filter(Boolean)
        .join(": ");
      // 后端的 guests 数的是订单，不是人数。
      const orders = num(r.guests);
      const crew = (one: string, v: unknown) => {
        const list = names(v).filter((n) => !why.includes(n));
        return list.length
          ? `${one}${list.length === 1 ? "" : "s"} ${list.join(", ")}`
          : "";
      };
      const who = [
        orders ? `${orders} order${orders === 1 ? "" : "s"}` : "",
        crew("driver", r.drivers),
        crew("guide", r.guides),
      ]
        .filter(Boolean)
        .join(", ");
      return text && who ? `${text} (${who})` : text || who;
    })
    .filter(Boolean);
}

/** 末尾补句号（后端的句子有的带、有的不带）。 */
const sentence = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);

/**
 * 「Notice sent to 2 people on shift.」；没写进去或没有人数 ⇒ 空。
 * 发给谁看 group（on_shift / manager / super_admin；null = Notice 本来就开着，只写人数）；旧记录没有 group，看 super_admin。
 */
function noticeSentText(v: unknown): string {
  const notice = obj(v);
  const to = num(notice.sent_to);
  if (!to) return "";
  const group =
    notice.group === undefined
      ? notice.super_admin === true
        ? "super_admin"
        : "on_shift"
      : notice.group;
  const who =
    group === "on_shift"
      ? ` ${to === 1 ? "person" : "people"} on shift`
      : group === "manager"
        ? ` manager${to === 1 ? "" : "s"}`
        : group === "super_admin"
          ? ` Super Admin${to === 1 ? "" : "s"}`
          : "";
  return `Notice sent to ${to}${who}.`;
}

/** Recent runs 里 Hoover 那一行。哪个字段缺了就不写哪一段。 */
export function hooverResult(s: Record<string, unknown>): {
  text: ReactNode;
  bad: boolean;
} {
  const counts: ReactNode[] = [];
  const guests = countsText(s.guests);
  if (guests) counts.push(<span key="guests">Guests: {guests}</span>);
  for (const who of ["drivers", "guides"] as const) {
    const t = countsText(s[who]);
    if (t)
      counts.push(
        <span key={who}>
          <WhoTag who={who} /> {t}
        </span>,
      );
  }
  const issues: string[] = [];
  const cars = notSentText(s.not_sent).join("; ");
  // too_late = 过了最早一站，或者错过了发送时间（后端两种都是 true）；名单里每条已经写了是哪一种。都收到了就不用提。
  if (s.too_late === true && cars)
    issues.push("Too late to send automatically.");
  if (cars) issues.push(sentence(`Not sent: ${cars}`));
  // 整批没发的原因，名单里通常已经逐条写了，写过就不再写一遍。
  for (const [who, why] of [
    ["Drivers", str(s.drivers_held)],
    ["Guides", str(s.guides_held)],
  ])
    if (why && !cars.includes(why.replace(/\.$/, "")))
      issues.push(sentence(`${who} not sent: ${why}`));

  const noticeText = noticeSentText(s.notice);
  const failed = [s.guests, s.drivers, s.guides].some(
    (v) => num(obj(v).failed) > 0,
  );
  const rest = [...issues, noticeText].filter(Boolean).join(" ");
  const parts = [...counts, ...(rest ? [<span key="rest">{rest}</span>] : [])];
  return {
    text: parts.length
      ? parts.flatMap((p, i) => (i ? [" · ", p] : [p]))
      : "Done",
    bad: failed || issues.length > 0,
  };
}

/**
 * Recent runs 里 8:40 补查那一行（G527，后端主窗口-08 2027-01-01 定的字段，见 types/auto-send.ts）。
 * 只有查出有事才有这一行（都发到了 = quiet，后端不给）。名单读不出来时那一行是 failed，error 是后端的整句原因，邮件和 Notice 照发。
 * 哪个字段缺了就不写哪一段。
 */
export function hooverCheckResult(s: Record<string, unknown>): {
  text: string;
  bad: boolean;
} {
  const count = (v: unknown, one: string) => {
    const n = num(v);
    return n ? `${n} ${one}${n === 1 ? "" : "s"}` : "";
  };
  const sent = count(s.emails_sent, "email");
  const failed = count(s.emails_failed, "email");
  const emails =
    [sent && `${sent} sent`, failed && `${failed} could not be sent`]
      .filter(Boolean)
      .join(", ") ||
    (s.status === "email_failed"
      ? "Some emails could not be sent"
      : s.status === "sent"
        ? "Emailed"
        : "");
  const unsent =
    [
      count(s.unsent_orders, "order"),
      count(s.unsent_drivers, "driver"),
      count(s.unsent_guides, "guide"),
    ]
      .filter(Boolean)
      .join(", ") || (num(s.unsent) ? String(num(s.unsent)) : "");
  const cars = count(s.cars_not_ready, "car");
  const parts = [
    str(s.error).replace(/\.$/, ""),
    unsent && `${unsent} not sent at the time`,
    cars && `${cars} not ready`,
    emails,
    s.notice === null
      ? "Notice could not be created"
      : noticeSentText(s.notice).replace(/\.$/, ""),
  ].filter(Boolean);
  return { text: parts.join(" · ") || "Done", bad: parts.length > 0 };
}
