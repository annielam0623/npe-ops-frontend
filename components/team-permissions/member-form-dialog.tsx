"use client";

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

import type { ActionFailure } from "@/components/ui/action-result";
import { fetchGuideCandidates } from "@/lib/guide-roster-api";
import { Modal } from "@/components/ui/modal";
import {
  LEGACY_CANCEL_BUTTON_CLASS,
  LEGACY_ERROR_CLASS,
  LEGACY_SAVE_BUTTON_CLASS,
} from "@/components/teams/legacy-styles";
import { InviteLinkField } from "@/components/users/invite-dialog";
import { ModalCloseButton } from "@/components/users/modal-close-button";
import {
  changeTeamAccountType,
  contactFieldError,
  createTeamAccount,
  createTeamInvite,
  fetchTeamMember,
  saveMemberOperator,
  saveStaySignedIn,
  saveTeamContact,
  saveTeamMember,
} from "@/lib/team-permissions-api";
import { fetchPartnerOperators } from "@/lib/partner-tracking-api";
import type { PartnerOperatorOption } from "@/types/partner-tracking";
import {
  fetchLeaveRouting,
  saveLeaveManager,
  type LeaveRouting,
} from "@/lib/leave-api";
import { usePageVisibility, type Visibility } from "@/lib/page-visibility";
import { buildInviteUrl } from "@/lib/users-api";
import { cn } from "@/lib/utils";
import type {
  AccountType,
  GuideCandidate,
  TeamCatalog,
  TeamMemberUser,
  TeamSelection,
} from "@/types";

import {
  contactErrors,
  ContactSection,
  EMPTY_CONTACT,
  type ContactDraft,
} from "./contact-section";
import {
  ACCESS_NOTES,
  buildAccessGroups,
  editLockedFor,
  isAdminOnlyCode,
  LEVEL_OPTIONS,
  levelOf,
  staffOnlyCodes,
  staffOnlyIn,
  summarize,
  withLevel,
  type AccessGroup,
  type AccessRow,
  type AccessSummary,
} from "./access";
import {
  HOME_PAGES,
  ITEM_NOTES,
  memberName,
  PARTNER_HOME,
  PARTNER_NOTE_CLASS,
  PARTNER_TAG_CLASS,
  supportsAccountType,
} from "./config";
import { TeamChip } from "./team-chip";
import { SelectMenu } from "@/components/ui/select-menu";

export type MemberFormMode =
  { kind: "edit"; member: TeamMemberUser } | { kind: "add" };

interface MemberFormDialogProps {
  mode: MemberFormMode;
  catalog: TeamCatalog;
  /** 「照某个人复制」的下拉：除自己以外、已注册的人。 */
  members: TeamMemberUser[];
  /** 各人的档位合计（下拉里写「N modules」）；还没拿到的人不写。 */
  summaries?: ReadonlyMap<number, AccessSummary>;
  /**
   * 保存 / 建号成功（建邀请成功时在显示链接之后、按 Done 关闭前就调用，列表先刷新出待注册行）。
   * inviteRenewed：改的是还没接受的邀请、勾的集合真的变了 ⇒ 后端已换新链接（G212 SA-8），页面在那一行下面提醒重新发。
   */
  /** staySignedIn：这次 Save 改了 Stay signed in（存好后的值），列表上方出绿字；没改不带。 */
  onSaved: (result?: {
    inviteRenewed: boolean;
    staySignedIn?: boolean;
  }) => void;
  onClose: () => void;
  /** 把错误转成弹窗里显示的原因；401 时由页面跳登录。 */
  toFailure: (error: unknown) => ActionFailure;
  /** 账号类型切换成功：列表刷新那一行，编辑框不关。还没接受的邀请换了类型 ⇒ inviteRenewed（后端换新链接）。 */
  onAccountTypeChanged?: (result?: { inviteRenewed: boolean }) => void;
  /**
   * 有就在框最下面左边出红色 Delete（彻底删除账号，Annie 2026-10-28「动手」）。
   * 只给 Super Admin，自己和 Super Admin 账号不给（页面决定传不传）。
   */
  onDelete?: () => void;
  /**
   * admin 自己有的勾（G212 Qd，Annie「d不能」：admin 给别人的权限不能超过自己有的，自己没有的项灰着勾不了）。
   * 会加上或拿掉自己没有的项的那个档位按钮灰掉；Super Admin 不传 = 不限。后端照样 400 挡。
   */
  ownItems?: ReadonlySet<string>;
  /** G282：能不能改 Manager（只有 Super Admin）；不能时只读显示。 */
  canSetManager?: boolean;
}

interface FormState {
  items: Set<string>;
  duties: Set<string>;
  teamIds: Set<number>;
  home: string;
}

type SignIn = "invite" | "create";

const SECTION_TITLE_CLASS = "m-0 text-[14px] font-bold text-[#1a1a1a]";
const AUX_CLASS = "text-[12px] text-[#4b5563]";
const SMALL_BUTTON_CLASS =
  "cursor-pointer rounded-[6px] border border-[#e5e7eb] bg-[#f3f4f6] px-3 py-1.5 text-[12px] font-medium whitespace-nowrap text-[#1a1a1a] disabled:cursor-not-allowed disabled:opacity-60";
const INPUT_CLASS =
  "box-border w-full rounded-[8px] border border-[#ddd] bg-paper px-3 py-2 text-[14px] text-black";
// 同列表上 Super Admin / Partner 的小标签。
const TAG_CLASS =
  "ml-1.5 inline-block rounded-[6px] px-[7px] py-px align-middle text-[11px] font-semibold whitespace-nowrap";
// 切换账号类型的确认键：琥珀色（影响大，不是普通提交，不用蓝色）。
const AMBER_BUTTON_CLASS =
  "cursor-pointer rounded-[8px] border-0 bg-[#b45309] px-5 py-2.5 text-[14px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50";

function toggled<T>(set: Set<T>, value: T, on: boolean): Set<T> {
  const next = new Set(set);
  if (on) {
    next.add(value);
  } else {
    next.delete(value);
  }
  return next;
}

/** partner 底部合计后面：以前勾了的发送项保存时会去掉几项（Q2 A）。 */
function removedSendText(
  items: ReadonlySet<string>,
  staffOnly: ReadonlySet<string>,
): string {
  const n = [...items].filter((c) => staffOnly.has(c)).length;
  return n
    ? ` · ${n} send permission${n === 1 ? "" : "s"} will be removed when you save`
    : "";
}

/** 后端没给（或给了不认识的）就不算：只保留 catalog 里有的权限项。 */
function knownItems(catalog: TeamCatalog, codes: readonly string[]) {
  const known = new Set(
    catalog.modules.flatMap((m) => m.items.map((i) => i.code)),
  );
  return new Set(codes.filter((c) => known.has(c)));
}

export function MemberFormDialog({
  mode,
  catalog,
  members,
  summaries,
  onSaved,
  onClose,
  toFailure,
  onAccountTypeChanged,
  onDelete,
  ownItems,
  canSetManager = false,
}: MemberFormDialogProps) {
  const titleId = useId();
  const groups = useMemo(
    () => buildAccessGroups(catalog.modules),
    [catalog.modules],
  );
  const itemNames = useMemo(
    () =>
      new Map(
        catalog.modules.flatMap((m) =>
          m.items.map((i) => [i.code, i.display_name] as const),
        ),
      ),
    [catalog.modules],
  );
  const wiredModules = useMemo(
    () => new Set(catalog.modules.filter((m) => m.wired).map((m) => m.code)),
    [catalog.modules],
  );
  /** 发送类（只给内部员工）：partner 的档位不含它们，保存时去掉（Annie 2026-10-27）。 */
  const staffOnly = useMemo(
    () => staffOnlyCodes(catalog.modules),
    [catalog.modules],
  );
  /**
   * admin（Qd）：整组换（默认组、Copy access from）时只换自己有的项；自己没有的项照这个人原来的留着。
   * Super Admin（ownItems 不传）原样。
   */
  const limitToOwn = (next: Set<string>, current: ReadonlySet<string>) =>
    dropAdminOnly(
      ownItems
        ? new Set([
            ...[...next].filter((c) => ownItems.has(c)),
            ...[...current].filter((c) => !ownItems.has(c)),
          ])
        : next,
      current,
    );
  /**
   * 138：整组换（默认组、Copy access from）给不是 Admin 的账号时，不带只有 Admin 能给的项（Payroll）；
   * 这个人原来就勾着的照留（同那一行「已经勾着的那一档不灰」）。不然 Save 会被后端 400。
   */
  const dropAdminOnly = (next: Set<string>, current: ReadonlySet<string>) =>
    adminOnlyOk
      ? next
      : new Set([...next].filter((c) => !isAdminOnlyCode(c) || current.has(c)));
  const isAdd = mode.kind === "add";
  const editId = mode.kind === "edit" ? mode.member.id : null;
  const defaultItems = catalog.default_items ?? null;
  // 后端列表带 account_type 才出类型选项（没上线时和以前一样，请求也不带）。
  const accountTypes =
    supportsAccountType(members) ||
    (mode.kind === "edit" && mode.member.account_type !== undefined);
  const [accountType, setAccountType] = useState<AccountType>(
    mode.kind === "edit" ? (mode.member.account_type ?? "staff") : "staff",
  );
  const partner = accountType === "partner";
  /**
   * White Label（Annie 2026-12-22，preview A1Fq2p3oHwqVPLjmZBNgU8 v2 第 3 节）：只有 Morning Pickup，不按勾 ⇒
   * 不出页面勾选、Copy access、职责、团队、Manager、首页；只出「Partner company」下拉（只 Super Admin 能选这一类）。
   */
  const whiteLabel = accountType === "white_label";
  /**
   * Guide（G484）：HR 里的导游开登录账号。选档案 + 用户名 + 临时密码，别的都不出（名字、电话照 HR）。
   * 读得到候选名单（后端上线了）才出这个选项；Super Admin 和 Admin 都能建（第 2 题 A）。
   */
  const guideAccount = accountType === "guide";
  const [guidePeople, setGuidePeople] = useState<GuideCandidate[] | null>(null);
  const [guideHrId, setGuideHrId] = useState<number | null>(null);
  /** 建好了：导游账号不在 Team 名单里（后端 TEAM_ROLES 不含 driver / guide），所以在这里说一声，不直接关掉。 */
  const [guideCreated, setGuideCreated] = useState<string | null>(null);
  const adding = mode.kind === "add";
  useEffect(() => {
    if (!adding) return;
    const controller = new AbortController();
    fetchGuideCandidates(controller.signal).then(
      (items) => {
        if (!controller.signal.aborted) setGuidePeople(items);
      },
      () => {
        // 后端没上线 / 读不到：不出 Guide 这个选项。
      },
    );
    return () => controller.abort();
  }, [adding]);
  const viewerIsSuperAdmin = usePageVisibility().isSuperAdmin;
  const [operatorId, setOperatorId] = useState<number | null>(
    mode.kind === "edit" ? (mode.member.operator_id ?? null) : null,
  );
  const savedOperatorRef = useRef<number | null>(
    mode.kind === "edit" ? (mode.member.operator_id ?? null) : null,
  );
  // Stay signed in（Annie 2026-12-22「同意，动手」，preview https://claude.ai/artifact/79GY1sdGPL5wNXLZzu3FoL；后端 c9）：
  // 只有 Super Admin、只有后端说能开（stay_signed_in_allowed）的账号出；先选后存，开关变了才 PUT。
  const [stayAllowed, setStayAllowed] = useState(
    mode.kind === "edit" && mode.member.stay_signed_in_allowed === true,
  );
  const [staySaved, setStaySaved] = useState(
    mode.kind === "edit" && mode.member.stay_signed_in === true,
  );
  const [stayOn, setStayOn] = useState(staySaved);
  const stayTouchedRef = useRef(false);
  const [operators, setOperators] = useState<PartnerOperatorOption[] | null>(
    null,
  );
  const [operatorsError, setOperatorsError] = useState<string | null>(null);
  /** 建号成功、第二步绑公司失败：红字，到 Edit 里再选。 */
  const [afterCreateError, setAfterCreateError] = useState<string | null>(null);
  const adminOnlyOk =
    !partner &&
    mode.kind === "edit" &&
    (mode.member.is_superadmin ||
      mode.member.role === undefined ||
      mode.member.role === "admin" ||
      mode.member.role === "superadmin");
  /** partner 时传给档位计算的发送项；员工为 undefined（照旧）。 */
  const partnerStaffOnly = partner ? staffOnly : undefined;
  const [typeConfirm, setTypeConfirm] = useState(false);

  const [form, setForm] = useState<FormState | null>(() =>
    isAdd
      ? {
          items: limitToOwn(knownItems(catalog, defaultItems ?? []), new Set()),
          duties: new Set(),
          teamIds: new Set(),
          home: "",
        }
      : null,
  );
  /** 后端现在存着的勾（原样，没过 catalog）：存好后跟返回的比，看邀请链接换没换（G212 SA-8）。 */
  const savedItemsRef = useRef<string[] | null>(null);
  const pendingInvite = mode.kind === "edit" && !!mode.member.pending_invite;
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [copyFrom, setCopyFrom] = useState("");
  const [copyMessage, setCopyMessage] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const [signIn, setSignIn] = useState<SignIn>("invite");
  const [account, setAccount] = useState({
    username: "",
    password: "",
    displayName: "",
    initials: "",
  });
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  // Contact（Email / Mobile）：编辑时从详情带出；saved = 打开时的值，没改就不调接口。
  const [contact, setContact] = useState<ContactDraft>(EMPTY_CONTACT);
  const [savedContact, setSavedContact] = useState<ContactDraft>(EMPTY_CONTACT);
  /** 有 HR 档案的 driver / guide：HR 里的号；没有 = undefined。 */
  const [hrPhone, setHrPhone] = useState<string | undefined>(undefined);
  const [contactError, setContactError] = useState<{
    field: "email" | "phone";
    message: string;
  } | null>(null);

  // G282 Manager：编辑时另读 leave-routing（admin 只读、Super Admin 改）；读不到（后端没上 / 403）就不出这一节。
  const [routing, setRouting] = useState<LeaveRouting | null>(null);
  const [manager, setManager] = useState<number | null>(null);
  const savedManagerRef = useRef<number | null>(null);
  useEffect(() => {
    if (editId === null) return;
    const controller = new AbortController();
    fetchLeaveRouting(controller.signal).then(
      (r) => {
        if (controller.signal.aborted) return;
        const m =
          r.people.find((p) => p.user_id === editId)?.manager_user_id ?? null;
        savedManagerRef.current = m;
        setManager(m);
        setRouting(r);
      },
      () => {},
    );
    return () => controller.abort();
  }, [editId]);

  // White Label 的「Partner company」下拉：GET /api/team/partner-operators（只 Super Admin，不含 NPE / 停用的）。
  useEffect(() => {
    if (!whiteLabel || !viewerIsSuperAdmin || operators !== null) return;
    const controller = new AbortController();
    fetchPartnerOperators(controller.signal).then(
      (items) => {
        if (!controller.signal.aborted) setOperators(items);
      },
      (err) => {
        if (controller.signal.aborted) return;
        const failure = toFailure(err);
        if (failure.status === "error") setOperatorsError(failure.message);
      },
    );
    return () => controller.abort();
  }, [whiteLabel, viewerIsSuperAdmin, operators, toFailure]);

  // 编辑：先拿这个人的完整勾选（列表里只有条数）。
  useEffect(() => {
    if (editId === null) {
      return;
    }
    const controller = new AbortController();
    fetchTeamMember(editId, controller.signal)
      .then((detail) => {
        if (!controller.signal.aborted) {
          savedItemsRef.current = [...detail.items];
          setForm({
            items: knownItems(catalog, detail.items),
            duties: new Set(detail.duties),
            teamIds: new Set(detail.team_ids),
            home: detail.home_path ?? "",
          });
          const c = { email: detail.email ?? "", phone: detail.phone ?? "" };
          setContact(c);
          setSavedContact(c);
          setHrPhone(detail.hr_phone ?? undefined);
          if (detail.operator_id !== undefined) {
            savedOperatorRef.current = detail.operator_id;
            setOperatorId(detail.operator_id);
          }
          if (detail.stay_signed_in_allowed !== undefined)
            setStayAllowed(detail.stay_signed_in_allowed);
          if (detail.stay_signed_in !== undefined) {
            setStaySaved(detail.stay_signed_in);
            // 详情回来前已经拨过开关（开关先按列表那一行画出来）：不盖掉刚拨的。
            if (!stayTouchedRef.current) setStayOn(detail.stay_signed_in);
          }
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          const failure = toFailure(err);
          if (failure.status === "error") {
            setLoadError(failure.message);
          }
        }
      });
    return () => controller.abort();
  }, [editId, catalog, toFailure]);

  const copyCandidates = members.filter(
    (m) => !m.pending_invite && m.id !== editId,
  );

  async function handleCopy() {
    const source = copyCandidates.find((m) => String(m.id) === copyFrom);
    if (!source || !form || copying) {
      return;
    }
    setCopying(true);
    setCopyMessage(null);
    setError(null);
    try {
      const detail = await fetchTeamMember(source.id);
      // superadmin 那边的勾选不一定写全（她在代码里永远通过），复制她就是全部。
      const items = detail.is_superadmin
        ? knownItems(
            catalog,
            catalog.modules.flatMap((m) => m.items.map((i) => i.code)),
          )
        : knownItems(catalog, detail.items);
      setForm((prev) =>
        prev ? { ...prev, items: limitToOwn(items, prev.items) } : prev,
      );
      setCopyMessage(
        `Copied access for ${summarize(groups, items, partnerStaffOnly).modules} modules from ${memberName(source)}. Nothing is saved until you click ${isAdd ? "Create" : "Save"}.`,
      );
    } catch (err) {
      const failure = toFailure(err);
      if (failure.status === "error") {
        setError(`Could not copy: ${failure.message}`);
      }
    } finally {
      setCopying(false);
    }
  }

  /**
   * 新增时换账号类型（Annie 2026-10-26 选 A）：partner 从全空白起步（用「Copy access from」复制），
   * 不要通知职责和团队，首页换成他能开的页面；换回 staff 恢复员工默认组。
   */
  function changeAccountType(next: AccountType) {
    if (next === accountType) {
      return;
    }
    setAccountType(next);
    setError(null);
    setCopyMessage(null);
    setForm({
      items:
        next === "staff"
          ? limitToOwn(knownItems(catalog, defaultItems ?? []), new Set())
          : new Set(),
      duties: new Set(),
      teamIds: new Set(),
      home: next === "partner" ? PARTNER_HOME : "",
    });
  }

  function selection(state: FormState): TeamSelection {
    const items = [...state.items].sort();
    const home_path = state.home || null;
    // White Label：没有勾、没有职责（后端 400 "A White Label account has no permissions or duties."），
    // 不进团队；首页不用（登录一律落 /partner/morning-tracking）。
    if (whiteLabel || guideAccount) {
      return { items: [], team_ids: [], home_path: null };
    }
    // partner 不收通知、不进团队：职责根本不发（后端对 partner 的职责 400），团队存空。
    // 发送只给内部员工（Annie 2026-10-27 Q2 A）：以前勾了的，这次保存时去掉。
    if (partner) {
      return {
        items: items.filter((c) => !staffOnly.has(c)),
        team_ids: [],
        // 首页固定是 partner 首页（Q7 A），以前存的 /forecast 这次一起改掉。
        home_path: PARTNER_HOME,
      };
    }
    return {
      items,
      duties: [...state.duties].sort(),
      team_ids: [...state.teamIds].sort((a, b) => a - b),
      home_path,
    };
  }

  /** 新建 / 邀请的请求体：后端支持时才带 account_type。 */
  function newSelection(state: FormState) {
    return accountTypes
      ? { ...selection(state), account_type: accountType }
      : selection(state);
  }

  const phoneLocked = hrPhone !== undefined;
  /** Stay signed in 这块出不出：编辑、Super Admin 在看、后端说这个账号能开、是员工类账号。 */
  const showStay =
    mode.kind === "edit" &&
    viewerIsSuperAdmin &&
    stayAllowed &&
    !partner &&
    !whiteLabel;
  const contactInvalid =
    Object.keys(contactErrors(contact, phoneLocked)).length > 0;
  /** 空的存 null；有 HR 档案的不带电话（照 HR）。 */
  function contactBody() {
    const email = contact.email.trim() || null;
    return phoneLocked
      ? { email }
      : { email, phone: contact.phone.trim() || null };
  }

  /**
   * White Label 建号第二步：PUT /api/team/members/{id}/operator。成功 null；失败（或后端没回 id）返回红字原话：
   * 「Account created, but the partner company was not saved: …」（preview v2 第 3 节）。
   */
  async function linkOperator(
    newId: number | undefined,
  ): Promise<string | null> {
    const prefix = "Account created, but the partner company was not saved:";
    if (!newId)
      return `${prefix} the new account's id is missing. Choose it in Edit.`;
    try {
      await saveMemberOperator(newId, operatorId);
      return null;
    } catch (err) {
      const failure = toFailure(err);
      return `${prefix} ${failure.status === "error" ? failure.message : "please sign in again"}`;
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form || saving || contactInvalid) {
      return;
    }
    // White Label 建号：Partner company 必选（preview v2 第 3 节）。
    if (whiteLabel && isAdd && operatorId === null) {
      setError("Choose a partner company.");
      return;
    }
    if (guideAccount && guideHrId === null) {
      setError("Choose the guide's HR record.");
      return;
    }
    setError(null);
    setContactError(null);
    setSaving(true);
    try {
      if (mode.kind === "edit" && whiteLabel) {
        // White Label：没有勾 / 职责 / 团队可存，只存联络方式和 Partner company。
        if (
          contact.email.trim() !== savedContact.email.trim() ||
          (!phoneLocked && contact.phone.trim() !== savedContact.phone.trim())
        ) {
          await saveTeamContact(mode.member.id, contactBody());
          setSavedContact(contact);
        }
        if (operatorId !== savedOperatorRef.current) {
          await saveMemberOperator(mode.member.id, operatorId);
          savedOperatorRef.current = operatorId;
        }
        onSaved();
        return;
      }
      if (mode.kind === "edit") {
        // 先存联络方式：email 重了就停在这里，勾选也不存（和勾选一起按 Save）。
        if (
          contact.email.trim() !== savedContact.email.trim() ||
          (!phoneLocked && contact.phone.trim() !== savedContact.phone.trim())
        ) {
          await saveTeamContact(mode.member.id, contactBody());
          setSavedContact(contact);
        }
        const sent = selection(form);
        const res = await saveTeamMember(mode.member.id, sent);
        // G282：Manager 变了再单独存（后端 21：不混进整组替换的 PUT，免得 admin 保存时清掉）。
        if (canSetManager && routing && manager !== savedManagerRef.current) {
          await saveLeaveManager(mode.member.id, manager);
          savedManagerRef.current = manager;
        }
        // Stay signed in：开关变了才 PUT（和其他改动一起按这个 Save）。
        let staySignedIn: boolean | undefined;
        if (showStay && stayOn !== staySaved) {
          const r = await saveStaySignedIn(mode.member.id, stayOn);
          staySignedIn = r?.stay_signed_in ?? stayOn;
          setStaySaved(staySignedIn);
        }
        const after = res?.member?.items ?? sent.items;
        const before = savedItemsRef.current;
        savedItemsRef.current = [...after];
        onSaved({
          inviteRenewed:
            pendingInvite && before !== null && !sameItems(before, after),
          ...(staySignedIn !== undefined ? { staySignedIn } : {}),
        });
        return;
      }
      if (guideAccount) {
        await createTeamAccount({
          account_type: "guide",
          hr_profile_id: guideHrId!,
          username: account.username.trim(),
          password: account.password,
          display_name: "",
          initials: "",
          email: "",
          phone: "",
        });
        setGuideCreated(
          guidePeople?.find((p) => p.hr_profile_id === guideHrId)?.name ??
            "the guide",
        );
        setSaving(false);
        onSaved();
        return;
      }
      if (signIn === "invite") {
        const { invite_token: token, id: newId } = await createTeamInvite({
          ...newSelection(form),
          ...contactBody(),
        });
        // White Label 第二步：建好的账号绑公司（后端 a6：先建号再 PUT …/operator）。失败只写红字，邀请照样给。
        const linkError = whiteLabel ? await linkOperator(newId) : null;
        setAfterCreateError(linkError);
        setInviteUrl(buildInviteUrl(token));
        setSaving(false);
        onSaved();
        return;
      }
      const created = await createTeamAccount({
        ...newSelection(form),
        username: account.username.trim(),
        password: account.password,
        initials: account.initials.trim(),
        display_name: account.displayName.trim() || null,
        ...contactBody(),
      });
      if (whiteLabel) {
        const linkError = await linkOperator(created?.id);
        if (linkError) {
          // 账号已经建好：列表先刷新，弹窗留着显示红字（到 Edit 里再选）。
          onSaved();
          setAfterCreateError(linkError);
          setSaving(false);
          return;
        }
      }
      onSaved();
      onClose();
    } catch (err) {
      const field = contactFieldError(err);
      if (field) {
        setContactError(field);
        setSaving(false);
        return;
      }
      const failure = toFailure(err);
      if (failure.status === "error") {
        setError(failure.message);
        setSaving(false);
      }
    }
  }

  /** White Label 底部合计里的公司名：下拉读到了用下拉的，没读到用列表带的 operator_label。 */
  const companyLabel =
    operatorId === null
      ? null
      : (operators?.find((o) => o.id === operatorId)?.label ??
        (mode.kind === "edit" ? (mode.member.operator_label ?? null) : null));
  const title = isAdd ? "Add person" : `Edit ${memberName(mode.member)}`;
  const meta = isAdd
    ? guideAccount
      ? "New guide account"
      : whiteLabel
        ? "New White Label account"
        : partner
          ? "New external partner account"
          : "New back-office account"
    : [
        // email 在 Contact 里了，标题下面只留 @用户名 和能不能登录。
        `@${mode.member.username}`,
        mode.member.pending_invite
          ? "Pending invite"
          : mode.member.can_login
            ? "Can sign in"
            : "Cannot sign in",
        viewerIsSuperAdmin && staySaved && !partner && !whiteLabel
          ? "Stays signed in"
          : "",
      ]
        .filter(Boolean)
        .join(" · ");
  const submitLabel = !isAdd
    ? "Save"
    : signIn === "invite" && !guideAccount
      ? "Create invite link"
      : "Create account";

  return (
    <>
      <Modal
        titleId={titleId}
        onDismiss={saving || typeConfirm ? undefined : onClose}
        panelClassName="relative flex max-h-[88vh] max-w-[880px] flex-col !rounded-[14px] !shadow-[0_20px_60px_rgba(0,0,0,.2)] text-[#1a1a2e]"
      >
        <ModalCloseButton onClick={onClose} disabled={saving} />
        <div className="border-b border-[#e5e7eb] px-[26px] pt-[22px] pb-3">
          <h2 id={titleId} className="m-0 text-[18px] font-bold text-[#1a1a1a]">
            {title}
          </h2>
          <p className="m-0 mt-1 text-[12.5px] break-words text-[#4b5563]">
            {meta}
            {isAdd && partner ? (
              <span className={cn(TAG_CLASS, PARTNER_TAG_CLASS)}>Partner</span>
            ) : null}
            {isAdd && whiteLabel ? (
              <span className={cn(TAG_CLASS, PARTNER_TAG_CLASS)}>
                White Label
              </span>
            ) : null}
          </p>
          {/* 已有账号：抬头写类型，「Change…」二次确认（Annie 2026-10-26 选 A）。 */}
          {/* Super Admin 账号后端是 "staff"、不能在这里切（403），不出 Change…。 */}
          {mode.kind === "edit" &&
          accountTypes &&
          !mode.member.is_superadmin ? (
            <p className="m-0 mt-1.5 flex flex-wrap items-center gap-1.5 text-[12.5px] text-[#4b5563]">
              Account type:{" "}
              <b className="font-semibold text-[#1a1a1a]">
                {whiteLabel
                  ? "White Label"
                  : partner
                    ? "External partner"
                    : "Staff"}
              </b>
              {partner || whiteLabel ? (
                <span className={cn(TAG_CLASS, "ml-0", PARTNER_TAG_CLASS)}>
                  {whiteLabel ? "White Label" : "Partner"}
                </span>
              ) : null}
              {/* White Label 账号只有 Super Admin 能切类型（后端 c9 wl-role-superadmin，非 SA 403）：admin 只读。 */}
              {whiteLabel && !viewerIsSuperAdmin ? null : (
                <>
                  ·
                  <button
                    type="button"
                    onClick={() => setTypeConfirm(true)}
                    disabled={saving}
                    className="cursor-pointer border-0 bg-transparent p-0 text-[12.5px] text-[#1f4e79] underline disabled:cursor-not-allowed"
                  >
                    Change…
                  </button>
                </>
              )}
            </p>
          ) : null}
        </div>

        {inviteUrl || afterCreateError || guideCreated ? (
          <>
            <div className="px-[26px] py-5">
              {inviteUrl ? (
                <>
                  <InviteLinkField url={inviteUrl} />
                  <p className="mt-2 text-[12px] text-[#4b5563]">
                    Their access is already saved and apply when they finish
                    signing up.
                  </p>
                </>
              ) : null}
              {guideCreated ? (
                <div data-guide-created className="text-[13px]">
                  <p role="status" className="m-0 font-semibold text-[#166534]">
                    Account created for {guideCreated}.
                  </p>
                  <p className="m-0 mt-1.5">
                    Username: <b>{account.username.trim()}</b>
                    <br />
                    Temporary password: <b>{account.password}</b>
                  </p>
                  <p className="m-0 mt-1.5">
                    Tell the guide both in person or by phone. The password is
                    not shown again after you close this.
                  </p>
                  <p className="m-0 mt-1.5 text-[#4b5563]">
                    Guide accounts are not listed on the Team page. The login
                    shows on the guide&apos;s record in Human Resource.
                  </p>
                </div>
              ) : null}
              {afterCreateError ? (
                <p
                  role="alert"
                  data-after-create-error
                  className={cn(LEGACY_ERROR_CLASS, "m-0 mt-2")}
                >
                  {afterCreateError}
                </p>
              ) : null}
            </div>
            <div className="flex justify-end border-t border-[#e5e7eb] px-[26px] py-3.5">
              <button
                type="button"
                autoFocus
                onClick={onClose}
                className={LEGACY_CANCEL_BUTTON_CLASS}
              >
                Done
              </button>
            </div>
          </>
        ) : (
          <form
            noValidate
            onSubmit={handleSubmit}
            className="flex min-h-0 flex-1 flex-col"
          >
            {/* 正文在框里滚动，滚动条要看得见（preview 同款）。 */}
            <div className="min-h-0 flex-1 overflow-y-auto px-[26px] pt-4 pb-5 [&::-webkit-scrollbar]:w-2.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:border-2 [&::-webkit-scrollbar-thumb]:border-solid [&::-webkit-scrollbar-thumb]:border-[#f1f2f4] [&::-webkit-scrollbar-thumb]:bg-[#b6bcc6] [&::-webkit-scrollbar-track]:bg-[#f1f2f4]">
              {loadError ? (
                <p role="alert" className={LEGACY_ERROR_CLASS}>
                  Failed to load: {loadError}
                </p>
              ) : !form ? (
                <p className="text-[13px] text-[#4b5563]">Loading…</p>
              ) : (
                <div className="flex flex-col gap-[18px]">
                  {isAdd && accountTypes ? (
                    <AccountTypeSection
                      value={accountType}
                      onChange={changeAccountType}
                      allowWhiteLabel={viewerIsSuperAdmin}
                      allowGuide={guidePeople !== null}
                    />
                  ) : null}
                  {whiteLabel ? (
                    <PartnerCompanySection
                      value={operatorId}
                      operators={operators}
                      loadError={operatorsError}
                      canEdit={viewerIsSuperAdmin}
                      currentLabel={
                        mode.kind === "edit"
                          ? (mode.member.operator_label ?? null)
                          : null
                      }
                      required={isAdd}
                      disabled={saving}
                      onChange={(next) => {
                        setOperatorId(next);
                        setError(null);
                      }}
                    />
                  ) : null}
                  {/* Contact：编辑放最上面；Add person 放在「How will they sign in?」下面，两种方式都有。 */}
                  {guideAccount ? (
                    <GuideAccountSection
                      people={guidePeople ?? []}
                      hrId={guideHrId}
                      onHrId={(next) => {
                        setGuideHrId(next);
                        setError(null);
                      }}
                      account={account}
                      onAccount={setAccount}
                      disabled={saving}
                    />
                  ) : null}
                  {isAdd && !guideAccount ? (
                    <SignInSection
                      signIn={signIn}
                      onSignIn={setSignIn}
                      account={account}
                      onAccount={setAccount}
                    />
                  ) : null}
                  {guideAccount ? null : (
                    <ContactSection
                      value={contact}
                      onChange={(next) => {
                        setContact(next);
                        setContactError(null);
                      }}
                      hrPhone={hrPhone}
                      serverError={contactError}
                      optional={isAdd}
                      disabled={saving}
                    />
                  )}
                  {showStay ? (
                    <StaySignedInSection
                      value={stayOn}
                      saved={staySaved}
                      onChange={(next) => {
                        stayTouchedRef.current = true;
                        setStayOn(next);
                      }}
                      disabled={saving}
                    />
                  ) : null}

                  {/* White Label 不按勾：页面勾选、Copy access、职责、团队、Manager、首页都不出（preview v2 第 3 节）。 */}
                  {whiteLabel || guideAccount ? null : (
                    <>
                      <div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-[#e5e7eb] bg-[#f8fafc] px-3 py-2.5">
                        <label
                          htmlFor={`${titleId}-copy`}
                          className="text-[13px] font-semibold"
                        >
                          Copy access from
                        </label>
                        <SelectMenu
                          id={`${titleId}-copy`}
                          value={String(copyFrom)}
                          options={[
                            { value: "", label: "Choose a person…" },
                            ...copyCandidates.map((m) => ({
                              value: String(m.id),
                              label: `${memberName(m)}${
                                m.is_superadmin
                                  ? " (Super Admin, all modules)"
                                  : summaries?.has(m.id)
                                    ? ` (${summaries.get(m.id)?.modules} modules)`
                                    : ""
                              }`,
                            })),
                          ]}
                          onChange={(next) => setCopyFrom(next)}
                          className="max-w-full rounded-[8px] border border-[#ddd] bg-paper px-2.5 py-1.5 text-[14px] text-black"
                        />
                        <button
                          type="button"
                          onClick={handleCopy}
                          disabled={!copyFrom || copying}
                          className={SMALL_BUTTON_CLASS}
                        >
                          {copying ? "Copying…" : "Copy"}
                        </button>
                        {copyMessage ? (
                          <span className="w-full text-[12px] text-[#166534]">
                            {copyMessage}
                          </span>
                        ) : null}
                      </div>

                      <ItemNamesContext.Provider value={itemNames}>
                        <AdminOnlyOkContext.Provider value={adminOnlyOk}>
                          <AccessSection
                            groups={groups}
                            wiredModules={wiredModules}
                            items={form.items}
                            staffOnly={partnerStaffOnly}
                            ownItems={ownItems}
                            open={open}
                            onOpen={setOpen}
                            onItems={(items) => setForm({ ...form, items })}
                            note={
                              isAdd && defaultItems === null
                                ? "The default staff set is not available yet. Pick someone in Copy access from, or choose by hand."
                                : null
                            }
                          />
                        </AdminOnlyOkContext.Provider>
                      </ItemNamesContext.Provider>

                      <Section
                        title="Notification duties"
                        aux={
                          partner
                            ? undefined
                            : "Notified when this kind of thing happens"
                        }
                      >
                        {/* partner：职责整块灰掉、不能点（后端对 partner 的职责 400）。 */}
                        {partner ? <NotForPartners /> : null}
                        <fieldset
                          disabled={partner}
                          aria-label="Notification duties"
                          className={cn(
                            "m-0 min-w-0 border-0 p-0",
                            partner && "mt-2 opacity-45",
                          )}
                        >
                          <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-x-[18px] gap-y-1.5">
                            {catalog.duties.map((duty) => (
                              <label
                                key={duty.code}
                                className={cn(
                                  "flex items-center gap-2 text-[13px]",
                                  partner
                                    ? "cursor-not-allowed"
                                    : "cursor-pointer",
                                )}
                                title={duty.description ?? undefined}
                              >
                                <input
                                  type="checkbox"
                                  checked={
                                    !partner && form.duties.has(duty.code)
                                  }
                                  onChange={(e) =>
                                    setForm({
                                      ...form,
                                      duties: toggled(
                                        form.duties,
                                        duty.code,
                                        e.target.checked,
                                      ),
                                    })
                                  }
                                />
                                {duty.display_name}
                              </label>
                            ))}
                          </div>
                        </fieldset>
                      </Section>

                      <Section
                        title="Teams"
                        aux={
                          partner
                            ? undefined
                            : "For messages only, no permissions"
                        }
                      >
                        {partner ? (
                          <NotForPartners />
                        ) : catalog.teams.length === 0 ? (
                          <p className="m-0 text-[13px] text-[#4b5563]">
                            No teams yet. Create one in Settings › Teams first.
                          </p>
                        ) : (
                          <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-x-[18px] gap-y-1.5">
                            {catalog.teams.map((team) => (
                              <label
                                key={team.id}
                                className="flex cursor-pointer items-center gap-2 text-[13px]"
                              >
                                <input
                                  type="checkbox"
                                  checked={form.teamIds.has(team.id)}
                                  onChange={(e) =>
                                    setForm({
                                      ...form,
                                      teamIds: toggled(
                                        form.teamIds,
                                        team.id,
                                        e.target.checked,
                                      ),
                                    })
                                  }
                                />
                                <TeamChip team={team} />
                              </label>
                            ))}
                          </div>
                        )}
                      </Section>

                      {!partner && routing && editId !== null ? (
                        <ManagerSection
                          editId={editId}
                          name={
                            mode.kind === "edit" ? memberName(mode.member) : ""
                          }
                          routing={routing}
                          value={manager}
                          canEdit={canSetManager}
                          onChange={setManager}
                        />
                      ) : null}

                      {/* partner 不选首页（Q7 A）：首页固定是 partner 首页。 */}
                      {partner ? null : (
                        <Section
                          title="Home page"
                          aux="The page they see after signing in"
                        >
                          <SelectMenu
                            aria-label="Home page"
                            value={String(form.home)}
                            options={[
                              ...HOME_PAGES.map((p) => ({
                                value: String(p.path),
                                label: String(p.label),
                              })),
                              ...(form.home &&
                              !HOME_PAGES.some((p) => p.path === form.home)
                                ? [
                                    {
                                      value: String(form.home),
                                      label: String(form.home),
                                    },
                                  ]
                                : []),
                            ]}
                            onChange={(next) =>
                              setForm({ ...form, home: next })
                            }
                            className="max-w-full rounded-[8px] border border-[#ddd] bg-paper px-2.5 py-2 text-[14px] text-black"
                          />
                        </Section>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[#e5e7eb] px-[26px] py-3.5">
              <div className="flex flex-wrap items-center gap-3.5">
                {onDelete && mode.kind === "edit" ? (
                  // 危险键：红框白底，和 Save 分开、靠左，不用蓝色。
                  <button
                    type="button"
                    data-delete-person
                    onClick={onDelete}
                    disabled={saving}
                    className="cursor-pointer rounded-[8px] border border-[#fca5a5] bg-paper px-3.5 py-2 text-[12.5px] font-semibold text-[#b91c1c] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Delete
                  </button>
                ) : null}
                <span className="text-[12.5px] text-[#4b5563]">
                  {form && !guideAccount
                    ? whiteLabel
                      ? `White Label · ${companyLabel ?? "no partner company yet"}`
                      : partner
                        ? `${summarize(groups, form.items, staffOnly).modules} modules${removedSendText(form.items, staffOnly)}`
                        : `${summarize(groups, form.items).modules} modules · ${form.duties.size} duties · ${form.teamIds.size} teams${showStay && stayOn ? " · stays signed in" : ""}`
                    : ""}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2.5">
                {error ? (
                  <p role="alert" className={cn(LEGACY_ERROR_CLASS, "m-0")}>
                    {error}
                  </p>
                ) : null}
                <button
                  type="button"
                  onClick={onClose}
                  disabled={saving}
                  className={LEGACY_CANCEL_BUTTON_CLASS}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || !form || contactInvalid}
                  className={
                    isAdd
                      ? "cursor-pointer rounded-[8px] border-0 bg-[#3b82f6] px-5 py-2.5 text-[14px] font-semibold text-white hover:bg-[#2f76e8] disabled:cursor-not-allowed disabled:opacity-60"
                      : LEGACY_SAVE_BUTTON_CLASS
                  }
                >
                  {saving ? "Saving…" : submitLabel}
                </button>
              </div>
            </div>
          </form>
        )}
      </Modal>
      {typeConfirm && mode.kind === "edit" ? (
        <AccountTypeConfirm
          member={mode.member}
          current={accountType}
          modules={form ? summarize(groups, form.items).modules : null}
          items={form?.items ?? null}
          staffOnly={staffOnly}
          itemNames={itemNames}
          allowWhiteLabel={viewerIsSuperAdmin}
          onClose={() => setTypeConfirm(false)}
          onChanged={(next, saved) => {
            const typeChanged = next !== accountType;
            if (saved) savedItemsRef.current = [...saved];
            setAccountType(next);
            setTypeConfirm(false);
            // 切成 White Label：后端清空勾和职责；切出 White Label：后端自动解绑公司（后端 a6）。
            if (next === "white_label") {
              setForm((prev) =>
                prev ? { ...prev, items: new Set(), duties: new Set() } : prev,
              );
            } else {
              savedOperatorRef.current = null;
              setOperatorId(null);
            }
            // 员工 → partner（Q3 A）：确认框里列的发送项后端已经去掉，弹窗按返回的 items 刷新（没带就自己去掉）；改回员工不加回。
            if (next === "partner") {
              setForm((prev) =>
                prev
                  ? {
                      ...prev,
                      items: saved
                        ? knownItems(catalog, saved)
                        : new Set(
                            [...prev.items].filter((c) => !staffOnly.has(c)),
                          ),
                    }
                  : prev,
              );
            }
            onAccountTypeChanged?.({
              inviteRenewed: pendingInvite && typeChanged,
            });
          }}
          toFailure={toFailure}
        />
      ) : null}
    </>
  );
}

/** 两组勾一样（不看顺序、不看重复）：后端 G212 SA-8 也是比集合。 */
function sameItems(a: readonly string[], b: readonly string[]): boolean {
  const x = new Set(a);
  const y = new Set(b);
  return x.size === y.size && [...x].every((c) => y.has(c));
}

/** partner 不收通知、不进团队（Annie 2026-10-26 选 A）。 */
function NotForPartners() {
  return (
    <div className="rounded-[8px] border border-dashed border-[#cbd5e1] bg-[#f8fafc] px-3 py-2 text-[12.5px] text-[#4b5563]">
      Not for external partners.
    </div>
  );
}

/** 新增人员最上面一节：Staff / External partner，默认 Staff（Annie 2026-10-26 选 A）。 */
function AccountTypeSection({
  value,
  onChange,
  allowWhiteLabel,
  allowGuide,
}: {
  value: AccountType;
  onChange: (value: AccountType) => void;
  /** White Label 只有 Super Admin 能选（Q6）。 */
  allowWhiteLabel: boolean;
  /** Guide：后端有候选名单接口才出。 */
  allowGuide: boolean;
}) {
  const id = useId();
  const options: { value: AccountType; label: string }[] = [
    { value: "staff", label: "Staff" },
    { value: "partner", label: "External partner" },
    ...(allowWhiteLabel
      ? [{ value: "white_label" as const, label: "White Label" }]
      : []),
    ...(allowGuide ? [{ value: "guide" as const, label: "Guide" }] : []),
  ];
  return (
    <Section title="Account type" aux="Who is this account for?">
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label
            key={o.value}
            className={cn(
              "flex cursor-pointer items-center gap-1.5 rounded-[8px] border px-3 py-2 text-[13px]",
              value !== o.value
                ? "border-[#e5e7eb]"
                : o.value !== "staff" && o.value !== "guide"
                  ? "border-[#fdba74] bg-[#fff7ed]"
                  : "border-[#1f4e79] bg-[#f0f6fc]",
            )}
          >
            <input
              type="radio"
              name={`${id}-type`}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
            />
            {o.label}
          </label>
        ))}
      </div>
      {value === "guide" ? (
        <p
          data-guide-note
          className="m-0 mt-2 rounded-[8px] border border-[#bfdbfe] bg-[#eff6ff] px-3 py-2 text-[12.5px] text-[#1e3a8a]"
        >
          <b>Guide</b>: a login for a guide who is already in HR. They see only
          their own buses and guest list for the day, and their own My
          availability calendar. No pages to tick.
        </p>
      ) : value === "white_label" ? (
        <p
          data-white-label-note
          className="m-0 mt-2 rounded-[8px] border border-[#bfdbfe] bg-[#eff6ff] px-3 py-2 text-[12.5px] text-[#1e3a8a]"
        >
          <b>White Label</b>: a partner that runs tours under its own brand.
          They see only Morning Pickup with their own guests, and only when the
          partner&apos;s switch is on in Content Studio → White Label. No pages
          to tick. They&apos;ll be asked to change the password on first
          sign-in.
        </p>
      ) : value === "partner" ? (
        <p className={cn(PARTNER_NOTE_CLASS, "m-0 mt-2")}>
          <b>External partner</b>: they can open only the pages ticked below.
          Everything else is blocked, even if someone sends them a link. They
          get no notifications and are not in any team. They&apos;ll be asked to
          change the password on first sign-in.
        </p>
      ) : (
        <p className="m-0 mt-1.5 text-[12px] text-[#4b5563]">
          A normal back-office account.
        </p>
      )}
    </Section>
  );
}

/**
 * White Label 账号的「Partner company」（Annie 2026-12-22 Q6，preview v2 第 3 节）：选项 = GET /api/team/partner-operators
 *（不含 NPE / 停用的），开关关着的名字后写「(switch off)」。只有 Super Admin 能改，别人只读一行字。
 * 暂存在弹窗里，按 Save / Create 才存（PUT /api/team/members/{id}/operator）。
 */
function PartnerCompanySection({
  value,
  operators,
  loadError,
  canEdit,
  currentLabel,
  required,
  disabled,
  onChange,
}: {
  value: number | null;
  operators: PartnerOperatorOption[] | null;
  loadError: string | null;
  canEdit: boolean;
  /** 列表带的现在那家的名字（下拉还没读到 / 不能改时显示）。 */
  currentLabel: string | null;
  required: boolean;
  disabled: boolean;
  onChange: (next: number | null) => void;
}) {
  const id = useId();
  return (
    <Section
      title="Partner company"
      aux="Whose guests they see on Morning Pickup"
    >
      {!canEdit ? (
        <p data-partner-company-readonly className="m-0 text-[13px]">
          {currentLabel || "Not linked to a partner company yet."}
        </p>
      ) : loadError ? (
        <p role="alert" className={cn(LEGACY_ERROR_CLASS, "m-0")}>
          Could not load partner companies: {loadError}
        </p>
      ) : (
        <SelectMenu
          id={id}
          aria-label="Partner company"
          data-partner-company
          value={value === null ? "" : String(value)}
          disabled={disabled || operators === null}
          onChange={(next) => onChange(next ? Number(next) : null)}
          options={[
            {
              value: "",
              label:
                operators === null
                  ? "Loading…"
                  : required
                    ? "Choose…"
                    : "— None —",
            },
            // 现在绑的那家已不在名单（停用了）：也留着，免得一打开就被改掉。
            ...(value !== null &&
            operators !== null &&
            !operators.some((o) => o.id === value)
              ? [
                  {
                    value: String(value),
                    label: currentLabel || `Partner #${value}`,
                  },
                ]
              : []),
            ...(operators ?? []).map((o) => ({
              value: String(o.id),
              label: (o.label || o.name) + (o.live ? "" : " (switch off)"),
            })),
          ]}
          className="max-w-full rounded-[8px] border border-[#ddd] bg-paper px-2.5 py-1.5 text-[14px] text-black"
        />
      )}
    </Section>
  );
}

/**
 * Guide 账号（G484，方案 v2 §4）：选 HR 里还没有账号的导游 / 司兼导，填用户名和临时密码，一步做完。
 * 临时密码当面或电话告诉导游，第一次登录必须改。
 */
function GuideAccountSection({
  people,
  hrId,
  onHrId,
  account,
  onAccount,
  disabled,
}: {
  people: GuideCandidate[];
  hrId: number | null;
  onHrId: (next: number | null) => void;
  account: {
    username: string;
    password: string;
    displayName: string;
    initials: string;
  };
  onAccount: (value: typeof account) => void;
  disabled: boolean;
}) {
  const id = useId();
  const label = "mb-1 block text-[13px] font-semibold";
  return (
    <Section title="Guide">
      <label htmlFor={`${id}-hr`} className={label}>
        HR record
      </label>
      {people.length ? (
        <SelectMenu
          id={`${id}-hr`}
          aria-label="HR record"
          data-guide-hr
          value={hrId === null ? "" : String(hrId)}
          disabled={disabled}
          onChange={(next) => onHrId(next ? Number(next) : null)}
          options={[
            { value: "", label: "Choose…" },
            ...people.map((p) => ({
              value: String(p.hr_profile_id),
              label: `${p.name} (${p.position === "both" ? "Driver + Guide" : "Guide"})`,
            })),
          ]}
          className="max-w-full rounded-[8px] border border-[#ddd] bg-paper px-2.5 py-1.5 text-[14px] text-black"
        />
      ) : (
        <p data-guide-none className="m-0 text-[13px]">
          Every guide in HR already has a login.
        </p>
      )}
      <p className="m-0 mt-1.5 text-[12px] text-[#4b5563]">
        Only people whose Position in HR is Guide or Driver + Guide and who have
        no login yet. Name and phone come from HR.
      </p>
      <div className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-x-4 gap-y-2.5">
        <div>
          <label htmlFor={`${id}-username`} className={label}>
            Username
          </label>
          <input
            id={`${id}-username`}
            type="text"
            autoComplete="off"
            disabled={disabled}
            value={account.username}
            onChange={(e) =>
              onAccount({ ...account, username: e.target.value })
            }
            className={INPUT_CLASS}
          />
        </div>
        <div>
          <label htmlFor={`${id}-password`} className={label}>
            Temporary password
          </label>
          <input
            id={`${id}-password`}
            type="text"
            autoComplete="off"
            disabled={disabled}
            value={account.password}
            onChange={(e) =>
              onAccount({ ...account, password: e.target.value })
            }
            className={INPUT_CLASS}
          />
        </div>
      </div>
      <p className="m-0 mt-1.5 text-[12px] text-[#4b5563]">
        Username: at least 3 characters (letters, numbers, . _ -), no @.
        Password: at least 6 characters. Tell the guide both in person or by
        phone. They must change the password the first time they sign in.
      </p>
    </Section>
  );
}

const TYPE_LABEL: Record<AccountType, string> = {
  guide: "Guide",
  staff: "Staff",
  partner: "External partner",
  white_label: "White Label",
};

/**
 * 已有账号切换类型的二次确认（Annie 2026-10-26 选 A）。两个方向影响都大：staff → partner 马上关掉没勾的页面；
 * partner → staff 会放开所有没接线的接口。确认键调 PUT /api/team/members/{id}/account-type（后端 8a），
 * 出错照后端原话写在框里。发送只给内部员工（Annie 2026-10-27 Q3 A）：员工 → partner 时列出要去掉的发送项，
 * 确认后由后端去掉（d7 B2，返回删完的 items，弹窗用它刷新）；partner → 员工不加回，其他勾选两个方向都不动。
 */
function AccountTypeConfirm({
  member,
  current,
  modules,
  items,
  staffOnly,
  itemNames,
  onClose,
  onChanged,
  toFailure,
  allowWhiteLabel,
}: {
  member: TeamMemberUser;
  current: AccountType;
  /** White Label 只有 Super Admin 能选（Q6）。 */
  allowWhiteLabel: boolean;
  modules: number | null;
  /** 弹窗里现在的勾选（还没拿到时 null）：列出要去掉的发送项用。 */
  items: ReadonlySet<string> | null;
  staffOnly: ReadonlySet<string>;
  itemNames: ReadonlyMap<string, string>;
  onClose: () => void;
  /** `items` = 后端返回的这个人现在的勾选（没带时 undefined）。 */
  onChanged: (next: AccountType, items?: readonly string[]) => void;
  toFailure: (error: unknown) => ActionFailure;
}) {
  const titleId = useId();
  const name = memberName(member);
  // 能换成哪几类：除了现在这一类；White Label 只给 Super Admin。默认第一个（Staff → External partner，其余 → Staff）。
  const choices: AccountType[] = (
    ["staff", "partner", "white_label"] as AccountType[]
  ).filter((t) => t !== current && (t !== "white_label" || allowWhiteLabel));
  const [next, setNext] = useState<AccountType>(
    current === "staff" ? "partner" : "staff",
  );
  const toPartner = next === "partner";
  const toWhiteLabel = next === "white_label";
  const fromWhiteLabel = current === "white_label";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const removing =
    toPartner && current === "staff"
      ? [...(items ?? [])].filter((c) => staffOnly.has(c)).sort()
      : [];

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      // 后端 d7（B2）：切成 partner 时服务器已删掉发送勾，返回的 items 是删完的。
      const { member: updated } = await changeTeamAccountType(member.id, next);
      onChanged(updated.account_type ?? next, updated.items);
    } catch (err) {
      const failure = toFailure(err);
      if (failure.status === "error") {
        setError(failure.message);
        setBusy(false);
      }
    }
  }

  return (
    <Modal
      titleId={titleId}
      onDismiss={busy ? undefined : onClose}
      panelClassName="relative max-w-[520px] !rounded-[14px] !shadow-[0_20px_60px_rgba(0,0,0,.2)] text-[#1a1a2e]"
    >
      <div className="border-b border-[#e5e7eb] px-[26px] pt-[22px] pb-3">
        <h2 id={titleId} className="m-0 text-[18px] font-bold text-[#1a1a1a]">
          {`Change ${name} to ${TYPE_LABEL[next]}?`}
        </h2>
        <p className="m-0 mt-1 text-[12.5px] text-[#4b5563]">
          @{member.username} · {TYPE_LABEL[current]} → {TYPE_LABEL[next]}
        </p>
      </div>
      <div className="px-[26px] py-4 text-[13.5px]">
        {choices.length > 1 ? (
          <div
            role="radiogroup"
            aria-label="Change to"
            className="mb-3 flex flex-wrap gap-2"
          >
            {choices.map((t) => (
              <label
                key={t}
                className={cn(
                  "flex cursor-pointer items-center gap-1.5 rounded-[8px] border px-3 py-1.5 text-[13px]",
                  next === t
                    ? "border-[#fdba74] bg-[#fff7ed]"
                    : "border-[#e5e7eb]",
                )}
              >
                <input
                  type="radio"
                  name="change-account-type"
                  data-change-to={t}
                  checked={next === t}
                  disabled={busy}
                  onChange={() => {
                    setNext(t);
                    setError(null);
                  }}
                />
                {TYPE_LABEL[t]}
              </label>
            ))}
          </div>
        ) : null}
        {toWhiteLabel ? (
          <>
            <p className="m-0 mb-2.5">
              After this, {name} can open only Morning Pickup with their partner
              company&apos;s guests, and only when that partner&apos;s switch is
              on in Content Studio → White Label.
            </p>
            <p className={cn(PARTNER_NOTE_CLASS, "m-0")}>
              All their ticks and notification duties are removed. Choose their
              partner company after the change.
            </p>
          </>
        ) : toPartner ? (
          <>
            <p className="m-0 mb-2.5">
              After this, {name} can open only the pages ticked for them
              {modules === null ? "" : ` today (${modules} modules)`}. Every
              other page and action is blocked right away, including anything
              not yet linked to a tick, even for an Admin.
            </p>
            <p className={cn(PARTNER_NOTE_CLASS, "m-0")}>
              {removing.length ? (
                <>
                  <b>Sending is for internal staff only.</b> These will be
                  removed:
                </>
              ) : (
                <>
                  <b>Sending is for internal staff only.</b> Partners can&apos;t
                  send or reply to guests, whatever is ticked.
                </>
              )}
            </p>
            {removing.length ? (
              <ul
                data-removing-send
                className="m-0 mt-1.5 flex flex-col gap-0.5 pl-5 text-[13px]"
              >
                {removing.map((c) => (
                  <li key={c}>{itemNames.get(c) ?? c}</li>
                ))}
              </ul>
            ) : null}
            <p className="m-0 mt-2 text-[12px] text-[#4b5563]">
              {fromWhiteLabel
                ? "Their partner company is unlinked. Tick the pages they may open after the change."
                : "Their other ticks stay as they are. Notification duties and teams don't apply to partners."}
            </p>
          </>
        ) : (
          <>
            <p className="m-0 mb-2.5">
              After this, {name} is a normal back-office account again and can
              use everything staff can, not only the ticked pages.
              {fromWhiteLabel
                ? " Their partner company is unlinked."
                : " Their ticks stay as they are."}
            </p>
            <p className={cn(PARTNER_NOTE_CLASS, "m-0")}>
              They become Staff. An earlier Admin or Supervisor role does not
              come back. Send permissions are not added back: to let them send,
              pick <b>Read &amp; edit</b> on those pages again after the change.
            </p>
          </>
        )}
        {error ? (
          <p role="alert" className="m-0 mt-2.5 text-[13px] text-[#b91c1c]">
            {error}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#e5e7eb] px-[26px] py-3.5">
        <div className="flex gap-2.5">
          <button
            type="button"
            autoFocus
            onClick={onClose}
            disabled={busy}
            className={LEGACY_CANCEL_BUTTON_CLASS}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void confirm()}
            disabled={busy}
            className={AMBER_BUTTON_CLASS}
          >
            {busy
              ? "Changing…"
              : toWhiteLabel
                ? "Change to White Label"
                : toPartner
                  ? "Change to partner"
                  : "Change to staff"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * G282 Manager（Annie 2026-11-11「同意全部推荐。动手」，preview v3 Q8 / Q10 A）：批这个人的休假。
 * 没设 ⇒ 发给他所在 team 的 Team lead；都没有 ⇒ Super Admin。候选人用后端 leave-routing 的 candidates
 *（在用的 staff / supervisor / admin / superadmin，已去掉 driver / guide / partner），再去掉自己。
 * 只有 Super Admin 能改（admin 只读），跟整个弹窗同一个 Save：先存勾选，Manager 变了再单独 PUT（不混进整组替换的接口）。
 */
function ManagerSection({
  editId,
  name,
  routing,
  value,
  canEdit,
  onChange,
}: {
  editId: number;
  name: string;
  routing: LeaveRouting;
  value: number | null;
  canEdit: boolean;
  onChange: (id: number | null) => void;
}) {
  const nameOf = (id: number) =>
    routing.candidates.find((c) => c.user_id === id)?.name ??
    routing.people.find((p) => p.user_id === id)?.name ??
    `Account #${id}`;
  const candidates = routing.candidates
    .filter((c) => c.user_id !== editId)
    .sort((a, b) => a.name.localeCompare(b.name));
  const current = value === null ? null : nameOf(value);
  const reports = routing.people
    .filter((p) => p.manager_user_id === editId)
    .map((p) => p.name)
    .sort();
  return (
    <Section title="Manager" aux="Approves this person's leave requests">
      {canEdit ? (
        <SelectMenu
          id="member-manager"
          data-member-manager
          value={String(value === null ? "" : String(value))}
          options={[
            { value: "", label: "No manager (use team lead)" },
            // 原来选的人已不在候选里（停用等）也留着，免得一打开就被改掉。
            ...(value !== null && !candidates.some((c) => c.user_id === value)
              ? [{ value: String(String(value)), label: String(current) }]
              : []),
            ...candidates.map((c) => ({
              value: String(String(c.user_id)),
              label: String(c.name),
            })),
          ]}
          onChange={(next) => onChange(next ? Number(next) : null)}
          className="max-w-full rounded-[8px] border border-[#ddd] bg-paper px-2.5 py-1.5 text-[14px] text-black"
        />
      ) : (
        <p data-member-manager-ro className="m-0 text-[13px] text-[#1a1a1a]">
          {current ?? "No manager"}
        </p>
      )}
      <p className="m-0 mt-1.5 text-[12px] text-[#4b5563]">
        {value === null
          ? `No manager, so ${name}'s leave requests go to the team lead of each of their teams, or to Super Admin if there is none.`
          : `${name}'s leave requests go to ${current}.`}{" "}
        Super Admin can always approve.
      </p>
      {reports.length ? (
        <p className="m-0 mt-1 text-[12px] text-[#4b5563]">
          Reports to {name}: {reports.join(", ")}.
        </p>
      ) : null}
      <p className="m-0 mt-1 text-[12px] text-[#4b5563]">
        {canEdit
          ? "You can pick active staff and admin accounts. Drivers, guides and partners can't be a manager, and nobody can be their own manager."
          : "Only Super Admin can change this."}
      </p>
    </Section>
  );
}

function Section({
  title,
  aux,
  children,
}: {
  title: string;
  aux?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2.5">
        <h3 className={SECTION_TITLE_CLASS}>{title}</h3>
        {aux ? <div className={AUX_CLASS}>{aux}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** Stay signed in 开关（只 Super Admin；先选后存：拨了只记在框里，按 Save 才存）。 */
function StaySignedInSection({
  value,
  saved,
  onChange,
  disabled,
}: {
  value: boolean;
  saved: boolean;
  onChange: (next: boolean) => void;
  disabled: boolean;
}) {
  const labelId = useId();
  const dirty = value !== saved;
  return (
    <Section title="Stay signed in" aux="Super Admin only">
      <div
        data-stay-box
        className={cn(
          "flex items-start gap-3 rounded-[10px] border px-3.5 py-3",
          dirty
            ? "border-[#3b82f6] bg-[#eff6ff]"
            : "border-[#e5e7eb] bg-[#f8fafc]",
        )}
      >
        <button
          type="button"
          role="switch"
          aria-checked={value}
          aria-labelledby={labelId}
          data-stay-switch
          disabled={disabled}
          onClick={() => onChange(!value)}
          className={cn(
            "relative mt-px h-[22px] w-10 shrink-0 cursor-pointer rounded-full border p-0 disabled:cursor-not-allowed disabled:opacity-60",
            "after:absolute after:top-0.5 after:left-0.5 after:size-4 after:rounded-full after:bg-white after:shadow-[0_1px_2px_rgba(0,0,0,.25)] after:transition-transform motion-reduce:after:transition-none",
            value
              ? "border-[#16a34a] bg-[#16a34a] after:translate-x-[18px]"
              : "border-[#cbd5e1] bg-[#e5e7eb]",
          )}
        />
        <div>
          <div
            id={labelId}
            className="text-[14px] font-semibold text-[#1a1a1a]"
          >
            Stay signed in
          </div>
          <p className="m-0 mt-0.5 text-[12.5px] text-[#4b5563]">
            On: after they sign in once more, they stay signed in on that
            browser for up to 400 days, until they sign out.
            <br />
            Off (default): signed out 9 hours after signing in, like everyone
            else.
          </p>
          {dirty ? (
            <p
              data-stay-unsaved
              className="m-0 mt-1.5 text-[12px] text-[#b45309]"
            >
              Not saved yet. Press Save.
            </p>
          ) : null}
        </div>
      </div>
    </Section>
  );
}

function SignInSection({
  signIn,
  onSignIn,
  account,
  onAccount,
}: {
  signIn: SignIn;
  onSignIn: (value: SignIn) => void;
  account: {
    username: string;
    password: string;
    displayName: string;
    initials: string;
  };
  onAccount: (value: typeof account) => void;
}) {
  const id = useId();
  const options: { value: SignIn; label: string }[] = [
    { value: "invite", label: "Send an invite link" },
    { value: "create", label: "Create the account now" },
  ];
  const fields: { key: keyof typeof account; label: string; type: string }[] = [
    { key: "username", label: "Username", type: "text" },
    { key: "password", label: "Password", type: "password" },
    { key: "displayName", label: "Display name (optional)", type: "text" },
    { key: "initials", label: "Initials (optional)", type: "text" },
  ];
  return (
    <Section title="How will they sign in?">
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label
            key={o.value}
            className={cn(
              "flex cursor-pointer items-center gap-1.5 rounded-[8px] border px-3 py-2 text-[13px]",
              signIn === o.value
                ? "border-[#1f4e79] bg-[#f0f6fc]"
                : "border-[#e5e7eb]",
            )}
          >
            <input
              type="radio"
              name={`${id}-signin`}
              checked={signIn === o.value}
              onChange={() => onSignIn(o.value)}
            />
            {o.label}
          </label>
        ))}
      </div>
      {signIn === "invite" ? (
        <p className="m-0 mt-1.5 text-[12px] text-[#4b5563]">
          They open the link and choose their own username and password. Until
          then their row shows Pending invite.
        </p>
      ) : (
        <>
          <div className="mt-2.5 grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-x-4 gap-y-2.5">
            {fields.map((f) => (
              <div key={f.key}>
                <label
                  htmlFor={`${id}-${f.key}`}
                  className="mb-1 block text-[13px] font-semibold"
                >
                  {f.label}
                </label>
                <input
                  id={`${id}-${f.key}`}
                  type={f.type}
                  autoComplete={f.key === "password" ? "new-password" : "off"}
                  value={account[f.key]}
                  onChange={(e) =>
                    onAccount({ ...account, [f.key]: e.target.value })
                  }
                  className={INPUT_CLASS}
                />
              </div>
            ))}
          </div>
          <p className="m-0 mt-1.5 text-[12px] text-[#4b5563]">
            Username: at least 3 characters (letters, numbers, . _ -), no @.
            Password: at least 6 characters. They must change it the first time
            they sign in.
          </p>
        </>
      )}
    </Section>
  );
}

/** 项的显示名（「what's included」里用），由 MemberFormDialog 按 catalog 提供。 */
const ItemNamesContext = createContext<ReadonlyMap<string, string>>(new Map());
/**
 * 这个账号能不能给「只有 Admin 能给」的行（138 Payroll，V4 题 2 A）：Admin / Super Admin 能；
 * 名单没带 role（后端旧）时不挡，后端 400 兜底；新建、partner、staff、supervisor 不能。
 */
const AdminOnlyOkContext = createContext<boolean>(true);

function useItemNames() {
  const map = useContext(ItemNamesContext);
  return (codes: readonly string[]) =>
    codes.map((c) => map.get(c) ?? c).join(", ") || "—";
}

// 选中是深灰实底，不用蓝色（蓝色只给提交键，Annie 2026-10-11）。
const SEG_CLASS =
  "cursor-pointer border-0 bg-paper px-[11px] py-[5px] text-[12.5px] whitespace-nowrap text-[#374151] [&+&]:border-l [&+&]:border-solid [&+&]:border-[#d1d5db]";
const SEG_ON_CLASS = "!bg-[#374151] font-semibold !text-white";
const SEG_NONE_ON_CLASS = "!bg-[#e5e7eb] font-semibold";
const NOT_ACTIVE_TAG = (
  <span className="rounded-[6px] border border-dashed border-[#cbd5e1] bg-[#f3f4f6] px-[7px] py-px text-[11px] font-medium text-[#6b7280]">
    Not active yet
  </span>
);

function AccessSection({
  groups,
  wiredModules,
  items,
  staffOnly,
  ownItems,
  open,
  onOpen,
  onItems,
  note,
}: {
  groups: AccessGroup[];
  wiredModules: ReadonlySet<string>;
  items: Set<string>;
  /** partner 时 = 只给内部员工的发送项；员工为 undefined。 */
  staffOnly?: ReadonlySet<string>;
  /** admin 自己有的勾（Qd）；不传 = 不限。 */
  ownItems?: ReadonlySet<string>;
  open: Set<string>;
  onOpen: (open: Set<string>) => void;
  onItems: (items: Set<string>) => void;
  note: string | null;
}) {
  const sum = summarize(groups, items, staffOnly);
  const toggle = (key: string) => onOpen(toggled(open, key, !open.has(key)));
  return (
    <Section
      title="Access"
      aux={
        <span className="tabular-nums">
          {sum.modules} modules
          {sum.readOnly ? ` · ${sum.readOnly} read only` : ""}
        </span>
      }
    >
      <p className="m-0 mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-[#4b5563]">
        <span>
          <b className="text-[#1a1a1a]">Read only</b>: can open and look
        </span>
        {staffOnly ? (
          <span>
            <b className="text-[#1a1a1a]">Read &amp; edit</b>: can also change,
            publish, export and delete
          </span>
        ) : (
          <span>
            <b className="text-[#1a1a1a]">Read &amp; edit</b>: can also change,
            send, publish, export and delete
          </span>
        )}
        <span>
          <b className="text-[#1a1a1a]">Full access</b>: one switch for the
          whole page
        </span>
        {staffOnly ? (
          <span>
            <b className="text-[#1a1a1a]">Send</b>: internal staff only
          </span>
        ) : null}
      </p>
      {/* partner：发送只给内部员工（Annie 2026-10-27「发送只能是我们内部员工发送」）。 */}
      {staffOnly ? (
        <p
          data-partner-send-note
          className={cn(PARTNER_NOTE_CLASS, "m-0 mb-2")}
        >
          <b>Sending is for internal staff only</b>: partners can&apos;t send
          dispatch, manifests, confirmations, reminders or broadcasts, or reply
          to guests, whatever is ticked.
        </p>
      ) : null}
      {note ? (
        <p className="m-0 mb-2 text-[12px] text-[#854d0e]">{note}</p>
      ) : null}
      {ownItems ? (
        <p data-own-items-note className="m-0 mb-2 text-[12px] text-[#4b5563]">
          Greyed-out choices would give or take away permissions you don&apos;t
          have yourself. Only a Super Admin can change those.
        </p>
      ) : null}
      <div className="overflow-hidden rounded-[10px] border border-[#e5e7eb]">
        {groups.map((group) =>
          group.kind === "row" ? (
            <AccessRowView
              key={group.key}
              row={group.rows[0]}
              notActive={!wiredModules.has(group.module)}
              items={items}
              staffOnly={staffOnly}
              ownItems={ownItems}
              expanded={open.has(group.key)}
              onToggle={() => toggle(group.key)}
              onItems={onItems}
            />
          ) : (
            <SettingsGroup
              key={group.key}
              group={group}
              notActive={!wiredModules.has(group.module)}
              items={items}
              staffOnly={staffOnly}
              ownItems={ownItems}
              open={open}
              onToggle={toggle}
              onItems={onItems}
            />
          ),
        )}
      </div>
    </Section>
  );
}

function SettingsGroup({
  group,
  notActive,
  items,
  staffOnly,
  ownItems,
  open,
  onToggle,
  onItems,
}: {
  group: AccessGroup;
  notActive: boolean;
  items: Set<string>;
  staffOnly?: ReadonlySet<string>;
  ownItems?: ReadonlySet<string>;
  open: Set<string>;
  onToggle: (key: string) => void;
  onItems: (items: Set<string>) => void;
}) {
  const expanded = open.has(group.key);
  const levels = group.rows.map((r) => levelOf(r, items, staffOnly));
  const on = levels.filter((l) => l !== "none").length;
  return (
    <div className="border-t border-[#f3f4f6] first:border-t-0">
      <button
        type="button"
        onClick={() => onToggle(group.key)}
        aria-expanded={expanded}
        className="flex w-full cursor-pointer flex-wrap items-center gap-2 border-0 bg-transparent px-3 py-2 text-left text-[13.5px] font-semibold text-[#1a1a2e]"
      >
        <span aria-hidden className="w-3 text-[12px] text-[#4b5563]">
          {expanded ? "▾" : "▸"}
        </span>
        {group.label}
        {notActive ? NOT_ACTIVE_TAG : null}
        <span className="text-[12px] font-normal text-[#4b5563] tabular-nums">
          {on} of {group.rows.length} pages
          {levels.includes("custom") ? " · custom" : ""}
        </span>
      </button>
      {expanded ? (
        <div className="bg-[#fafafa] pl-[18px]">
          {sectionChunks(group.rows).map((chunk) => {
            const rows = chunk.rows.map((row) => (
              <AccessRowView
                key={row.key}
                row={row}
                notActive={false}
                items={items}
                staffOnly={staffOnly}
                ownItems={ownItems}
                expanded={open.has(row.key)}
                onToggle={() => onToggle(row.key)}
                onItems={onItems}
              />
            ));
            if (!chunk.section) return rows;
            // HR 四行（2026-12-15 preview 4XLq5tPzccajbdWGLqxiQZ）：「Human Resource」小标题 + 左边一道灰线。
            return (
              <div
                key={`section:${chunk.section}`}
                data-access-section={chunk.section}
              >
                <div className="border-t border-[#f3f4f6] px-3 pt-2 pb-0.5 text-[12px] font-semibold text-[#6b7280]">
                  {chunk.section}
                </div>
                <div className="mb-1 ml-3 border-l-[3px] border-[#e5e7eb] pl-3.5">
                  {rows}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/** 连续同一小标题的行放一起（没有小标题的每行照旧）。 */
function sectionChunks(
  rows: AccessRow[],
): { section: string | undefined; rows: AccessRow[] }[] {
  const out: { section: string | undefined; rows: AccessRow[] }[] = [];
  for (const row of rows) {
    const last = out[out.length - 1];
    if (row.section && last?.section === row.section) last.rows.push(row);
    else out.push({ section: row.section, rows: [row] });
  }
  return out;
}

/** HR › Working Record 行下「Now: …」用的页面开关档位名。 */
const SWITCH_LABEL: Record<Visibility, string> = {
  staff: "everyone",
  admin: "admins and Super Admin",
  super_admin_only: "Super Admin only",
};

/** 跳到另一行（Staff Schedule）并闪一下（preview：点「Staff Schedule › Read & edit ↑」）。 */
function flashAccessRow(key: string) {
  const el = document.querySelector<HTMLElement>(
    `[data-access-row="${CSS.escape(key)}"]`,
  );
  if (!el) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
  el.dataset.flash = "1";
  if (!reduce) {
    el.animate(
      [
        { backgroundColor: "#fef9c3" },
        { backgroundColor: "#fef9c3", offset: 0.4 },
        { backgroundColor: "transparent" },
      ],
      { duration: 1200 },
    );
  }
}

function SwitchNote() {
  const vis = usePageVisibility();
  return (
    <p
      data-access-switch-note="hr_working_record"
      className="col-span-full m-0 text-[12px] text-[#4b5563]"
    >
      Also needs the Working Record page switch. Now:{" "}
      {SWITCH_LABEL[vis.visibilityOf("hr_working_record")]}.
    </p>
  );
}

function AccessRowView({
  row,
  notActive,
  items,
  staffOnly,
  ownItems,
  expanded,
  onToggle,
  onItems,
}: {
  row: AccessRow;
  notActive: boolean;
  items: Set<string>;
  /** partner 时 = 只给内部员工的发送项（档位不含、灰字 Internal staff only）；员工为 undefined。 */
  staffOnly?: ReadonlySet<string>;
  /** admin 自己有的勾（Qd）：选了会加上 / 拿掉自己没有的项的档位灰掉。 */
  ownItems?: ReadonlySet<string>;
  expanded: boolean;
  onToggle: () => void;
  onItems: (items: Set<string>) => void;
}) {
  const level = levelOf(row, items, staffOnly);
  const names = useItemNames();
  const have = row.all.filter((c) => items.has(c));
  const send = staffOnlyIn(row, staffOnly);
  const sendTicked = send.filter((c) => items.has(c));
  const editLocked = editLockedFor(row, staffOnly);
  const adminOnlyOk = useContext(AdminOnlyOkContext);
  const adminOnlyLocked = !!row.adminOnly && !adminOnlyOk;
  const extra = row.all.filter(
    (c) => !row.read.includes(c) && !send.includes(c),
  );
  const notes = row.all.filter((c) => ITEM_NOTES[c]).map((c) => ITEM_NOTES[c]);
  return (
    <div
      data-access-row={row.key}
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-1.5 border-t border-[#f3f4f6] px-3 py-2 first:border-t-0 max-sm:grid-cols-1"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-[13.5px] font-semibold">
        {row.label}
        {notActive ? NOT_ACTIVE_TAG : null}
        {adminOnlyLocked ? (
          <span
            data-admin-only={row.key}
            className="rounded-[6px] border border-dashed border-[#cbd5e1] bg-[#f3f4f6] px-[7px] py-px text-[11px] font-semibold text-[#6b7280]"
          >
            Admin only
          </span>
        ) : null}
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          className="cursor-pointer border-0 bg-transparent p-0 text-[12px] font-normal text-[#9ca3af]"
        >
          {expanded ? "▾ hide" : "▸ what's included"}
        </button>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 max-sm:justify-start">
        {level === "custom" ? (
          <span
            title={names(have)}
            className="rounded-[6px] border border-[#fcd34d] bg-[#fef3c7] px-[7px] py-px text-[11.5px] font-semibold whitespace-nowrap text-[#92400e]"
          >
            Custom: {have.length} of {row.all.length}
          </span>
        ) : null}
        <div
          role="group"
          aria-label={`${row.label} access`}
          className="inline-flex shrink-0 overflow-hidden rounded-[8px] border border-[#d1d5db]"
        >
          {LEVEL_OPTIONS[row.kind].map((option) => {
            const on = level === option.level;
            // partner：只剩「看」的行没有 Read & edit / Full access（Q1 A）。
            const locked =
              (editLocked && option.level === "edit") ||
              (adminOnlyLocked && option.level !== "none" && !on);
            // Qd：选它会加上或拿掉 admin 自己没有的项 ⇒ 灰掉（后端也 400）。
            const beyondOwn =
              !on &&
              !!ownItems &&
              (() => {
                const next = withLevel(row, option.level, items, staffOnly);
                return row.all.some(
                  (c) => next.has(c) !== items.has(c) && !ownItems.has(c),
                );
              })();
            return (
              <button
                key={option.level}
                type="button"
                aria-pressed={on}
                disabled={locked || beyondOwn}
                data-beyond-own={beyondOwn || undefined}
                title={
                  locked && adminOnlyLocked
                    ? "Only Admin accounts can be given Payroll."
                    : locked
                      ? "Internal staff only"
                      : beyondOwn
                        ? "You don't have all of these permissions yourself. Only a Super Admin can change this."
                        : undefined
                }
                onClick={() =>
                  onItems(withLevel(row, option.level, items, staffOnly))
                }
                className={cn(
                  SEG_CLASS,
                  "disabled:cursor-not-allowed disabled:bg-[#f8f9fa] disabled:text-[#c0c4cc]",
                  on &&
                    (option.level === "none"
                      ? SEG_NONE_ON_CLASS
                      : SEG_ON_CLASS),
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>
      {adminOnlyLocked ? (
        <p className="col-span-full m-0 text-[12px] text-[#4b5563]">
          Only Admin accounts can be given Payroll.
        </p>
      ) : null}
      {send.length ? (
        <p
          data-staff-only={row.key}
          className="col-span-full m-0 flex flex-wrap items-center gap-1.5 text-[12px] text-[#4b5563]"
        >
          <span className="inline-flex items-center gap-1 rounded-[6px] border border-dashed border-[#cbd5e1] bg-[#f3f4f6] px-[7px] py-px text-[11px] font-semibold whitespace-nowrap text-[#6b7280]">
            <svg viewBox="0 0 10 10" aria-hidden className="size-2.5">
              <rect
                x="1.5"
                y="4.5"
                width="7"
                height="5"
                rx="1"
                fill="currentColor"
              />
              <path
                d="M3 4.5V3a2 2 0 0 1 4 0v1.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.2"
              />
            </svg>
            Internal staff only
          </span>
          {names(send)}
          {editLocked
            ? " — partners can only look at this page"
            : " — not included in Read & edit for partners"}
        </p>
      ) : null}
      {sendTicked.length ? (
        <p
          data-send-ticked={row.key}
          className="col-span-full m-0 rounded-[8px] border border-[#fcd34d] bg-[#fef3c7] px-2.5 py-1.5 text-[12px] text-[#92400e]"
        >
          {names(sendTicked)} {sendTicked.length === 1 ? "is" : "are"} ticked,
          but partners can&apos;t send. It will be removed when you save.
        </p>
      ) : null}
      {row.editFrom ? (
        // HR › Schedule 的改 = Staff Schedule › Read & edit（schedule.edit）：这里只显示，不改（同一个勾不放两处）。
        <p
          data-access-edit-from={row.key}
          className="col-span-full m-0 text-[12px] text-[#4b5563]"
        >
          Edit:{" "}
          <span
            data-edit-from-state
            className={cn(
              "font-semibold",
              items.has(row.editFrom.code)
                ? "text-[#166534]"
                : "text-[#6b7280]",
            )}
          >
            {items.has(row.editFrom.code) ? "Yes" : "No"}
          </span>{" "}
          · comes from{" "}
          <button
            type="button"
            data-edit-from-link
            onClick={() => flashAccessRow(row.editFrom!.rowKey)}
            className="cursor-pointer border-0 bg-transparent p-0 text-[12px] text-[#2563eb]"
          >
            {row.editFrom.rowLabel} › Read &amp; edit ↑
          </button>{" "}
          ({row.editFrom.itemLabel})
        </p>
      ) : null}
      {row.needsSwitch ? <SwitchNote /> : null}
      {ACCESS_NOTES[row.key] ? (
        <p className="col-span-full m-0 text-[12px] text-[#92400e]">
          {ACCESS_NOTES[row.key]}
        </p>
      ) : null}
      {expanded ? (
        <p className="col-span-full m-0 text-[12px] leading-[1.6] text-[#4b5563]">
          {row.kind === "on-off" ? (
            <>
              <b className="text-[#1a1a1a]">Full access:</b> {names(row.all)}
            </>
          ) : row.kind === "read-only" ? (
            <>
              <b className="text-[#1a1a1a]">Read only:</b> {names(row.read)}
            </>
          ) : (
            <>
              <b className="text-[#1a1a1a]">Read only:</b> {names(row.read)}
              {extra.length || !send.length ? (
                <>
                  <br />
                  <b className="text-[#1a1a1a]">Read &amp; edit</b> adds:{" "}
                  {names(extra)}
                </>
              ) : null}
            </>
          )}
          {send.length ? (
            <>
              <br />
              <s className="text-[#9ca3af]">{names(send)}</s> — internal staff
              only
            </>
          ) : null}
          {level === "custom" ? (
            <>
              <br />
              <b className="text-[#1a1a1a]">Now:</b> {names(have)}
            </>
          ) : null}
          {notes.map((n) => (
            <span key={n} className="block text-[#9ca3af]">
              {n}
            </span>
          ))}
        </p>
      ) : null}
    </div>
  );
}
