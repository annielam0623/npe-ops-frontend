"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { CenteredPage } from "@/components/ui/centered-page";
import { ErrorBanner } from "@/components/ui/panel";
import { usePhoneCollapse, usePhoneInfo } from "@/components/ui/phone";
import { plex } from "@/components/ui/plex-font";
import { describeError, isStatus } from "@/lib/api-errors";
import { fetchCurrentUser } from "@/lib/auth-api";
import {
  fetchIgnoredSenders,
  fetchPublicMailboxes,
  saveIgnoredSenders,
  savePublicMailboxes,
} from "@/lib/dashboard-api";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { cn } from "@/lib/utils";
import type { PublicMailboxLists } from "@/types";

/** 三张公共邮箱名单（一个接口）+ Ignored senders（另一个接口）。 */
type ListKey = keyof PublicMailboxLists | "ignored";
type Lists = Record<ListKey, string[]>;

type View =
  | { kind: "loading" }
  | { kind: "forbidden" }
  | { kind: "error"; message: string }
  | { kind: "ready" };

/** 一块名单的暂存：存过的 + 页面上新加的（虚线 New）+ 划掉的（可 Undo）。按 Save 才一起存。 */
interface Draft {
  added: string[];
  removed: string[];
}

/** 一次 Save 里每个接口的结果：lists = 三张公共邮箱名单，ignored = Ignored senders。 */
interface PartResult {
  part: "lists" | "ignored";
  ok: boolean;
  message?: string;
}

const PART_LABEL: Record<PartResult["part"], string> = {
  lists: "Public mailbox lists",
  ignored: "Ignored senders",
};

const PM_KEYS = ["prefixes", "emails", "exceptions"] as const;

const EMPTY: Lists = { prefixes: [], emails: [], exceptions: [], ignored: [] };
const NO_DRAFT: Record<ListKey, Draft> = {
  prefixes: { added: [], removed: [] },
  emails: { added: [], removed: [] },
  exceptions: { added: [], removed: [] },
  ignored: { added: [], removed: [] },
};

const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

/** 四块的名字、说明、输入框提示、校验（前三块块名照后端 24 接口第 3 节）。 */
const BLOCKS: {
  key: ListKey;
  title: string;
  unit: [string, string];
  help: string;
  placeholder: string;
  check: (v: string) => string;
}[] = [
  {
    key: "prefixes",
    title: "Start of address",
    unit: ["word", "words"],
    help: "An address is public when the part before @ starts with one of these words. info, info2, info.us, booking-us and customer.service count. A word followed straight by more letters does not: infomeilid and tourism do not count. Addresses with + (tickets+123456@…) never count by start.",
    placeholder: "Word, e.g. agency",
    check: (v) => (/^[a-z]+$/.test(v) ? "" : "Letters only (a–z), no spaces."),
  },
  {
    key: "emails",
    title: "Public addresses",
    unit: ["address", "addresses"],
    help: "Always public, whatever the address starts with. Add the full address.",
    placeholder: "name@example.com",
    check: (v) => (isEmail(v) ? "" : "Enter a full email address."),
  },
  {
    key: "exceptions",
    title: "Not public",
    unit: ["address", "addresses"],
    help: "Never public, even if the start matches a word above (for example a guest’s own address that starts with info). Emails from these addresses are matched by the sender, as before.",
    placeholder: "name@example.com",
    check: (v) => (isEmail(v) ? "" : "Enter a full email address."),
  },
  {
    key: "ignored",
    title: "Ignored senders",
    unit: ["address", "addresses"],
    help: "Email from these addresses is not taken in (no order thread, no card). Add the full address.",
    placeholder: "name@example.com",
    check: (v) => (isEmail(v) ? "" : "Enter a full email address."),
  },
];

const LEAVE_MESSAGE =
  "You have unsaved changes to the public mailbox lists. Leave without saving?";

const isDirty = (d: Draft) => d.added.length > 0 || d.removed.length > 0;
const merged = (saved: string[], d: Draft) =>
  saved.filter((v) => !d.removed.includes(v)).concat(d.added);

/**
 * Settings › Public Mailboxes（G422，preview https://claude.ai/artifact/Dfi5xZLZnpcRmM7QrNaVrj v3，
 * Annie 2026-12-09「两个都动手」）。后端 GET / PUT /booking-notes/multi/public-mailboxes（admin / Super Admin，其他人 403）。
 * - 三块：Start of address / Public addresses / Not public；Add 灰绿只先加在页面上，× 先划线可 Undo；
 * - 后端是一个 PUT 整份存三块 ⇒ 页面底部一个蓝色 Save（不分块存，免得把别块没存的改动带走）；
 * - Saved 绿字；失败红字，照抄后端那句英文 detail；有没存的改动时离开页面先问。
 * 数据从哪来：后端 settings（种子 = 方案的开头词 + Annie 在名单 Excel 圈的「算」）；到哪去：后端收信时判公共邮箱，下一封信起生效；
 * 每次改动后端写 action_log（entity public_mailboxes）。
 *
 * 第四块 Ignored senders（preview https://claude.ai/artifact/MkuWnpyaC82q1vrLrVRuw2，Annie 2026-12-11「两件都动手」）：
 * - 接口另一个：GET / PUT /booking-notes/multi/ignored-senders {emails}；GET 404（后端没上线）⇒ 这块和说明里那一句都不出；
 * - 同一个底部 Save：哪部分改了就只 PUT 哪部分；有一部分失败时，红字写明是哪部分（另一部分存上了的写绿字）。
 * - 地址只当纯文字显示（可能带 < > "），不用 innerHTML。
 * 数据从哪来：后端设置（种子 3 个平台 no-reply 地址）；到哪去：后端收信时跳过这些发件人，下一封信起不建订单对话、不出 Multi Orders 卡。
 */
export function PublicMailboxesView() {
  const [view, setView] = useState<View>({ kind: "loading" });
  const [saved, setSaved] = useState<Lists>(EMPTY);
  const [draft, setDraft] = useState<Record<ListKey, Draft>>(NO_DRAFT);
  /** 后端有 ignored-senders 接口（GET 不是 404）才出第四块。 */
  const [hasIgnored, setHasIgnored] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<PartResult[] | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const redirectingRef = useRef(false);
  const info = usePhoneInfo("About public mailboxes");

  const redirectToLogin = useCallback(() => {
    if (!redirectingRef.current) {
      redirectingRef.current = true;
      window.location.href = buildLegacyLoginRedirectUrl(window.location.href);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setView({ kind: "loading" });
    (async () => {
      try {
        const me = await fetchCurrentUser(signal);
        if (signal.aborted) return;
        if (!me.is_admin) {
          setView({ kind: "forbidden" });
          return;
        }
        const [lists, ignored] = await Promise.all([
          fetchPublicMailboxes(signal),
          fetchIgnoredSenders(signal).catch((error: unknown) => {
            if (isStatus(error, 404)) return null;
            throw error;
          }),
        ]);
        if (signal.aborted) return;
        setSaved({ ...normalize(lists), ignored: clean(ignored?.emails) });
        setHasIgnored(ignored !== null);
        setDraft(NO_DRAFT);
        setView({ kind: "ready" });
      } catch (error) {
        if (signal.aborted) return;
        if (isStatus(error, 401)) redirectToLogin();
        else if (isStatus(error, 403)) setView({ kind: "forbidden" });
        else setView({ kind: "error", message: describeError(error) });
      }
    })();
    return () => controller.abort();
  }, [reloadKey, redirectToLogin]);

  const blocks = BLOCKS.filter((b) => b.key !== "ignored" || hasIgnored);
  const listsDirty = PM_KEYS.some((k) => isDirty(draft[k]));
  const ignoredDirty = hasIgnored && isDirty(draft.ignored);
  const dirty = listsDirty || ignoredDirty;
  useLeaveGuard(dirty, LEAVE_MESSAGE);

  function change(key: ListKey, next: Draft) {
    setDraft((prev) => ({ ...prev, [key]: next }));
    setResult(null);
  }

  async function save() {
    if (!dirty || saving) return;
    setSaving(true);
    setResult(null);
    const tasks: Promise<PartResult>[] = [];
    let unauthorized = false;
    const fail = (part: PartResult["part"]) => (error: unknown) => {
      if (isStatus(error, 401)) unauthorized = true;
      return { part, ok: false, message: describeError(error) };
    };
    if (listsDirty) {
      const body = Object.fromEntries(
        PM_KEYS.map((k) => [k, merged(saved[k], draft[k])]),
      ) as unknown as PublicMailboxLists;
      tasks.push(
        savePublicMailboxes(body).then((res) => {
          const next = normalize(res);
          setSaved((prev) => ({ ...prev, ...next }));
          setDraft((prev) => ({
            ...prev,
            prefixes: NO_DRAFT.prefixes,
            emails: NO_DRAFT.emails,
            exceptions: NO_DRAFT.exceptions,
          }));
          return { part: "lists" as const, ok: true };
        }, fail("lists")),
      );
    }
    if (ignoredDirty) {
      tasks.push(
        saveIgnoredSenders(merged(saved.ignored, draft.ignored)).then(
          (res) => {
            setSaved((prev) => ({ ...prev, ignored: clean(res.emails) }));
            setDraft((prev) => ({ ...prev, ignored: NO_DRAFT.ignored }));
            return { part: "ignored" as const, ok: true };
          },
          fail("ignored"),
        ),
      );
    }
    const parts = await Promise.all(tasks);
    setSaving(false);
    if (unauthorized) {
      redirectToLogin();
      return;
    }
    setResult(parts);
  }

  return (
    <CenteredPage as="main" className={cn(plex.className, "text-[#f8fafc]")}>
      <h1 className="sr-only">Public Mailboxes</h1>
      <div className="mb-4 flex items-start">
        <p className={cn("max-w-[78ch] text-[13px] text-white/60", info.hide)}>
          Emails from public mailboxes are matched to bookings one by one, by
          the order number, phone and guest name in the email, not by the
          sender’s address. Use it for agencies and partners who book for many
          guests. An address is public if it is in Public addresses, or it
          starts with a Start of address word and is not in Not public. Changes
          apply to the next email after you save.
          {view.kind === "ready" && hasIgnored ? (
            <span data-pm-ignored-intro>
              {" "}
              Add an address under Ignored senders to stop its emails coming in
              (e.g. booking-platform notifications).
            </span>
          ) : null}
        </p>
        {info.button}
      </div>

      {view.kind === "loading" ? (
        <Box>Loading…</Box>
      ) : view.kind === "forbidden" ? (
        <Box>
          <p className="font-semibold">Admin access required</p>
          <p className="mt-1 text-white/60">
            Only admins can change the public mailbox lists.
          </p>
        </Box>
      ) : view.kind === "error" ? (
        <ErrorBanner
          dark
          actionLabel="Retry"
          onAction={() => setReloadKey((k) => k + 1)}
        >
          Failed to load the public mailbox lists: {view.message}
        </ErrorBanner>
      ) : (
        <>
          {blocks.map((b) => (
            <ListBlock
              key={b.key}
              block={b}
              saved={saved[b.key]}
              draft={draft[b.key]}
              disabled={saving}
              onChange={(next) => change(b.key, next)}
            />
          ))}
          <div
            data-pm-footer
            className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5"
          >
            <button
              type="button"
              data-pm-save
              onClick={() => void save()}
              disabled={!dirty || saving}
              className="cursor-pointer rounded-[9px] border border-[#3b82f6] bg-[#3b82f6] px-4 py-1.5 text-[13px] font-bold text-white hover:bg-[#2f76e8] disabled:cursor-default disabled:opacity-40"
            >
              {saving ? "Saving…" : "Save"}
            </button>
            {dirty && !saving ? (
              <span className="text-xs text-white/60">Unsaved changes</span>
            ) : null}
            <span
              role="status"
              data-pm-result
              className="text-[12.5px] font-semibold"
            >
              <SaveResult parts={result} />
            </span>
          </div>
        </>
      )}
    </CenteredPage>
  );
}

/**
 * 全存上 ⇒ Saved（绿）；只存一部分且失败 ⇒「Not saved. detail」（三张名单的照旧），
 * Ignored senders 失败写明「Ignored senders not saved.」；两部分一起存、一好一坏 ⇒ 各写一句，好的绿、坏的红。
 */
function SaveResult({ parts }: { parts: PartResult[] | null }) {
  if (!parts || parts.length === 0) return null;
  if (parts.every((p) => p.ok))
    return <span className="text-[#4ade80]">Saved</span>;
  const mixed = parts.length > 1;
  return (
    <>
      {parts.map((p, i) => (
        <span key={p.part} data-pm-part={p.part}>
          {i > 0 ? " " : null}
          {p.ok ? (
            <span className="text-[#4ade80]">{PART_LABEL[p.part]} saved.</span>
          ) : (
            <span role="alert" className="text-[#f87171]">
              {mixed || p.part === "ignored"
                ? `${PART_LABEL[p.part]} not saved.`
                : "Not saved."}{" "}
              {p.message}
            </span>
          )}
        </span>
      ))}
    </>
  );
}

/** 去掉空值；不是数组当空的（老后端 / 半截数据不让页面崩）。 */
function clean(a: unknown): string[] {
  return Array.isArray(a)
    ? a.filter((x): x is string => typeof x === "string" && !!x.trim())
    : [];
}

/** 后端回来的三张单去掉空值；缺哪张当空的。 */
function normalize(
  lists: Partial<PublicMailboxLists>,
): Pick<Lists, (typeof PM_KEYS)[number]> {
  return {
    prefixes: clean(lists.prefixes),
    emails: clean(lists.emails),
    exceptions: clean(lists.exceptions),
  };
}

/** 手机上每块先只露 8 个，其余点「Show all」再看。 */
const PHONE_CHIPS = 8;

function ListBlock({
  block,
  saved,
  draft,
  disabled,
  onChange,
}: {
  block: (typeof BLOCKS)[number];
  saved: string[];
  draft: Draft;
  disabled: boolean;
  onChange: (next: Draft) => void;
}) {
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [showAll, setShowAll] = useState(false);
  const info = usePhoneInfo(`About ${block.title}`);
  const add = usePhoneCollapse();
  const count = saved.length - draft.removed.length + draft.added.length;

  function handleAdd() {
    const v = value.trim().toLowerCase();
    if (!v) {
      setError("Type something first.");
      return;
    }
    const bad = block.check(v);
    if (bad) {
      setError(bad);
      return;
    }
    if (saved.includes(v) || draft.added.includes(v)) {
      // 划掉过的再加回来 = Undo。
      if (draft.removed.includes(v)) {
        onChange({ ...draft, removed: draft.removed.filter((x) => x !== v) });
        setValue("");
        setError("");
        return;
      }
      setError("Already on the list.");
      return;
    }
    onChange({ ...draft, added: [...draft.added, v] });
    setValue("");
    setError("");
  }

  const inputId = `pm-add-${block.key}`;
  return (
    <section
      data-pm-block={block.key}
      aria-labelledby={`pm-title-${block.key}`}
      className="mb-2.5 rounded-[16px] border border-white/[.14] bg-[#0b1a2c] px-4 py-3.5"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id={`pm-title-${block.key}`} className="m-0 text-[15px] font-bold">
          {block.title}
        </h2>
        <span data-pm-count className="text-xs text-white/60">
          {count} {count === 1 ? block.unit[0] : block.unit[1]}
        </span>
        {info.button}
      </div>
      <p
        className={cn(
          "mt-1.5 max-w-[78ch] text-[12.5px] text-white/60",
          info.hide,
        )}
      >
        {block.help}
      </p>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {saved.length === 0 && draft.added.length === 0 ? (
          <span className="text-[12.5px] text-white/40">None yet</span>
        ) : null}
        {saved.map((v, i) => {
          const removed = draft.removed.includes(v);
          return (
            <span
              key={v}
              data-pm-chip={v}
              data-removed={removed || undefined}
              className={cn(
                "inline-flex items-center gap-1 rounded-full border border-white/25 px-2.5 py-0.5 text-[12.5px]",
                removed && "text-white/50 line-through",
                !showAll && i >= PHONE_CHIPS && "max-sm:hidden",
              )}
            >
              {v}
              {removed ? (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    onChange({
                      ...draft,
                      removed: draft.removed.filter((x) => x !== v),
                    })
                  }
                  className="inline-block cursor-pointer pl-1 font-semibold text-[#f9a8d4] no-underline hover:text-[#fbcfe8]"
                >
                  Undo
                </button>
              ) : (
                <button
                  type="button"
                  aria-label={`Remove ${v}`}
                  disabled={disabled}
                  onClick={() =>
                    onChange({ ...draft, removed: [...draft.removed, v] })
                  }
                  className="cursor-pointer px-0.5 text-white/60 hover:text-red-300"
                >
                  ×
                </button>
              )}
            </span>
          );
        })}
        {!showAll && saved.length > PHONE_CHIPS ? (
          <button
            type="button"
            onClick={() => setShowAll(true)}
            className="text-xs font-semibold text-white/60 underline sm:hidden"
          >
            Show all {saved.length}
          </button>
        ) : null}
        {draft.added.map((v) => (
          <span
            key={v}
            data-pm-chip={v}
            data-added
            className="inline-flex items-center gap-1 rounded-full border border-dashed border-[#6b8e74] px-2.5 py-0.5 text-[12.5px] text-[#c7dccb]"
          >
            {v}
            <small className="font-semibold text-[#fbbf24]">New</small>
            <button
              type="button"
              aria-label={`Remove ${v}`}
              disabled={disabled}
              onClick={() =>
                onChange({
                  ...draft,
                  added: draft.added.filter((x) => x !== v),
                })
              }
              className="cursor-pointer px-0.5 text-white/60 hover:text-red-300"
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <button
        type="button"
        aria-expanded={add.open}
        onClick={add.toggle}
        className="mt-2.5 rounded-md border border-white/[.18] bg-white/[.05] px-2.5 py-1 text-xs font-semibold text-[#f8fafc] sm:hidden"
      >
        {add.open ? "Close" : "+ Add"}
      </button>
      <form
        className={cn("mt-2.5 flex flex-wrap items-center gap-2", add.hide)}
        onSubmit={(e) => {
          e.preventDefault();
          handleAdd();
        }}
      >
        <input
          id={inputId}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError("");
          }}
          disabled={disabled}
          placeholder={block.placeholder}
          aria-label={`Add to ${block.title}`}
          className="min-h-8 w-[260px] max-w-full rounded-lg border border-white/20 bg-black/[.28] px-2.5 py-1 text-[13px] text-[#f8fafc] outline-none focus-visible:outline-2 focus-visible:outline-[#38bdf8] disabled:opacity-60"
        />
        {/* 灰绿 Add：只先加在页面上，按页面底部的 Save 才存（Annie 2026-10-30）。 */}
        <button
          type="submit"
          data-pm-add
          disabled={disabled}
          className="cursor-pointer rounded-[9px] border border-[#6b8e74] bg-[#6b8e74] px-3.5 py-1 text-[13px] font-bold text-white disabled:opacity-50"
        >
          Add
        </button>
        {error ? (
          <span role="alert" className="text-xs text-[#f87171]">
            {error}
          </span>
        ) : null}
      </form>
    </section>
  );
}

function Box({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-[18px] border border-white/10 bg-white/[.032] px-[22px] py-10 text-center text-sm text-white/60">
      {children}
    </div>
  );
}
