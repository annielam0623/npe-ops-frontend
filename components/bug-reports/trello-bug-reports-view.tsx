"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { HowToUse } from "@/components/ui/how-to-use";
import { Panel } from "@/components/ui/panel";
import { PhoneMore, usePhoneInfo } from "@/components/ui/phone";
import { SelectMenu } from "@/components/ui/select-menu";
import { isStatus } from "@/lib/api-errors";
import { fetchCurrentUser } from "@/lib/auth-api";
import {
  describeTrelloError,
  fetchTrelloBugs,
  type TrelloBug,
  type TrelloStatus,
} from "@/lib/bug-reports-trello-api";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";
import { cn } from "@/lib/utils";

import { ImageLightbox } from "./image-lightbox";
import { LegacySearch } from "./legacy-search";
import {
  COUNT_CLASS,
  ERROR_CLASS,
  HEADER_SUB_CLASS,
  HEADER_TITLE_CLASS,
  LOADING_CLASS,
  REFRESH_BUTTON_CLASS,
  TOOLBAR_INPUT_CLASS,
} from "./legacy-styles";
import { TrelloBugCard } from "./trello-bug-card";
import {
  compareTrelloBugs,
  isDone,
  isOverdue,
  matchesTrelloStat,
  TRELLO_STATUSES,
  TRELLO_TEXT,
  TRELLO_WORKSTREAMS,
  type TrelloLang,
  type TrelloSortKey,
  type TrelloStatKey,
} from "./trello-config";
import { TrelloNewBugDialog } from "./trello-new-bug-dialog";

type LoadState =
  | { kind: "loading"; previous: TrelloBug[] | null }
  | { kind: "forbidden" }
  | { kind: "error"; message: string }
  | { kind: "ready"; cards: TrelloBug[] };

interface Filters {
  search: string;
  urgent: "" | "yes" | "no";
  status: "" | TrelloStatus;
  workstream: string;
  assignee: string;
  reporter: string;
  sort: TrelloSortKey;
}

const EMPTY_FILTERS: Filters = {
  search: "",
  urgent: "",
  status: "",
  workstream: "",
  assignee: "",
  reporter: "",
  sort: "urgent",
};

const SELECT = cn(TOOLBAR_INPUT_CLASS, "cursor-pointer");
const WHITE_BUTTON =
  "cursor-pointer rounded-[8px] border border-[#e2e8f0] bg-paper px-3.5 py-1.5 text-[13px] font-semibold text-[#0f172a] no-underline night:border-white/10 night:bg-white/[.04] night:text-white/90";

/**
 * Bug Reports（G408）：读写 Trello「Daily Task」看板上【Bug】开头的卡。
 * 版式照 ClickUp 那页（数字卡 + 状态按钮 + 筛选 + 卡片），状态只有待办 / 进行中 / 完成；
 * 严重程度只有 Urgent；没完成的第 3 天起标红。ClickUp 旧单在 /bug-reports/history（只读）。
 */
export function TrelloBugReportsView() {
  const [lang, setLang] = useState<TrelloLang>("en");
  const text = TRELLO_TEXT[lang];
  const info = usePhoneInfo();
  const [state, setState] = useState<LoadState>({
    kind: "loading",
    previous: null,
  });
  const [reloadKey, setReloadKey] = useState(0);
  const [who, setWho] = useState("");
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [stat, setStat] = useState<TrelloStatKey | null>(null);
  const [pill, setPill] = useState<TrelloStatus | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [newBugOpen, setNewBugOpen] = useState(false);
  const [image, setImage] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const redirectingRef = useRef(false);

  const redirectToLogin = useCallback(() => {
    if (!redirectingRef.current) {
      redirectingRef.current = true;
      window.location.href = buildLegacyLoginRedirectUrl(window.location.href);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchCurrentUser(controller.signal)
      .then((me) => setWho(me.display_name || me.username))
      .catch(() => {
        // 拿不到名字只影响弹窗里那行 Reported by 的显示；后端按 session 写。
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setState((prev) => ({
      kind: "loading",
      previous:
        prev.kind === "ready"
          ? prev.cards
          : prev.kind === "loading"
            ? prev.previous
            : null,
    }));
    fetchTrelloBugs(controller.signal)
      .then((data) => {
        setState({ kind: "ready", cards: data.cards ?? [] });
        setNow(Date.now());
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isStatus(error, 401)) redirectToLogin();
        else if (isStatus(error, 403)) setState({ kind: "forbidden" });
        else setState({ kind: "error", message: describeTrelloError(error) });
      });
    return () => controller.abort();
  }, [reloadKey, redirectToLogin]);

  const list: TrelloBug[] | null =
    state.kind === "ready"
      ? state.cards
      : state.kind === "loading"
        ? state.previous
        : null;
  const cards = useMemo(() => list ?? [], [list]);

  const assigneeNames = useMemo(
    () =>
      [...new Set(cards.flatMap((c) => c.members.map((m) => m.full_name)))].sort(),
    [cards],
  );
  const reporters = useMemo(
    () =>
      [
        ...new Set(
          cards.map((c) => c.reported_by).filter((r): r is string => !!r),
        ),
      ].sort(),
    [cards],
  );

  const filtered = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    return cards
      .filter((c) => {
        if (!matchesTrelloStat(c, stat, now)) return false;
        const names = c.members.map((m) => m.full_name);
        if (
          q &&
          !c.title.toLowerCase().includes(q) &&
          !names.join(" ").toLowerCase().includes(q)
        )
          return false;
        const status = pill ?? filters.status;
        if (status && c.status !== status) return false;
        if (filters.urgent === "yes" && !c.urgent) return false;
        if (filters.urgent === "no" && c.urgent) return false;
        if (filters.workstream && !c.workstreams.includes(filters.workstream))
          return false;
        if (filters.assignee && !names.includes(filters.assignee)) return false;
        if (filters.reporter && c.reported_by !== filters.reporter)
          return false;
        return true;
      })
      .sort((a, b) => compareTrelloBugs(a, b, filters.sort));
  }, [cards, filters, stat, pill, now]);

  const openCards = cards.filter((c) => !isDone(c));
  const stats: {
    key: TrelloStatKey | null;
    label: string;
    value: number;
    color: string;
  }[] = [
    { key: null, label: text.allBug, value: cards.length, color: "#0f172a" },
    { key: "open", label: text.open, value: openCards.length, color: "#0369a1" },
    {
      key: "urgent",
      label: text.urgent,
      value: openCards.filter((c) => c.urgent).length,
      color: "#dc2626",
    },
    {
      key: "no-owner",
      label: text.noAssignee,
      value: openCards.filter((c) => !c.members.length).length,
      color: "#9333ea",
    },
    {
      key: "overdue",
      label: text.overdue,
      value: openCards.filter((c) => isOverdue(c, now)).length,
      color: "#dc2626",
    },
  ];
  const otherFilters =
    !!filters.search.trim() ||
    !!filters.urgent ||
    !!filters.status ||
    !!filters.workstream ||
    !!filters.assignee ||
    !!filters.reporter ||
    !!pill;
  const set = <K extends keyof Filters>(key: K, value: Filters[K]) =>
    setFilters((f) => ({ ...f, [key]: value }));

  return (
    <main className="text-stone-800 night:text-white/90">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className={HEADER_TITLE_CLASS}>Bug Reports</span>
          {info.button}
          <span className={cn(HEADER_SUB_CLASS, info.hide)}>
            {text.pageSub}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <PhoneMore>
            <button
              type="button"
              onClick={() => setLang((l) => (l === "zh" ? "en" : "zh"))}
              className={WHITE_BUTTON}
            >
              {text.langButton}
            </button>
            <Link href="/bug-reports/history" className={WHITE_BUTTON}>
              {text.history}
            </Link>
            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              className={REFRESH_BUTTON_CLASS}
            >
              {text.refresh}
            </button>
          </PhoneMore>
          <button
            type="button"
            disabled={state.kind === "forbidden"}
            onClick={() => setNewBugOpen(true)}
            className={cn(
              WHITE_BUTTON,
              "font-bold hover:border-[#94a3b8] disabled:cursor-not-allowed disabled:opacity-60",
            )}
          >
            {text.newBug}
          </button>
        </div>
      </header>

      {state.kind === "forbidden" ? (
        <Panel>
          <p className="font-medium text-stone-800 night:text-white/90">
            Staff access required
          </p>
        </Panel>
      ) : (
        <>
          <section
            aria-label="Summary"
            className="mb-5 grid grid-cols-3 gap-2.5 lg:grid-cols-5"
          >
            {stats.map((s) => {
              const active = s.key ? stat === s.key : false;
              return (
                <button
                  key={s.label}
                  type="button"
                  aria-pressed={s.key ? stat === s.key : !stat}
                  onClick={() => {
                    setStat((cur) => (s.key && cur !== s.key ? s.key : null));
                    setPill(null);
                  }}
                  className={cn(
                    "cursor-pointer rounded-[12px] border px-4 py-3.5 text-left transition-[border-color,box-shadow] duration-150 select-none max-sm:px-2.5 max-sm:py-2",
                    active
                      ? "border-[#0f172a] bg-[#f8fafc] shadow-[0_0_0_2px_#0f172a] night:bg-white/[.04]"
                      : "border-[#e2e8f0] bg-paper hover:border-[#94a3b8] night:border-white/10 night:bg-white/[.04] night:hover:border-white/30",
                  )}
                >
                  <div className="mb-1 text-[11px] text-[#1a1a1a] night:text-white/50">
                    {s.label}
                  </div>
                  <div
                    className="text-[22px] font-bold max-sm:text-[17px]"
                    style={{ color: s.color }}
                  >
                    {list ? s.value : "…"}
                  </div>
                </button>
              );
            })}
          </section>

          <div
            role="group"
            aria-label="Status"
            className="mb-4 flex flex-wrap gap-2"
          >
            {[
              { value: null, label: text.allPill, count: cards.length },
              ...TRELLO_STATUSES.map((l) => ({
                value: l,
                label: text.lists[l],
                count: cards.filter((c) => c.status === l).length,
              })),
            ].map((p) => {
              const active = pill === p.value;
              return (
                <button
                  key={p.value ?? "all"}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setPill(p.value);
                    if (p.value) set("status", "");
                  }}
                  className={cn(
                    "min-w-[84px] cursor-pointer rounded-[10px] border px-3.5 py-2 text-left text-[13px] leading-[1.4] font-medium max-sm:min-w-0 max-sm:px-2.5 max-sm:py-1",
                    active
                      ? "border-[#0f172a] bg-[#0f172a] text-white"
                      : "border-[#e2e8f0] bg-paper text-[#1a1a1a] hover:border-[#94a3b8] night:border-white/10 night:bg-white/[.04] night:text-white/50",
                  )}
                >
                  <div className="text-[11px]">{p.label}</div>
                  <div className="mt-0.5 text-[18px] font-bold max-sm:text-[15px]">
                    {p.count}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="mb-4 flex flex-wrap items-center gap-2.5 rounded-[12px] border border-[#e2e8f0] bg-paper px-4 py-3 night:border-white/10 night:bg-white/[.04]">
            <LegacySearch
              label="Search"
              value={filters.search}
              placeholder={text.search}
              onChange={(v) => set("search", v)}
              widthClass="w-[220px]"
            />
            <SelectMenu
              aria-label="Urgent"
              className={SELECT}
              value={filters.urgent}
              options={[
                { value: "", label: text.urgentAll },
                { value: "yes", label: text.urgentOnly },
                { value: "no", label: text.notUrgent },
              ]}
              onChange={(next) => set("urgent", next as Filters["urgent"])}
            />
            <SelectMenu
              aria-label="Status filter"
              className={SELECT}
              value={filters.status}
              options={[
                { value: "", label: text.allStatus },
                ...TRELLO_STATUSES.map((l) => ({ value: l, label: text.lists[l] })),
              ]}
              onChange={(next) => {
                set("status", next as Filters["status"]);
                setPill(null);
              }}
            />
            <SelectMenu
              aria-label="Workstream"
              className={SELECT}
              value={filters.workstream}
              options={[
                { value: "", label: text.allWorkstreams },
                ...TRELLO_WORKSTREAMS.map((w) => ({ value: w, label: w })),
              ]}
              onChange={(next) => set("workstream", next)}
            />
            <SelectMenu
              aria-label="Assignee"
              className={SELECT}
              value={filters.assignee}
              options={[
                { value: "", label: text.allAssignees },
                ...assigneeNames.map((n) => ({ value: n, label: n })),
              ]}
              onChange={(next) => set("assignee", next)}
            />
            <SelectMenu
              aria-label="Reporter"
              className={SELECT}
              value={filters.reporter}
              options={[
                { value: "", label: text.allReporters },
                ...reporters.map((n) => ({ value: n, label: n })),
              ]}
              onChange={(next) => set("reporter", next)}
            />
            <SelectMenu
              aria-label="Sort"
              className={SELECT}
              value={filters.sort}
              options={[
                { value: "urgent", label: text.sortUrgent },
                { value: "oldest", label: text.sortOldest },
              ]}
              onChange={(next) => set("sort", next as TrelloSortKey)}
            />
          </div>

          {state.kind === "loading" && !list ? (
            <div className={LOADING_CLASS}>{text.loading}</div>
          ) : state.kind === "error" ? (
            <div role="alert" className={ERROR_CLASS}>
              {text.connError}
              <br />
              <b>{text.connErrorNote}</b>
              <br />
              <small>{state.message}</small>
              <div>
                <button
                  type="button"
                  onClick={() => setReloadKey((k) => k + 1)}
                  className={cn(REFRESH_BUTTON_CLASS, "mt-3")}
                >
                  {text.refresh}
                </button>
              </div>
            </div>
          ) : filtered.length === 0 ? (
            stat && !otherFilters ? (
              <div
                className={cn(
                  LOADING_CLASS,
                  "text-[#16a34a] night:text-emerald-300",
                )}
              >
                {text.cleared}
              </div>
            ) : (
              <div className={LOADING_CLASS}>
                {pill && !cards.some((c) => c.status === pill)
                  ? text.empty
                  : text.noResult}
              </div>
            )
          ) : (
            <>
              <div className={COUNT_CLASS}>
                {text.showing(filtered.length, cards.length)}
                {state.kind === "loading" ? (
                  <span
                    role="status"
                    className="ml-2 text-[#94a3b8] night:text-white/45"
                  >
                    {text.loading}
                  </span>
                ) : null}
              </div>
              <div className={cn(state.kind === "loading" && "opacity-60")}>
                {filtered.map((bug) => (
                  <TrelloBugCard
                    key={bug.id}
                    bug={bug}
                    text={text}
                    lang={lang}
                    open={open.has(bug.id)}
                    now={now}
                    onToggle={() =>
                      setOpen((s) => {
                        const next = new Set(s);
                        if (next.has(bug.id)) next.delete(bug.id);
                        else next.add(bug.id);
                        return next;
                      })
                    }
                    onUnauthorized={redirectToLogin}
                    onOpenImage={setImage}
                  />
                ))}
              </div>
            </>
          )}
        </>
      )}
      <HowToUse
        title={
          lang === "zh" ? "使用说明 — Bug Reports" : "How to use — Bug Reports"
        }
        items={
          lang === "zh"
            ? [
                "这里的 bug 来自 Trello「Daily Task」看板上标题以【Bug】开头的卡。状态（待办 / 进行中 / 完成）和负责人在 Trello 上改，改完点刷新数据就能看到。",
                "点数字卡片筛选，再点一次取消；点状态按钮筛选，点「全部」取消。也可以用搜索框和下拉框。",
                "没完成的 bug 到第 3 天（提交当天算第 1 天）卡左边出红边、「Open N days」变红。",
                "报新 bug：点 ＋ 新建 Bug，写 Description（必填，第一行就是标题），可以写本来正确的样子、贴链接（一行一个）、加图片（可以直接粘贴截图），选 Workstream、需要的话勾 Urgent，点 Save。",
                "点一条 bug 展开，看内容、图片和评论；在 Trello 查看 ↗ 打开原卡。",
                "以前在 ClickUp 报的 bug 在 History (ClickUp)，只能看。",
              ]
            : [
                "These bugs come from the Trello Daily Task board: cards whose title starts with 【Bug】. Change the status (To do / In progress / Done) and the assignee in Trello, then click Refresh here to see it.",
                "Click a number card to filter; click it again to clear. Click a status button to filter; All clears it. The search box and drop-downs also narrow the list.",
                "A bug that is not done turns red on its third day (the day it was reported is day 1): a red edge on the left and a red Open N days.",
                "To report a bug: click ＋ New Bug, write the Description (required; the first line becomes the title), add what it should look like, links (one per line) and images (you can paste a screenshot), pick a Workstream, tick Urgent if needed, then click Save.",
                "Click a bug to see the details, images and comments. View in Trello ↗ opens the card in Trello.",
                "Bugs reported in ClickUp before the move are under History (ClickUp), read only.",
              ]
        }
        warning={
          lang === "zh"
            ? "「连接失败」是没取到数据，不是没有 bug：点刷新数据。如果只有图片没传上，bug 已经建好，不要重复新建。"
            : "Connection failed means nothing was loaded, not that there are no bugs: click Refresh. If only an image fails to upload, the bug is already saved: do not report it again."
        }
      />

      {newBugOpen ? (
        <TrelloNewBugDialog
          reporter={who}
          onClose={() => setNewBugOpen(false)}
          onCreated={() => setReloadKey((k) => k + 1)}
          onUnauthorized={redirectToLogin}
        />
      ) : null}

      {image ? (
        <ImageLightbox url={image} onClose={() => setImage(null)} />
      ) : null}
    </main>
  );
}
