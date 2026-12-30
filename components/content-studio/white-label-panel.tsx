"use client";

import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { FileDropZone } from "@/components/ui/file-drop";
import { HowToUse } from "@/components/ui/how-to-use";
import { PhoneMore, usePhoneInfo } from "@/components/ui/phone";
import { describeError, isStatus } from "@/lib/api-errors";
import { cn } from "@/lib/utils";
import {
  attachRezdyAgent,
  createWhiteLabelPartner,
  deleteWhiteLabelLogo,
  detachRezdyAgent,
  fetchRezdyAgents,
  fetchWhiteLabelPartners,
  logoProblem,
  logoSrc,
  NPE_PLACEHOLDER,
  setWhiteLabelLive,
  updateWhiteLabelPartner,
  uploadWhiteLabelLogo,
  whiteLabelTextProblem,
} from "@/lib/white-label-api";
import type {
  RezdyAgent,
  WhiteLabelOperatorInput,
  WhiteLabelPartner,
} from "@/types/white-label";

import {
  CardFooter,
  LA_TIME,
  SAVED_TIME,
  type SaveState,
} from "./studio-cards";

/*
 * Content Studio › White Label（Annie 2026-12-20「White Label 全部同意推荐，动手」，同日 Q6 选 A「Use NPE」逐格勾、
 * 「你写完就推上线吧，我明天去公司看」；preview v3 https://claude.ai/artifact/EJmpehWK7Z8ezSb5vXtJgH ）。
 * 内容和 NPE 一套；每家合作方只换运营方信息，每一格都有「Use NPE」：勾着 = 客人看到 NPE 当前的值（灰字只读），
 * 取消勾 = 填自己的值（必填）。Logo 同理（勾着 = NPE logo；取消勾 = 必须上传）。按订单的 Rezdy agent 对上。
 * 「Partner label」只在本页用（切换按钮上的字），必填。
 * 上线开关（Annie 2026-12-22「White Label 开关动手」，样稿 https://claude.ai/artifact/R31j4F4j3Z9iWBbVXudJUs v1797964566-ae37）：
 * 每家合作方卡片标题行右边一个 Live（NPE 不出），默认关；关着真实发送和客人页一律 NPE，只有 Test send 按它出；
 * 开着 + 勾了 agent 才换成它。只有 Super Admin 能拨（不是 Super Admin 灰掉 + 一句话）。
 * 先选后存：文字、勾、logo、Live 都暂存，蓝色 Save 才存；「+ New partner」灰绿只加在页面上。
 * Save 顺序：Live 关 → 详情 PUT / POST → agent → logo → Live 开（关最先，先让客人回 NPE；开最后，前面都存好了才开）。
 * 接口 = 后端正式形状（lib/white-label-api.ts）。存之前前端先按后端规矩查（必填、太长、< > " 换行、邮箱格式），红字同后端原话。
 * 后端万一还没上线（读列表 404，例如 release 没跑）：照样画出来（NPE 用示例值），Save 不能点，灰字一句说明。
 * 整块只 Super Admin 看得到（见 content-studio-view，放开给员工由 Annie 定）。
 * 数据从哪来：admin 在这里填 → 后端 operator_profiles / operator_profile_agents；Rezdy agent 列表来自 Order List 已有订单。
 * 到哪去：给客人的短信开头、邮件 From 显示名 / Reply-To / 头部 logo / 页脚客服电话邮箱、客人页（后端按订单 agent 换，
 * null 的格退回 NPE 当前的值）；Content Studio 底部 Action Log。
 */

export const WHITE_LABEL_UNSAVED =
  "You have unsaved changes for this partner. Leave without saving?";

export const WHITE_LABEL_OFFLINE =
  "Saving works once the server side is ready.";

interface PreviewValue {
  value: string;
  own: boolean;
}

/** 右边预览：每样东西的值，own = 这家自己的（黄底），否则是 NPE 的（不标）。 */
export interface WhiteLabelPreviewData {
  operatorName: PreviewValue;
  csPhone: PreviewValue;
  csEmail: PreviewValue;
  website: PreviewValue;
  smsBrand: PreviewValue;
  senderName: PreviewValue;
  replyTo: PreviewValue;
  logo: { src: string | null; text: string; own: boolean };
}

export const WHITE_LABEL_HOW_TO = [
  "Pick a partner at the top. NPE is the default for every order no live partner claims, and the source of every Use NPE value.",
  "Each detail has a Use NPE tick. Ticked: these guests see NPE's value (shown greyed). Untick to type this partner's own value; an unticked box must be filled before Save. A new partner starts with every tick on.",
  "Logo: ticked = NPE logo. Untick and upload the partner's logo (PNG or JPG, up to 1 MB); you can also drag the file onto the Logo row. Colours stay the same.",
  "Tick the Rezdy agent(s) this partner sells through. An agent can belong to one partner only; one already used by another partner is greyed out.",
  "Each partner has a Live switch, off by default. While it is off, real messages and guest pages stay NPE; only Settings › Test send shows this partner, so you can check it there first. A change takes effect within 30 seconds. Only a Super Admin can turn it on or off.",
  "Click Save. A green ✓ Saved means it is stored. Once the partner is Live (within 30 seconds), from the next send guests of those agents see this partner's details in SMS, emails and guest pages.",
  "To stop a partner, turn its Live switch off and click Save. Its guests get NPE's details again.",
  "Texts to drivers, guides, restaurants and our own team always stay NPE.",
  "The Preview on the right shows which values guests get: yellow = this partner's own, plain = NPE's.",
];

/** 7 项可以「Use NPE」的文字（12-21 加了 Website）+ NPE 自己的门票 Reply-To。 */
type TextKey = Exclude<keyof WhiteLabelOperatorInput, "label">;
type SwapKey = Exclude<TextKey, "reply_to_tickets">;
type NpeKey = SwapKey | "logo";

const NPE_KEYS: NpeKey[] = [
  "operator_name",
  "cs_phone",
  "cs_email",
  "website",
  "sms_brand",
  "email_sender_name",
  "reply_to",
  "logo",
];

interface Draft {
  /** "npe" / 后端 id / "new"（还没存的新合作方）。 */
  key: string;
  isDefault: boolean;
  label: string;
  text: Record<TextKey, string>;
  /** 每格「Use NPE」勾着没有（NPE 自己一律 false）。 */
  useNpe: Record<NpeKey, boolean>;
  agents: string[];
  logoFile: File | null;
  /** 上线开关（NPE 一律 true、不出开关；新合作方 false）。 */
  live: boolean;
}

const NEW_KEY = "new";
/** 后端原话末尾的句号去掉，好接「. Click Save again.」。 */
const sentence = (m: string) => m.replace(/[.\s]+$/, "");
const keyOf = (p: WhiteLabelPartner) => (p.is_default ? "npe" : String(p.id));
const hasOwnLogo = (p: WhiteLabelPartner | null) =>
  !!p && !p.is_default && !!logoSrc(p);

function agentsOf(id: number | null, agents: RezdyAgent[]): string[] {
  return id == null
    ? []
    : agents.filter((a) => a.operator_id === id).map((a) => a.reseller_id);
}

function draftOf(p: WhiteLabelPartner | null, agents: RezdyAgent[]): Draft {
  const partner = !p?.is_default;
  const useNpe = Object.fromEntries(
    NPE_KEYS.map((k) => [
      k,
      !partner
        ? false
        : !p
          ? true
          : k === "logo"
            ? !hasOwnLogo(p)
            : p[k] === null || p[k] === undefined,
    ]),
  ) as Record<NpeKey, boolean>;
  return {
    key: p ? keyOf(p) : NEW_KEY,
    isDefault: !partner,
    label: p && partner ? (p.label ?? p.operator_name ?? "") : "",
    text: {
      operator_name: p?.operator_name ?? "",
      cs_phone: p?.cs_phone ?? "",
      cs_email: p?.cs_email ?? "",
      website: p?.website ?? "",
      sms_brand: p?.sms_brand ?? "",
      email_sender_name: p?.email_sender_name ?? "",
      reply_to: p?.reply_to ?? "",
      reply_to_tickets: p?.reply_to_tickets ?? "",
    },
    useNpe,
    agents: p && partner ? agentsOf(p.id, agents) : [],
    logoFile: null,
    live: !partner || p?.live === true,
  };
}

const isLocked = (d: Draft, k: TextKey) =>
  !d.isDefault && k !== "reply_to_tickets" && d.useNpe[k];

/** 比较时勾着「Use NPE」的格不管里面的字（勾上再取消，字还在）。 */
function normal(d: Draft) {
  const text = Object.fromEntries(
    (Object.keys(d.text) as TextKey[]).map((k) => [
      k,
      isLocked(d, k) ? null : d.text[k],
    ]),
  );
  return JSON.stringify({
    label: d.label,
    text,
    useNpe: d.useNpe,
    agents: [...d.agents].sort(),
    live: d.live,
  });
}
const sameDraft = (a: Draft, b: Draft) =>
  normal(a) === normal(b) && !a.logoFile && !b.logoFile;

interface FieldDef {
  key: TextKey;
  label: string;
  hint: string;
  placeholder: string;
}

function fieldsFor(isDefault: boolean): FieldDef[] {
  const list: FieldDef[] = [
    {
      key: "operator_name",
      label: "Operator name",
      hint: "Email footer, guest page titles and {operator_name}",
      placeholder: "e.g. Gray Line Las Vegas",
    },
    {
      key: "cs_phone",
      label: "Customer service phone",
      hint: "Guests call this number",
      placeholder: "e.g. 702-555-0142",
    },
    {
      key: "cs_email",
      label: "Customer service email",
      hint: "Shown in emails and guest pages",
      placeholder: "e.g. help@partner.com",
    },
    {
      // Annie 2026-12-21「网址显示和链接都换成partner的」：邮件页脚的网址和它的链接都用这一格。
      key: "website",
      label: "Website",
      hint: "Email footer link and {operator_website}",
      placeholder: "e.g. www.partner.com",
    },
    {
      key: "sms_brand",
      label: "SMS opening brand",
      hint: "First word of every guest SMS",
      placeholder: "e.g. Gray Line",
    },
    {
      key: "email_sender_name",
      label: "Email sender name",
      hint: "The From name; address stays the same",
      placeholder: "e.g. Gray Line Las Vegas",
    },
    {
      key: "reply_to",
      label: isDefault ? "Email Reply-To — tours" : "Email Reply-To",
      hint: isDefault
        ? "Guest replies to tour emails"
        : "Guest replies go here (tours and tickets)",
      placeholder: "e.g. help@partner.com",
    },
  ];
  if (isDefault)
    list.push({
      key: "reply_to_tickets",
      label: "Email Reply-To — tickets",
      hint: "Guest replies to ticket emails",
      placeholder: "",
    });
  return list;
}

/**
 * 存之前没填的（标签名，红字用）。NPE：每格都要填；合作方：Partner label + 取消了「Use NPE」的格；
 * Logo 取消勾时要有自己的 logo（已存的或刚选的）。
 */
function missingFields(
  draft: Draft,
  fields: FieldDef[],
  savedOwnLogo: boolean,
): string[] {
  const miss: string[] = [];
  if (!draft.isDefault && !draft.label.trim()) miss.push("Partner label");
  for (const f of fields) {
    if (!isLocked(draft, f.key) && !draft.text[f.key].trim())
      miss.push(f.label);
  }
  if (
    !draft.isDefault &&
    !draft.useNpe.logo &&
    !draft.logoFile &&
    !savedOwnLogo
  )
    miss.push("Logo (upload one, or tick Use NPE)");
  return miss;
}

/**
 * 存之前按后端规矩查要存的字（太长 / < > " 换行 / 邮箱格式），原话同后端（lib/white-label-api.ts whiteLabelTextProblem）。
 * 只查会发出去的：合作方的 Partner label 和取消了 Use NPE 的格；NPE 每格。空的由 missingFields 管。
 */
function formatProblems(draft: Draft, fields: FieldDef[]): string[] {
  const out: string[] = [];
  const add = (k: keyof WhiteLabelOperatorInput, v: string) => {
    const p = v ? whiteLabelTextProblem(k, v) : null;
    if (p) out.push(p);
  };
  if (!draft.isDefault) add("label", draft.label.trim());
  for (const f of fields) {
    if (!isLocked(draft, f.key)) add(f.key, draft.text[f.key].trim());
  }
  return out;
}

function editedLine(p: WhiteLabelPartner | null, offline: boolean) {
  if (!p) return <span>Not saved yet</span>;
  if (offline || !p.updated_by) return <span>Original</span>;
  const iso =
    p.updated_at && !/[zZ]|[+-]\d\d:?\d\d$/.test(p.updated_at)
      ? `${p.updated_at}Z`
      : p.updated_at;
  const t = iso ? new Date(iso).getTime() : NaN;
  return (
    <span>
      Last edited by <strong>{p.updated_by}</strong>
      {Number.isNaN(t) ? "" : ` · ${LA_TIME.format(t)}`}
    </span>
  );
}

const SECTION =
  "text-[10px] font-bold tracking-[0.07em] text-[#6b5e57] uppercase night:text-white/50";
/** 电脑：三列（标签 | 内容 | Use NPE）；手机：一行一块（见 FieldRow）。 */
const GRID =
  "grid grid-cols-[190px_minmax(0,1fr)_86px] items-center gap-x-2.5 gap-y-[7px] px-3.5 max-sm:flex max-sm:flex-col max-sm:items-stretch max-sm:gap-2";
/** 输入框：底色 / 框色三选一（cn 只是拼字符串，不能两个 bg 同时给）。 */
const INP_BASE =
  "box-border h-8 w-full rounded-[7px] border px-2.5 text-[12px] focus:border-[#1a1a1a] focus:outline-none";
const INP =
  "border-[#e5e7eb] bg-paper text-[#1a1a1a] night:border-white/15 night:bg-white/[.04] night:text-white/90";
const INP_GLOBAL =
  "border-[#fca5a5] bg-[#fff8f8] text-[#1a1a1a] night:border-red-500/40 night:bg-red-500/[.06] night:text-white/90";
const INP_LOCKED =
  "cursor-not-allowed border-[#dcdad3] bg-[#e9e8e3] text-[#6b7280] night:border-white/10 night:bg-white/[.06] night:text-white/45";
const PILL =
  "flex-none cursor-pointer rounded-[20px] border px-[11px] py-1 text-[11px] font-medium transition-all";
const BTN_GREEN =
  "cursor-pointer rounded-[7px] border border-[#6b8e74] bg-[#6b8e74] px-3 py-1 text-[11px] font-semibold whitespace-nowrap text-white hover:bg-[#5d7d66]";
const LABEL = "text-[11.5px] text-[#1a1a1a] night:text-white/85";
const HINT =
  "block text-[10px] text-[#5b6472] max-sm:hidden night:text-white/45";

type Load =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; partners: WhiteLabelPartner[]; offline: boolean };

export function WhiteLabelPanel({
  onDirtyChange,
  onPreview,
  onUnauthorized,
  superAdmin,
}: {
  onDirtyChange: (dirty: boolean) => void;
  onPreview: (data: WhiteLabelPreviewData | null) => void;
  onUnauthorized: () => void;
  /** 只有 Super Admin 能拨 Live（后端 PUT …/live require_superadmin）；整块现在本来就只给 Super Admin。 */
  superAdmin: boolean;
}) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [agents, setAgents] = useState<RezdyAgent[]>([]);
  const [agentsError, setAgentsError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [logoError, setLogoError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const info = usePhoneInfo("About White Label");
  const onUnauthorizedRef = useRef(onUnauthorized);
  onUnauthorizedRef.current = onUnauthorized;

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      let partners: WhiteLabelPartner[];
      let offline = false;
      try {
        partners = await fetchWhiteLabelPartners(controller.signal);
      } catch (e) {
        if (controller.signal.aborted) return;
        if (isStatus(e, 401)) return onUnauthorizedRef.current();
        if (!isStatus(e, 404)) {
          setLoad({ kind: "error", message: describeError(e) });
          return;
        }
        // 404 = 后端还没上线：照样画出来，NPE 用示例值，Save 不能点。
        partners = [NPE_PLACEHOLDER];
        offline = true;
      }
      let list: RezdyAgent[] = [];
      if (!offline) {
        try {
          list = await fetchRezdyAgents(controller.signal);
          setAgentsError("");
        } catch (e) {
          if (controller.signal.aborted) return;
          if (isStatus(e, 401)) return onUnauthorizedRef.current();
          setAgentsError(describeError(e));
        }
      }
      if (controller.signal.aborted) return;
      setAgents(list);
      setLoad({ kind: "ready", partners, offline });
      // 第一次打开：选第一家合作方（没有就 NPE），同 preview。
      setDraft(
        (d) =>
          d ??
          draftOf(
            partners.find((p) => !p.is_default) ?? partners[0] ?? null,
            list,
          ),
      );
    })();
    return () => controller.abort();
  }, [reloadKey]);

  const partners = useMemo(
    () => (load.kind === "ready" ? load.partners : []),
    [load],
  );
  const offline = load.kind === "ready" && load.offline;
  const npe = partners.find((p) => p.is_default) ?? NPE_PLACEHOLDER;
  const saved =
    draft && draft.key !== NEW_KEY
      ? (partners.find((p) => keyOf(p) === draft.key) ?? null)
      : null;
  const base = useMemo(
    () =>
      draft ? draftOf(draft.key === NEW_KEY ? null : saved, agents) : null,
    [draft, saved, agents],
  );
  const dirty =
    !!draft && !!base && (draft.key === NEW_KEY || !sameDraft(draft, base));
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  // 暂存的 logo 文件：页面上先显示出来，换掉 / 存完就收回地址。
  const pendingLogo = useMemo(
    () => (draft?.logoFile ? URL.createObjectURL(draft.logoFile) : null),
    [draft?.logoFile],
  );
  useEffect(
    () => () => {
      if (pendingLogo) URL.revokeObjectURL(pendingLogo);
    },
    [pendingLogo],
  );
  const npeLogo = logoSrc(npe);
  const logoNpe = !!draft && !draft.isDefault && draft.useNpe.logo;
  const shownLogo = !draft
    ? null
    : draft.isDefault
      ? (pendingLogo ?? npeLogo)
      : logoNpe
        ? npeLogo
        : (pendingLogo ?? (hasOwnLogo(saved) && saved ? logoSrc(saved) : null));

  const previewData = useMemo<WhiteLabelPreviewData | null>(() => {
    if (!draft) return null;
    const v = (k: SwapKey): PreviewValue =>
      isLocked(draft, k)
        ? { value: npe[k] ?? "", own: false }
        : { value: draft.text[k], own: !draft.isDefault };
    const logoOwn = !draft.isDefault && !draft.useNpe.logo;
    return {
      operatorName: v("operator_name"),
      csPhone: v("cs_phone"),
      csEmail: v("cs_email"),
      website: v("website"),
      smsBrand: v("sms_brand"),
      senderName: v("email_sender_name"),
      replyTo: v("reply_to"),
      logo: {
        src: shownLogo,
        text: logoOwn ? "No logo uploaded" : "NPE logo",
        own: logoOwn,
      },
    };
  }, [draft, npe, shownLogo]);
  useEffect(() => onPreview(previewData), [previewData, onPreview]);

  const resetNotes = useCallback(() => {
    setSaveState("idle");
    setErrors([]);
    setLogoError("");
  }, []);

  if (load.kind === "loading") {
    return (
      <div className="py-5 text-[13px] text-[#888] night:text-white/55">
        Loading…
      </div>
    );
  }
  if (load.kind === "error") {
    return (
      <p
        role="alert"
        data-wl-load-error
        className="py-5 text-[12px] font-semibold text-[#dc2626] night:text-red-300"
      >
        Could not load White Label: {load.message}{" "}
        <button
          type="button"
          onClick={() => {
            setLoad({ kind: "loading" });
            setReloadKey((k) => k + 1);
          }}
          className="cursor-pointer underline"
        >
          Retry
        </button>
      </p>
    );
  }
  if (!draft) return null;

  const isNpe = draft.isDefault;
  const isNew = draft.key === NEW_KEY;
  const fields = fieldsFor(isNpe);
  const ownerOf = new Map<string, string>();
  for (const a of agents) {
    if (a.operator_id == null) continue;
    if (saved && a.operator_id === saved.id) continue;
    const owner = partners.find((p) => p.id === a.operator_id);
    ownerOf.set(
      a.reseller_id,
      owner?.label ||
        a.operator_name ||
        owner?.operator_name ||
        "another partner",
    );
  }
  const n = draft.agents.length;
  const agentsText = `${n} Rezdy agent${n === 1 ? "" : "s"}`;
  // 标题下面那行（样稿 4 种）：看开关 + 勾了几个 agent（页面上的，没存的也算）。
  const status: { tone: "green" | "amber" | "grey"; text: string } = isNpe
    ? { tone: "green", text: "In use for every order no live partner claims" }
    : !draft.live
      ? {
          tone: "grey",
          text: "Off — guests still see NPE. Test send uses this partner.",
        }
      : n
        ? {
            tone: "green",
            text: `Live — guests of ${agentsText} see this partner.`,
          }
        : {
            tone: "amber",
            text: "Live, but no Rezdy agent ticked — guests still see NPE.",
          };
  // 开关改了还没存：Save 旁边一行琥珀字说清存了会怎样（不另弹确认，按 Save 就是确认）。
  const who = draft.label.trim() || "this partner";
  const liveNote =
    isNpe || !base || draft.live === base.live
      ? ""
      : draft.live
        ? n
          ? `Saving turns ${who} on: within 30 seconds, guests of ${agentsText} see this partner.`
          : `Saving turns ${who} on. No Rezdy agent is ticked yet, so guests still see NPE.`
        : `Saving turns ${who} off: within 30 seconds, its guests see NPE again.`;

  function update(next: Partial<Draft>) {
    setDraft((d) => (d ? { ...d, ...next } : d));
    resetNotes();
  }
  function setText(k: TextKey, v: string) {
    setDraft((d) => (d ? { ...d, text: { ...d.text, [k]: v } } : d));
    resetNotes();
  }
  function flip(k: NpeKey) {
    setDraft((d) =>
      d ? { ...d, useNpe: { ...d.useNpe, [k]: !d.useNpe[k] } } : d,
    );
    resetNotes();
  }

  function pick(key: string) {
    if (!draft || key === draft.key) return;
    if (dirty && !window.confirm(WHITE_LABEL_UNSAVED)) return;
    const p = partners.find((x) => keyOf(x) === key) ?? null;
    setDraft(draftOf(p, agents));
    resetNotes();
    setSavedAt(null);
  }

  function addPartner() {
    if (dirty && !window.confirm(WHITE_LABEL_UNSAVED)) return;
    setDraft(draftOf(null, agents));
    resetNotes();
    setSavedAt(null);
  }

  function cancel() {
    if (isNew) {
      const first = partners.find((p) => !p.is_default) ?? partners[0] ?? null;
      setDraft(draftOf(first, agents));
    } else {
      setDraft(draftOf(saved, agents));
    }
    resetNotes();
  }

  function onLogo(file: File | undefined) {
    if (fileRef.current) fileRef.current.value = "";
    if (!file) return;
    const problem = logoProblem(file);
    if (problem) {
      setLogoError(problem);
      return;
    }
    setLogoError("");
    update({ logoFile: file });
  }

  async function save() {
    if (!draft || offline) return;
    const missing = missingFields(draft, fields, hasOwnLogo(saved));
    if (missing.length) {
      setSaveState("error");
      setErrors([`Nothing was saved: fill in ${missing.join(", ")}.`]);
      return;
    }
    const bad = formatProblems(draft, fields);
    if (bad.length) {
      setSaveState("error");
      setErrors(
        bad.length === 1
          ? [`Nothing was saved: ${sentence(bad[0])}.`]
          : ["Nothing was saved. Fix these, then click Save again:", ...bad],
      );
      return;
    }
    setSaveState("saving");
    setErrors([]);
    // Live：关放第一步（先让客人回到 NPE，后面哪步失败都不会还挂着合作方）；开放最后一步（见下面）。
    const wasLive = !isNpe && !!saved?.live;
    const wantLive = !isNpe && draft.live;
    let turnedOff = false;
    if (saved && wasLive && !wantLive) {
      try {
        await setWhiteLabelLive(saved.id, false);
        turnedOff = true;
      } catch (e) {
        if (isStatus(e, 401)) return onUnauthorized();
        setSaveState("error");
        setErrors([
          `Nothing was saved: the Live switch was not turned off: ${sentence(describeError(e))}. Click Save again.`,
        ]);
        return;
      }
    }
    const val = (k: SwapKey) =>
      isLocked(draft, k) ? null : draft.text[k].trim();
    const body: WhiteLabelOperatorInput = {
      label: isNpe ? (saved?.label ?? null) : draft.label.trim(),
      operator_name: val("operator_name"),
      cs_phone: val("cs_phone"),
      cs_email: val("cs_email"),
      website: val("website"),
      sms_brand: val("sms_brand"),
      email_sender_name: val("email_sender_name"),
      reply_to: val("reply_to"),
      reply_to_tickets: isNpe ? draft.text.reply_to_tickets.trim() : null,
    };
    let item: WhiteLabelPartner;
    try {
      item =
        isNew || !saved
          ? await createWhiteLabelPartner(body)
          : await updateWhiteLabelPartner(saved.id, body);
    } catch (e) {
      if (isStatus(e, 401)) return onUnauthorized();
      setSaveState("error");
      if (turnedOff && saved) {
        // 开关已经关上了（存上了），别的没存：页面上的「已存」跟着改，开关不再算没存的改动。
        setLoad({
          kind: "ready",
          offline: false,
          partners: partners.map((p) =>
            p.id === saved.id ? { ...p, live: false } : p,
          ),
        });
        setErrors([
          `The Live switch was turned off, but nothing else was saved: ${sentence(describeError(e))}. Click Save again.`,
        ]);
      } else {
        setErrors([
          `Nothing was saved: ${sentence(describeError(e))}. Click Save again.`,
        ]);
      }
      return;
    }
    // 文字存好了；再依次把打勾和 logo 存上，哪一条没存上逐条红字，那一条留在页面上（还算没存）。
    const problems: string[] = [];
    const stillAdd: string[] = [];
    const stillKeep: string[] = [];
    const before = isNpe ? [] : agentsOf(saved?.id ?? null, agents);
    const nameOf = (rid: string) =>
      agents.find((a) => a.reseller_id === rid)?.agent_name ?? rid;
    if (!isNpe) {
      for (const rid of before.filter((r) => !draft.agents.includes(r))) {
        try {
          await detachRezdyAgent(item.id, rid);
        } catch (e) {
          if (isStatus(e, 401)) return onUnauthorized();
          stillKeep.push(rid);
          problems.push(
            `Rezdy agent ${nameOf(rid)} · ${rid} was not unticked: ${describeError(e)}`,
          );
        }
      }
      for (const rid of draft.agents.filter((r) => !before.includes(r))) {
        try {
          await attachRezdyAgent(item.id, rid);
        } catch (e) {
          if (isStatus(e, 401)) return onUnauthorized();
          stillAdd.push(rid);
          problems.push(
            `Rezdy agent ${nameOf(rid)} · ${rid} was not ticked: ${describeError(e)}`,
          );
        }
      }
    }
    let logoLeft: File | null = null;
    let logoDeleteFailed = false;
    const logoOn = isNpe || !draft.useNpe.logo;
    if (logoOn && draft.logoFile) {
      try {
        await uploadWhiteLabelLogo(item.id, draft.logoFile);
      } catch (e) {
        if (isStatus(e, 401)) return onUnauthorized();
        logoLeft = draft.logoFile;
        problems.push(`The logo was not uploaded: ${describeError(e)}`);
      }
    } else if (!logoOn && hasOwnLogo(saved)) {
      // 改回 Use NPE：删掉自己的 logo。
      try {
        await deleteWhiteLabelLogo(item.id);
      } catch (e) {
        if (isStatus(e, 401)) return onUnauthorized();
        logoDeleteFailed = true;
        problems.push(
          `The partner's own logo was not removed: ${describeError(e)}`,
        );
      }
    }
    // Live 开：最后一步，前面详情、agent、logo 都存好了才开；前面有没存上的就先不开（页面上留着开，算没存）。
    let liveLeft = false;
    if (wantLive && !wasLive) {
      if (problems.length) {
        liveLeft = true;
        problems.push(
          "The Live switch was not turned on: fix the problems above first.",
        );
      } else {
        try {
          item = await setWhiteLabelLive(item.id, true);
        } catch (e) {
          if (isStatus(e, 401)) return onUnauthorized();
          liveLeft = true;
          problems.push(
            `The Live switch was not turned on: ${describeError(e)}`,
          );
        }
      }
    }
    // 重读一次（agent 归属、logo、谁改的都以后端为准）。
    let list: WhiteLabelPartner[];
    let ag = agents;
    try {
      [list, ag] = await Promise.all([
        fetchWhiteLabelPartners(),
        fetchRezdyAgents(),
      ]);
    } catch {
      list = [...partners.filter((p) => p.id !== item.id), item];
    }
    const fresh = list.find((p) => p.id === item.id) ?? item;
    setAgents(ag);
    setLoad({ kind: "ready", partners: list, offline: false });
    const next = draftOf(fresh, ag);
    next.agents = [
      ...next.agents.filter((r) => !stillKeep.includes(r)),
      ...stillAdd.filter((r) => !next.agents.includes(r)),
    ];
    next.logoFile = logoLeft;
    if (logoLeft) next.useNpe = { ...next.useNpe, logo: false };
    if (logoDeleteFailed) next.useNpe = { ...next.useNpe, logo: true };
    if (liveLeft) next.live = true;
    setDraft(next);
    if (problems.length) {
      setSaveState("error");
      setErrors([
        "The operator details were saved, but not everything else was. Click Save again:",
        ...problems,
      ]);
    } else {
      setSaveState("saved");
      setSavedAt(SAVED_TIME.format(new Date()));
    }
  }

  const pills = [
    ...partners.map((p) => ({
      key: keyOf(p),
      label: p.is_default
        ? "NPE (Default)"
        : p.label || p.operator_name || "Partner",
    })),
    ...(isNew ? [{ key: NEW_KEY, label: "New partner" }] : []),
  ];
  // NPE 排第一，同 preview。
  pills.sort((a, b) => Number(b.key === "npe") - Number(a.key === "npe"));
  const agentRows = [
    ...agents,
    // 勾着的但列表里没有的（例如后端汇总没带上）也列出来，名字先用号码。
    ...draft.agents
      .filter((r) => !agents.some((a) => a.reseller_id === r))
      .map((r) => ({
        reseller_id: r,
        agent_name: r,
        operator_id: null,
        operator_name: null,
      })),
  ];

  const addButton = !isNew ? (
    <button
      type="button"
      data-wl-add
      onClick={addPartner}
      className={BTN_GREEN}
    >
      + New partner
    </button>
  ) : null;

  const npeTick = (k: NpeKey | null) =>
    isNpe || !k ? null : (
      <label className="inline-flex items-center gap-[5px] text-[11px] whitespace-nowrap text-[#1a1a1a] night:text-white/80">
        <input
          type="checkbox"
          data-wl-use-npe={k}
          checked={draft.useNpe[k]}
          onChange={() => flip(k)}
        />
        Use NPE
      </label>
    );

  return (
    <div data-wl className="max-sm:contents">
      <div>
        <div className="mb-0.5 flex items-center">
          <span className="text-[14px] font-bold text-[#c07830]">
            White Label
          </span>
          {info.button}
        </div>
        <div
          className={cn(
            "mb-3 text-[11px] leading-[1.5] text-white/65",
            info.hide,
          )}
        >
          Same texts as NPE for every partner. Only the operator details below
          are swapped in, for guests whose order came through that
          partner&apos;s Rezdy agent. Colours, links, the SMS number and the
          sending address stay the same.
        </div>

        <div className="mb-3.5 flex items-start gap-1.5 max-sm:items-center">
          <div
            role="group"
            aria-label="Partner"
            className="flex flex-wrap gap-1.5 max-sm:min-w-0 max-sm:flex-1 max-sm:flex-nowrap max-sm:overflow-x-auto"
          >
            {pills.map((p) => (
              <button
                key={p.key}
                type="button"
                data-wl-pill={p.key}
                aria-pressed={draft.key === p.key}
                onClick={() => pick(p.key)}
                className={cn(
                  PILL,
                  draft.key === p.key
                    ? "border-[#915a1e] bg-[#915a1e] text-white"
                    : "border-black/15 bg-paper text-[#1a1a1a] hover:border-[#1a1a1a] night:border-white/10 night:bg-white/[.04] night:text-white/75",
                )}
              >
                {p.label}
              </button>
            ))}
            <span className="contents max-sm:hidden">{addButton}</span>
          </div>
          {addButton ? (
            <span className="sm:hidden">
              <PhoneMore label="More actions">{addButton}</PhoneMore>
            </span>
          ) : null}
        </div>

        <section
          aria-label="Partner details"
          data-wl-card={draft.key}
          className={cn(
            "overflow-hidden rounded-[10px] bg-paper text-[#1a1a1a] night:bg-white/[.03] night:text-white/90",
            isNpe
              ? "border-[1.5px] border-[#dc2626]"
              : "border border-black/10 night:border-white/10",
          )}
        >
          <div className="flex items-start justify-between gap-2.5 px-3.5 pt-2.5 pb-2">
            <div>
              <h3 className="m-0 text-[12px] font-semibold">
                {isNpe
                  ? "NPE — default operator details"
                  : draft.label.trim() || "New partner"}
              </h3>
              <div
                data-wl-live
                data-wl-status={status.tone}
                className={cn(
                  "mt-0.5 text-[11px] font-semibold",
                  status.tone === "green"
                    ? "text-[#1e6b43] night:text-emerald-300"
                    : status.tone === "amber"
                      ? "text-[#92400e] night:text-amber-300"
                      : "text-[#6b5e57] night:text-white/55",
                )}
              >
                {status.text}
              </div>
            </div>
            {!isNpe ? (
              <span className="flex flex-col items-end gap-0.5">
                <span className="flex items-center gap-[7px] text-[11.5px] font-semibold whitespace-nowrap">
                  <span aria-hidden>Live</span>
                  <LiveSwitch
                    on={draft.live}
                    disabled={!superAdmin || offline}
                    onChange={(on) => update({ live: on })}
                  />
                </span>
                {!superAdmin ? (
                  <span
                    data-wl-live-only-sa
                    className="text-[10px] text-[#6b7280] night:text-white/45"
                  >
                    Only a Super Admin can turn this on or off.
                  </span>
                ) : null}
              </span>
            ) : null}
            {isNpe ? (
              <span
                data-wl-global
                className="rounded-[4px] border border-[#fecaca] bg-[#fef2f2] px-[7px] py-0.5 text-[10px] font-semibold whitespace-nowrap text-[#dc2626]"
              >
                ⚠ Global
              </span>
            ) : null}
          </div>
          {isNpe ? (
            <div
              data-wl-global-note
              className="border-t border-[#fecaca] bg-[#fef2f2] px-3.5 py-[5px] text-[11px] text-[#dc2626] night:border-red-500/30 night:bg-red-500/10 night:text-red-300"
            >
              ⚠ Default for every order whose Rezdy agent is not ticked under a
              live partner (direct bookings too). Edit carefully.
            </div>
          ) : null}

          {/* ── Partner label（只在本页用，切换按钮上的字） ── */}
          {!isNpe ? (
            <div className={cn(GRID, "pt-2.5")}>
              <FieldRow
                id="wl-label"
                label="Partner label"
                hint="Only used on this page"
                tick={null}
              >
                <input
                  id="wl-label"
                  type="text"
                  data-wl-field="label"
                  value={draft.label}
                  placeholder="e.g. Gray Line"
                  onChange={(e) => update({ label: e.target.value })}
                  className={cn(INP_BASE, INP)}
                />
              </FieldRow>
            </div>
          ) : null}

          {/* ── Operator details（每格一个 Use NPE） ── */}
          <div className="flex items-baseline justify-between gap-2.5 px-3.5 pt-2.5 pb-1">
            <span className={SECTION}>Operator details</span>
            {!isNpe ? (
              <span className="text-[10px] text-[#5b6472] max-sm:hidden night:text-white/45">
                Use NPE ticked = guests see NPE&apos;s value. Untick to type
                this partner&apos;s own.
              </span>
            ) : null}
          </div>
          <div className={GRID}>
            {fields.map((f) => {
              const locked = isLocked(draft, f.key);
              const id = `wl-${f.key}`;
              return (
                <FieldRow
                  key={f.key}
                  id={id}
                  label={f.label}
                  hint={f.hint}
                  tick={npeTick(f.key === "reply_to_tickets" ? null : f.key)}
                >
                  <input
                    id={id}
                    type="text"
                    data-wl-field={f.key}
                    value={locked ? (npe[f.key] ?? "") : draft.text[f.key]}
                    placeholder={f.placeholder}
                    disabled={locked}
                    onChange={(e) => setText(f.key, e.target.value)}
                    className={cn(
                      INP_BASE,
                      locked ? INP_LOCKED : isNpe ? INP_GLOBAL : INP,
                    )}
                  />
                </FieldRow>
              );
            })}
            <FieldRow
              label="Logo"
              hint="Email header and guest pages"
              tick={npeTick("logo")}
            >
              <FileDropZone
                onFiles={(files) => onLogo(files[0])}
                onReject={setLogoError}
                disabled={!(isNpe || !logoNpe)}
                className="-m-1 p-1"
              >
                <div className="flex flex-wrap items-center gap-2.5">
                  <div
                    data-wl-logo
                    className={cn(
                      "flex h-[50px] w-[150px] items-center justify-center overflow-hidden rounded-[6px] border border-dashed border-[#c9c5bb] text-center text-[12px] font-bold",
                      logoNpe ? "bg-[#e9e8e3]" : "bg-white",
                      shownLogo || isNpe || logoNpe
                        ? "text-[#24364f]"
                        : "text-[#9a958c]",
                    )}
                  >
                    {shownLogo ? (
                      // eslint-disable-next-line @next/next/no-img-element -- 后端 / 本地暂存的图，不走 next/image
                      <img
                        src={shownLogo}
                        alt={logoNpe || isNpe ? "NPE logo" : "Partner logo"}
                        className="max-h-[50px] max-w-[150px] object-contain"
                      />
                    ) : isNpe || logoNpe ? (
                      "NPE logo"
                    ) : (
                      "No logo uploaded"
                    )}
                  </div>
                  {isNpe || !logoNpe ? (
                    <>
                      <input
                        ref={fileRef}
                        type="file"
                        accept="image/png,image/jpeg"
                        data-wl-logo-input
                        className="hidden"
                        onChange={(e) => onLogo(e.target.files?.[0])}
                      />
                      <button
                        type="button"
                        data-wl-upload
                        onClick={() => fileRef.current?.click()}
                        className="cursor-pointer rounded-[6px] border border-[#d3d1c7] bg-paper px-3 py-[5px] text-[11px] font-medium text-[#1a1a1a] hover:border-[#a8a49b] max-sm:px-2.5 night:border-white/15 night:bg-white/[.04] night:text-white/80"
                      >
                        <span className="max-sm:hidden">Upload logo…</span>
                        <span className="sm:hidden">Upload…</span>
                      </button>
                      <span className="text-[10px] leading-[1.5] text-[#5b6472] max-sm:hidden night:text-white/50">
                        PNG or JPG, up to 1 MB.
                        <br />
                        Shown up to 180 × 60.
                        <br />
                        Or drag the file here.
                      </span>
                    </>
                  ) : null}
                </div>
              </FileDropZone>
            </FieldRow>
          </div>
          {logoError ? (
            <p
              role="alert"
              data-wl-logo-error
              className="mx-3.5 mt-1.5 text-[11px] text-[#dc2626] night:text-red-300"
            >
              {logoError}
            </p>
          ) : null}
          {draft.logoFile && (isNpe || !logoNpe) ? (
            <p
              data-wl-logo-picked
              className="mx-3.5 mt-1 text-[10px] text-[#5b6472] night:text-white/50"
            >
              New logo picked: {draft.logoFile.name}. It is uploaded when you
              click Save.
            </p>
          ) : null}

          {/* ── Rezdy agents ── */}
          <div className={cn(SECTION, "px-3.5 pt-3.5 pb-1")}>Rezdy agents</div>
          {isNpe ? (
            <div
              data-wl-npe-agents
              className="mx-3.5 text-[11px] leading-[1.5] text-[#1a1a1a] night:text-white/75"
            >
              Not needed for NPE: NPE covers every order that no partner claims.
            </div>
          ) : (
            <>
              <div className="mx-3.5 mb-1.5 text-[10px] text-[#5b6472] night:text-white/50">
                Agents from the Order List. Tick the ones whose guests should
                see this partner&apos;s details. The partner works only once at
                least one agent is ticked.
              </div>
              {agentsError ? (
                <p
                  role="alert"
                  className="mx-3.5 mb-1.5 text-[11px] text-[#dc2626] night:text-red-300"
                >
                  Could not load the Rezdy agents: {agentsError}
                </p>
              ) : null}
              <div className="mx-3.5 overflow-hidden rounded-[8px] border border-[#e5e7eb] bg-white night:border-white/10 night:bg-white/[.03]">
                {agentRows.length ? (
                  agentRows.map((a) => {
                    const owner = ownerOf.get(a.reseller_id);
                    const checked = draft.agents.includes(a.reseller_id);
                    return (
                      <label
                        key={a.reseller_id}
                        data-wl-agent={a.reseller_id}
                        className={cn(
                          "flex flex-wrap items-center gap-2 border-b border-[#f0eee8] px-2.5 py-[7px] text-[12px] last:border-b-0 night:border-white/[.06]",
                          owner
                            ? "cursor-not-allowed text-[#9a958c] night:text-white/35"
                            : "cursor-pointer text-[#1a1a1a] night:text-white/85",
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!!owner && !checked}
                          onChange={() =>
                            update({
                              agents: checked
                                ? draft.agents.filter(
                                    (r) => r !== a.reseller_id,
                                  )
                                : [...draft.agents, a.reseller_id],
                            })
                          }
                        />
                        <span className="min-w-0 flex-1">
                          {a.agent_name}{" "}
                          <span className="font-mono text-[10px] text-[#5b6472] night:text-white/45">
                            · {a.reseller_id}
                          </span>
                        </span>
                        {owner ? (
                          <span
                            data-wl-agent-owner
                            className="text-[10px] text-[#6b5e57] max-sm:basis-full max-sm:pl-[22px] night:text-white/45"
                          >
                            Already used by {owner}
                          </span>
                        ) : null}
                      </label>
                    );
                  })
                ) : (
                  <div className="px-2.5 py-[7px] text-[11px] text-[#5b6472] night:text-white/50">
                    No Rezdy agents found in the Order List yet.
                  </div>
                )}
              </div>
            </>
          )}

          <div className="px-3.5 pt-3 pb-3">
            <CardFooter
              dirty={dirty}
              state={saveState}
              savedAt={savedAt}
              onSave={() => void save()}
              onCancel={cancel}
              meta={editedLine(saved, offline)}
              saveDisabled={offline}
            />
            {liveNote ? (
              <p
                data-wl-live-note
                className="mt-1.5 text-[11px] text-[#92400e] night:text-amber-300"
              >
                {liveNote}
              </p>
            ) : null}
            {offline ? (
              <p
                data-wl-offline
                className="mt-1.5 text-[11px] text-[#6b7280] night:text-white/50"
              >
                {WHITE_LABEL_OFFLINE}
              </p>
            ) : null}
            {errors.length ? (
              <div role="alert" data-wl-error className="mt-1.5">
                {errors.map((e, i) => (
                  <p
                    key={i}
                    className="text-[11px] text-[#dc2626] night:text-red-300"
                  >
                    {e}
                  </p>
                ))}
              </div>
            ) : null}
          </div>
        </section>
      </div>
      <div className="max-sm:order-2 max-sm:mt-4">
        <HowToUse title="How to use — White Label" items={WHITE_LABEL_HOW_TO} />
      </div>
    </div>
  );
}

/** Live 开关：样子照白底上现有的 components/print-layout/layout-panels.tsx Toggle（30×16，开 #22c55e、关 #c7ccd1）。 */
function LiveSwitch({
  on,
  disabled,
  onChange,
}: {
  on: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label="Live"
      data-wl-live-switch={on ? "on" : "off"}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={cn(
        "relative inline-block h-4 w-[30px] shrink-0 cursor-pointer rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#185FA5] disabled:cursor-default disabled:opacity-60",
        on ? "bg-[#22c55e]" : "bg-[#c7ccd1]",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "absolute top-0.5 size-3 rounded-full bg-white transition-[left]",
          on ? "left-4" : "left-0.5",
        )}
      />
    </button>
  );
}

/**
 * 一行：电脑上三格并进外面的三列网格（标签带小字说明 | 内容 | Use NPE）；
 * 手机上自己是一块：标签和 Use NPE 一行，内容在下一行。
 */
function FieldRow({
  id,
  label,
  hint,
  tick,
  children,
}: {
  id?: string;
  label: string;
  hint: string;
  tick: ReactNode;
  children: ReactNode;
}) {
  const text = (
    <>
      {label}
      <span className={HINT}>{hint}</span>
    </>
  );
  return (
    <div
      data-wl-row
      className="contents max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:items-center max-sm:gap-x-2 max-sm:gap-y-1"
    >
      {id ? (
        <label htmlFor={id} className={LABEL}>
          {text}
        </label>
      ) : (
        <span className={LABEL}>{text}</span>
      )}
      <div className="min-w-0 max-sm:col-span-2 max-sm:row-start-2">
        {children}
      </div>
      <div className="max-sm:col-start-2 max-sm:row-start-1">{tick}</div>
    </div>
  );
}

/** 预览里的一个值：这家自己的 = 黄底（data-own），NPE 的 = 不标。 */
function Val({ v, bold }: { v: PreviewValue; bold?: boolean }) {
  const Tag = bold ? "b" : "span";
  return (
    <Tag
      data-own={v.own ? "" : undefined}
      className={
        v.own ? "rounded-[3px] bg-[#fffbcc] px-0.5 night:bg-amber-400/10" : ""
      }
    >
      {v.value.trim() ? v.value : "[empty]"}
    </Tag>
  );
}

/** 右边 Preview：短信第一行、邮件 From / Reply-To / 头部 logo / 页脚。黄底 = 这家自己的值，不标 = NPE 的。 */
export function WhiteLabelPreview({
  data,
}: {
  data: WhiteLabelPreviewData | null;
}) {
  if (!data) {
    return (
      <p className="py-10 text-center text-[12px] text-[#1a1a1a] night:text-white/35">
        Pick a partner to see the preview.
      </p>
    );
  }
  return (
    <aside
      data-wl-preview
      className="flex flex-col gap-3.5 text-[#1a1a1a] night:text-white/85"
    >
      <p className="m-0 text-[11px] font-semibold">SMS — first line</p>
      <div className="mx-auto box-border w-full max-w-[280px] rounded-[14px] bg-[#1a1a2e] px-3 py-[18px]">
        <div className="rounded-[10px] bg-[#f2f2f7] px-2.5 py-3">
          <div className="mb-2 text-center text-[10px] text-[#1a1a1a]">
            Same SMS number as today
          </div>
          <div
            data-wl-preview-sms
            className="rounded-[14px_14px_14px_4px] bg-[#e5e5ea] px-3 py-[9px] text-[12px] leading-[1.6] [overflow-wrap:anywhere] text-[#1a1a1a]"
          >
            <Val v={data.smsBrand} bold />
            <b>:</b> Hi Sarah, your Grand Canyon West Rim tour on Thursday,
            January 10 is confirmed. Pickup 6:45 AM at Bellagio…
          </div>
        </div>
      </div>

      <p className="m-0 mt-1.5 text-[11px] font-semibold">
        Email — sender, Reply-To, header and footer
      </p>
      <div className="overflow-hidden rounded-[10px] bg-paper text-[12px] leading-[1.6] night:bg-white/[.04]">
        <div className="grid grid-cols-[70px_minmax(0,1fr)] gap-x-2 gap-y-0.5 border-b border-black/[.08] px-3.5 py-2.5 [overflow-wrap:anywhere] night:border-white/10">
          <span className="text-[#5b6472] night:text-white/45">From</span>
          <span data-wl-preview-from>
            <Val v={data.senderName} bold />{" "}
            &lt;confirmations@nationalparkexpress.com&gt;
          </span>
          <span className="text-[#5b6472] night:text-white/45">Reply-To</span>
          <span data-wl-preview-reply className="justify-self-start">
            <Val v={data.replyTo} />
          </span>
          <span className="text-[#5b6472] night:text-white/45">Subject</span>
          <span>Your tour is confirmed — Thursday, January 10</span>
        </div>
        <div className="flex justify-center bg-white p-3.5 night:bg-white/[.02]">
          <div
            data-wl-preview-logo
            data-own={data.logo.own ? "" : undefined}
            className={cn(
              "flex h-[52px] w-[180px] items-center justify-center overflow-hidden border border-dashed border-[#c9c5bb] text-center font-bold text-[#24364f]",
              data.logo.own && "bg-[#fffbcc]",
            )}
          >
            {data.logo.src ? (
              // eslint-disable-next-line @next/next/no-img-element -- 预览图
              <img
                src={data.logo.src}
                alt="Logo"
                className="max-h-[52px] max-w-[180px] object-contain"
              />
            ) : (
              data.logo.text
            )}
          </div>
        </div>
        <div className="px-3.5 py-2.5 text-[#24364f] night:text-white/80">
          Hi Sarah Johnson, …{" "}
          <i className="text-[#5b6472] night:text-white/45">
            (same email text as NPE)
          </i>
        </div>
        <div
          data-wl-preview-footer
          className="border-t border-black/[.08] px-3.5 py-2.5 text-[11px] [overflow-wrap:anywhere] text-[#24364f] night:border-white/10 night:text-white/80"
        >
          Questions? Call <Val v={data.csPhone} /> or email{" "}
          <Val v={data.csEmail} />.
          <br />
          <span data-wl-preview-website>
            <Val v={data.website} />
          </span>
          <br />
          <Val v={data.operatorName} />
        </div>
      </div>
      <p className="m-0 text-[11px]">
        Yellow = this partner&apos;s own value. Plain = NPE&apos;s value (Use
        NPE ticked). Guest pages (tour, tickets and shuttle confirmation, Bus
        Tracker, Your Bus) show the same name, logo, phone and email. Colours
        always stay as NPE.
      </p>
    </aside>
  );
}
