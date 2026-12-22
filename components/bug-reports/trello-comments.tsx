"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { FileDropZone } from "@/components/ui/file-drop";
import { isStatus } from "@/lib/api-errors";
import {
  describeTrelloError,
  fetchTrelloComments,
  postTrelloComment,
  commentDisplayText,
  type TrelloComment,
  uploadTrelloAttachment,
} from "@/lib/bug-reports-trello-api";
import { cn } from "@/lib/utils";

import { PANEL_LABEL_CLASS } from "./legacy-styles";
import type { TrelloLang } from "./trello-config";

const TEXT = {
  zh: {
    history: "评论历史",
    addComment: "发表评论",
    holder: "留言…",
    selectFiles: "📎 点击或拖文件到这里",
    send: "发送",
    sending: "提交中...",
    ok: "✓ 已提交到 Trello",
    loading: "加载中...",
    fail: "加载失败",
    none: "暂无评论",
    needContent: "请输入内容或选择文件",
    submitFail: "提交失败：",
    attachFail: "附件上传失败：",
  },
  en: {
    history: "Comment History",
    addComment: "Add Comment",
    holder: "Add a comment…",
    selectFiles: "📎 Click or drag files here",
    send: "Send",
    sending: "Submitting...",
    ok: "✓ Submitted to Trello",
    loading: "Loading...",
    fail: "Failed to load",
    none: "No comments yet",
    needContent: "Please enter a comment or select a file",
    submitFail: "Submit failed: ",
    attachFail: "Attachment upload failed: ",
  },
} as const;

type LoadState =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ready"; comments: TrelloComment[] };

/**
 * 一张 Trello bug 卡的评论（G408）。版式同 ClickUp 那套（task-comments.tsx）：左边最新一条 + 评论历史，右边发评论。
 * 文件先传到卡上（详情的 Images 里能看到），再发评论；正文只传纯文本，「名字: 」由服务端按登录人加。
 * 只有文件没有字时，评论写「📎 Uploaded N file(s)」（进 Trello 的字一律英文）。
 * ⚠️ 发出去就进线上 Trello，本系统删不掉。
 */
export function TrelloComments({
  cardId,
  lang,
  onFilesUploaded,
  onUnauthorized,
}: {
  cardId: string;
  lang: TrelloLang;
  /** 传了文件：让详情重读附件。 */
  onFilesUploaded: () => void;
  onUnauthorized: () => void;
}) {
  const text = TEXT[lang];
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  // 已经传上去、评论还没发出去的文件个数：再点发送时补发，不重复上传。
  const [pendingUploaded, setPendingUploaded] = useState(0);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const onUnauthorizedRef = useRef(onUnauthorized);
  onUnauthorizedRef.current = onUnauthorized;

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setState({ kind: "loading" });
      try {
        const comments = await fetchTrelloComments(cardId, signal);
        if (signal?.aborted) return;
        setState({ kind: "ready", comments });
      } catch (error) {
        if (signal?.aborted) return;
        if (isStatus(error, 401)) {
          onUnauthorizedRef.current();
          return;
        }
        setState({ kind: "error" });
      }
    },
    [cardId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function submit() {
    const body = draft.trim();
    if (!body && !files.length && !pendingUploaded) {
      setNotice({ tone: "error", text: text.needContent });
      return;
    }
    setSending(true);
    setNotice(null);
    const failed: string[] = [];
    const failedFiles: File[] = [];
    let uploaded = pendingUploaded;
    try {
      for (const file of files) {
        try {
          await uploadTrelloAttachment(cardId, file);
          uploaded++;
        } catch (error) {
          if (isStatus(error, 401)) {
            onUnauthorized();
            return;
          }
          failed.push(`${file.name} (${describeTrelloError(error)})`);
          failedFiles.push(file);
        }
      }
      setFiles(failedFiles);
      setPendingUploaded(uploaded);
      if (uploaded > pendingUploaded) onFilesUploaded();
      if (body || uploaded)
        await postTrelloComment(
          cardId,
          body || `📎 Uploaded ${uploaded} file${uploaded > 1 ? "s" : ""}`,
        );
      setPendingUploaded(0);
      setDraft("");
      setNotice(
        failed.length
          ? { tone: "error", text: `${text.attachFail}${failed.join(", ")}` }
          : { tone: "ok", text: text.ok },
      );
      void load();
    } catch (error) {
      if (isStatus(error, 401)) {
        onUnauthorized();
        return;
      }
      setNotice({
        tone: "error",
        text: `${text.submitFail}${describeTrelloError(error)}`,
      });
    } finally {
      setSending(false);
    }
  }

  const [latest, ...older] = state.kind === "ready" ? state.comments : [];
  const hint = "text-[13px] text-[#1a1a1a] night:text-white/45";

  return (
    <div className="grid min-w-0 items-start gap-4 min-[901px]:grid-cols-[1fr_280px]">
      <div className="min-w-0">
        {/* 12-03 Annie 截图：最新一条放在 Comment History 标题下面（不在标题上面）。 */}
        <div className={PANEL_LABEL_CLASS}>{text.history}</div>
        {latest ? <CommentCard comment={latest} wide /> : null}
        <div className="flex min-w-0 flex-wrap gap-2.5 pb-2">
          {state.kind === "loading" ? (
            <span className={hint}>{text.loading}</span>
          ) : state.kind === "error" ? (
            <span className="text-[13px] text-[#ef4444] night:text-red-300">
              {text.fail}
            </span>
          ) : !latest ? (
            <span className={hint}>{text.none}</span>
          ) : (
            older.map((c) => <CommentCard key={c.id} comment={c} />)
          )}
        </div>
      </div>
      <div className="rounded-[10px] border border-[#e2e8f0] bg-paper p-3 night:border-white/10 night:bg-white/[.04]">
        <div className={PANEL_LABEL_CLASS}>{text.addComment}</div>
        <textarea
          aria-label={text.addComment}
          value={draft}
          disabled={sending}
          placeholder={text.holder}
          onChange={(event) => setDraft(event.target.value)}
          className="mb-2 block min-h-[70px] w-full resize-y rounded-[6px] border border-[#e2e8f0] bg-paper px-2 py-1.5 text-[12px] text-[#0f172a] night:border-white/10 night:bg-white/[.04] night:text-white/90"
        />
        <FileDropZone multiple disabled={sending} className="mb-2">
          <button
            type="button"
            disabled={sending}
            onClick={() => fileRef.current?.click()}
            className="w-full cursor-pointer rounded-[6px] border-2 border-dashed border-[#e2e8f0] p-2.5 text-center text-[12px] text-[#1a1a1a] night:border-white/10 night:text-white/45"
          >
            {text.selectFiles}
          </button>
          <input
            ref={fileRef}
            type="file"
            multiple
            aria-label={text.selectFiles}
            className="hidden"
            onChange={(event) => {
              setFiles([...(event.target.files ?? [])]);
              event.target.value = "";
            }}
          />
          {files.length ? (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {files.map((f, i) => (
                <span
                  key={i}
                  className="rounded-[6px] border border-[#e2e8f0] bg-[#f1f5f9] px-2.5 py-[3px] text-[12px] text-[#1a1a1a] night:border-white/10 night:bg-white/[.04] night:text-white/75"
                >
                  📄 {f.name}
                </span>
              ))}
            </div>
          ) : null}
        </FileDropZone>
        <button
          type="button"
          disabled={sending}
          onClick={() => void submit()}
          className="w-full cursor-pointer rounded-[6px] border-0 bg-[#3b82f6] p-2 text-[13px] font-medium text-white hover:bg-[#2f76e8] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {sending ? text.sending : text.send}
        </button>
        {notice ? (
          <p
            role={notice.tone === "error" ? "alert" : "status"}
            className={cn(
              "mt-1.5 text-[12px]",
              notice.tone === "ok"
                ? "text-[#16a34a] night:text-emerald-300"
                : "text-[#ef4444] night:text-red-300",
            )}
          >
            {notice.text}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function CommentCard({
  comment: c,
  wide = false,
}: {
  comment: TrelloComment;
  wide?: boolean;
}) {
  const t = Date.parse(c.created_at);
  return (
    <div
      data-comment
      className={cn(
        "border border-[#e2e8f0] bg-paper night:border-white/10 night:bg-white/[.03]",
        wide
          ? "mb-3 w-full rounded-[10px] px-4 py-3"
          : "max-h-[180px] w-[200px] flex-none overflow-y-auto rounded-[8px] px-3 py-2.5",
      )}
    >
      <div className="mb-1 text-right text-[11px] text-[#1a1a1a] night:text-white/45">
        {Number.isNaN(t)
          ? ""
          : new Date(t).toLocaleString("en-US", {
              timeZone: "America/Los_Angeles",
              month: "numeric",
              day: "numeric",
              year: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })}
      </div>
      <div className="text-[12px] leading-[1.6] [overflow-wrap:anywhere] whitespace-pre-wrap text-[#1a1a1a] night:text-white/75">
        {commentDisplayText(c)}
      </div>
    </div>
  );
}
