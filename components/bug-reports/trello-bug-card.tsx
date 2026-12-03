"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { isStatus } from "@/lib/api-errors";
import {
  attachmentHref,
  describeTrelloError,
  fetchTrelloBug,
  isImageAttachment,
  type TrelloAttachment,
  type TrelloBug,
} from "@/lib/bug-reports-trello-api";
import { cn } from "@/lib/utils";

import { safeUrl } from "./config";
import {
  AVATAR_CLASS,
  AVATAR_PLACEHOLDER_CLASS,
  BADGE_CLASS,
  CARD_CLASS,
  CARD_LINK_CLASS,
  CARD_META_CLASS,
  CARD_TITLE_CLASS,
  DESC_SECTION_CLASS,
  DESC_TEXT_CLASS,
  EXPAND_PANEL_CLASS,
} from "./legacy-styles";
import { TrelloComments } from "./trello-comments";
import {
  formatCreated,
  isDone,
  isOverdue,
  openDay,
  type TrelloLang,
  type TrelloText,
} from "./trello-config";

/** 状态徽章：同 ClickUp 那页的配色（新建黄、进行中蓝、完成绿）。 */
const LIST_TONE = {
  to_do: "border-[#fde68a] night:border-amber-400/30 bg-[#fef3c7] night:bg-amber-400/10 text-[#92400e] night:text-amber-200",
  in_progress:
    "border-[#7dd3fc] night:border-sky-400/30 bg-[#e0f2fe] night:bg-sky-400/10 text-[#075985] night:text-sky-300",
  done: "border-[#bbf7d0] night:border-emerald-400/30 bg-[#f0fdf4] night:bg-emerald-400/10 text-[#15803d]",
} as const;

/** Urgent：用原来 P0 的红，是标签不是按钮。 */
const URGENT_TONE =
  "border-[#fca5a5] night:border-red-500/30 bg-[#fee2e2] night:bg-red-500/10 text-[#991b1b] night:text-red-300 font-semibold";

type Detail =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; attachments: TrelloAttachment[] };

export function TrelloBugCard({
  bug,
  text,
  lang,
  open,
  now,
  onToggle,
  onUnauthorized,
  onOpenImage,
}: {
  bug: TrelloBug;
  text: TrelloText;
  lang: TrelloLang;
  open: boolean;
  now: number;
  onToggle: () => void;
  onUnauthorized: () => void;
  onOpenImage: (url: string) => void;
}) {
  const done = isDone(bug);
  const overdue = isOverdue(bug, now);
  const day = openDay(bug.created_at, now);
  const link = safeUrl(bug.url);

  return (
    <article
      data-bug={bug.id}
      data-overdue={overdue ? "true" : undefined}
      className={cn(
        CARD_CLASS,
        done && "opacity-75",
        overdue && "border-l-4 border-l-[#ef4444] night:border-l-red-400",
      )}
    >
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={onToggle}
        onKeyDown={(event) => {
          if (
            event.target === event.currentTarget &&
            (event.key === "Enter" || event.key === " ")
          ) {
            event.preventDefault();
            onToggle();
          }
        }}
        className="cursor-pointer"
      >
        <div className="mb-1.5 flex flex-wrap gap-1.5">
          {bug.urgent ? (
            <span data-urgent className={cn(BADGE_CLASS, URGENT_TONE)}>
              Urgent
            </span>
          ) : null}
          <span
            title={bug.list_name}
            className={cn(BADGE_CLASS, LIST_TONE[bug.status])}
          >
            {text.lists[bug.status]}
          </span>
          {bug.workstreams.map((w) => (
            <span
              key={w}
              className={cn(
                BADGE_CLASS,
                "border-[#e2e8f0] text-[#0f172a] night:border-white/10 night:text-white/90",
              )}
            >
              {w}
            </span>
          ))}
        </div>
        <div data-card-title className={CARD_TITLE_CLASS}>
          {bug.title}
        </div>
        <div className={CARD_META_CLASS}>
          <div data-assignee className="flex items-center gap-[3px]">
            {bug.members.length ? (
              <>
                {bug.members.map((m) => {
                  const pic = safeUrl(m.avatar_url);
                  return pic ? (
                    // eslint-disable-next-line @next/next/no-img-element -- Trello 头像，外部地址
                    <img
                      key={m.id}
                      src={pic}
                      alt=""
                      title={m.full_name}
                      className={AVATAR_CLASS}
                    />
                  ) : (
                    <span
                      key={m.id}
                      title={m.full_name}
                      className={AVATAR_PLACEHOLDER_CLASS}
                    >
                      {m.initials || m.full_name.charAt(0)}
                    </span>
                  );
                })}
                <span className="text-[12px]">
                  {bug.members.map((m) => m.full_name).join(", ")}
                </span>
              </>
            ) : (
              <span className="text-[12px] text-[#64748b] night:text-white/45">
                {text.noOwner}
              </span>
            )}
          </div>
          {bug.reported_by ? (
            <span>{text.reportedBy(bug.reported_by)}</span>
          ) : null}
          <span className="max-sm:hidden">
            {text.created(formatCreated(bug.created_at))}
          </span>
          {!done && day !== null ? (
            <span
              data-open-days
              className={cn(
                "rounded-[20px] border px-[7px] py-0.5 text-[11px]",
                overdue
                  ? "border-[#fca5a5] bg-[#fee2e2] font-semibold text-[#991b1b] night:border-red-500/30 night:bg-red-500/10 night:text-red-300"
                  : "border-[#fde047] bg-[#fef9c3] text-[#854d0e] night:bg-amber-400/10 night:text-amber-200",
              )}
            >
              {text.openDays(day)}
            </span>
          ) : null}
          {bug.attachment_count ? <span>📎 {bug.attachment_count}</span> : null}
          {link ? (
            <a
              href={link}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => event.stopPropagation()}
              className={cn(CARD_LINK_CLASS, "max-sm:hidden")}
            >
              {text.viewTrello}
            </a>
          ) : null}
        </div>
      </div>
      {open ? (
        <TrelloBugDetail
          bug={bug}
          lang={lang}
          text={text}
          link={link}
          onUnauthorized={onUnauthorized}
          onOpenImage={onOpenImage}
        />
      ) : null}
    </article>
  );
}

function TrelloBugDetail({
  bug,
  lang,
  text,
  link,
  onUnauthorized,
  onOpenImage,
}: {
  bug: TrelloBug;
  lang: TrelloLang;
  text: TrelloText;
  link: string | null;
  onUnauthorized: () => void;
  onOpenImage: (url: string) => void;
}) {
  const [detail, setDetail] = useState<Detail>({ kind: "loading" });
  // 评论里传了文件以后重读一次附件（文件是挂在卡上的）。
  const [reloadKey, setReloadKey] = useState(0);
  const onUnauthorizedRef = useRef(onUnauthorized);
  onUnauthorizedRef.current = onUnauthorized;
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    if (!bug.attachment_count && !reloadKey) {
      setDetail({ kind: "ready", attachments: [] });
      return;
    }
    const controller = new AbortController();
    setDetail({ kind: "loading" });
    fetchTrelloBug(bug.id, controller.signal)
      .then((d) =>
        setDetail({ kind: "ready", attachments: d.attachments ?? [] }),
      )
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isStatus(error, 401)) onUnauthorizedRef.current();
        else
          setDetail({ kind: "error", message: describeTrelloError(error) });
      });
    return () => controller.abort();
  }, [bug.id, bug.attachment_count, reloadKey]);

  const label = "mb-0.5 mt-2.5 text-[11px] font-semibold tracking-[.05em] text-[#475569] uppercase first:mt-0 night:text-white/50";
  const attachments = detail.kind === "ready" ? detail.attachments : [];
  const images = attachments.filter(isImageAttachment);
  const files = attachments.filter((a) => !isImageAttachment(a));

  return (
    <div className={EXPAND_PANEL_CLASS}>
      <div data-bug-detail className={DESC_SECTION_CLASS}>
        <div className={label}>Description</div>
        <div className={DESC_TEXT_CLASS}>{bug.description || "—"}</div>
        <div className={label}>What it should look like</div>
        <div className={DESC_TEXT_CLASS}>{bug.expected || "—"}</div>
        <div className={label}>Link</div>
        <div className={DESC_TEXT_CLASS}>
          {bug.links.length
            ? bug.links.map((l, i) => {
                const href = safeUrl(l);
                return (
                  <div key={i}>
                    {href ? (
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#2563eb] underline-offset-2 hover:underline"
                      >
                        {l}
                      </a>
                    ) : (
                      l
                    )}
                  </div>
                );
              })
            : "—"}
        </div>
        {bug.attachment_count || attachments.length ? (
          <>
            <div className={label}>Images</div>
            {detail.kind === "loading" ? (
              <div className="text-[12px] text-[#94a3b8]">
                {lang === "zh" ? "加载中..." : "Loading..."}
              </div>
            ) : detail.kind === "error" ? (
              <div role="alert" className="text-[12px] text-[#ef4444]">
                {lang === "zh" ? "图片加载失败：" : "Could not load images: "}
                {detail.message}
              </div>
            ) : (
              <div className="mt-1 flex flex-wrap gap-1.5">
                {images.map((a) => {
                  const src = attachmentHref(a);
                  return src ? (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => onOpenImage(src)}
                      className="cursor-pointer"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element -- Trello 附件，外部地址 */}
                      <img
                        src={src}
                        alt="Bug image"
                        className="h-16 w-24 rounded-[6px] border border-[#e2e8f0] object-cover night:border-white/10"
                      />
                    </button>
                  ) : null;
                })}
                {files.map((a) => {
                  const href = attachmentHref(a);
                  return href ? (
                    <a
                      key={a.id}
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[12px] text-[#2563eb]"
                    >
                      📄 {a.name}
                    </a>
                  ) : null;
                })}
              </div>
            )}
          </>
        ) : null}
        <div className="mt-2.5 flex flex-wrap gap-3 text-[11px] text-[#64748b] sm:hidden">
          <span>{text.created(formatCreated(bug.created_at))}</span>
          {link ? (
            <a
              href={link}
              target="_blank"
              rel="noopener noreferrer"
              className={CARD_LINK_CLASS}
            >
              {text.viewTrello}
            </a>
          ) : null}
        </div>
      </div>
      <TrelloComments
        cardId={bug.id}
        lang={lang}
        onFilesUploaded={reload}
        onUnauthorized={onUnauthorized}
      />
    </div>
  );
}
