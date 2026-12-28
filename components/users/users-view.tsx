"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type {
  ActionFailure,
  ActionResult,
} from "@/components/ui/action-result";
import {
  ActionLogPanel,
  type ActionVerb,
} from "@/components/action-log/action-log-panel";
import { CenteredPage } from "@/components/ui/centered-page";
import { BulkImportButton } from "@/components/ui/bulk-import";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorBanner, Panel } from "@/components/ui/panel";
import { PhoneMore, usePhoneInfo } from "@/components/ui/phone";
import { AddPersonDialog } from "@/components/team-permissions/add-person-dialog";
import {
  buildAccessGroups,
  summarize,
  type AccessSummary,
} from "@/components/team-permissions/access";
import { homeLabel } from "@/components/team-permissions/config";
import { ContactDutiesDialog } from "@/components/team-permissions/contact-duties-dialog";
import {
  MemberFormDialog,
  type MemberFormMode,
} from "@/components/team-permissions/member-form-dialog";
import { fetchActionLog } from "@/lib/action-log";
import { describeError, isStatus } from "@/lib/api-errors";
import { fetchCurrentUser } from "@/lib/auth-api";
import { copyText } from "@/lib/clipboard";
import { buildLegacyLoginRedirectUrl } from "@/lib/safe-redirect";
import {
  fetchTeamCatalog,
  fetchTeamMember,
  fetchTeamMembers,
  saveContactDuties,
} from "@/lib/team-permissions-api";
import { fetchMyPermissions, usePermissions } from "@/lib/staff-permissions";
import { fetchTeams } from "@/lib/teams-api";
import { fetchUserPref, saveUserPref } from "@/lib/user-prefs-api";
import {
  buildInviteUrl,
  buildResetUrl,
  changeUserRole,
  createInvite,
  createResetLink,
  deactivateUser,
  deleteUser,
  fetchUsers,
  reactivateUser,
  updateDisplayName,
  updateUserTeams,
} from "@/lib/users-api";
import { cn } from "@/lib/utils";
import type {
  AdminUser,
  AssignableRole,
  FieldRolesResult,
  Team,
  TeamCatalog,
  TeamMember,
  TeamMemberContact,
  TeamMemberDetail,
  TeamMemberUser,
} from "@/types";

import { AlsoWorksAsDialog } from "./also-works-as-dialog";
import { EditContactDialog } from "./edit-contact-dialog";
import { AssignTeamsDialog } from "./assign-teams-dialog";
import {
  assignableRolesFor,
  describeRoleChange,
  displayNameOf,
  FIELD_ROLES,
  isPartner,
  isPending,
  normalizeRole,
  supportsSupervisor,
} from "./config";
import {
  type TeamColumn,
  type TeamLayout,
  defaultTeamLayout,
  normalizeTeamLayout,
  parseTeamLayout,
} from "./layout";
import { DeletePersonDialog } from "./delete-person-dialog";
import { DisplayNameDialog } from "./display-name-dialog";
import { InviteDialog, type InviteOutcome } from "./invite-dialog";
import { ResetLinkDialog, type ResetOutcome } from "./reset-link-dialog";
import { RoleLegend } from "./role-legend";
import { TeamImportPanel } from "./team-import-panel";
import { ReportingLinesPanel } from "./reporting-lines-panel";
import { UsersTable, type RowExtras } from "./users-table";
import { SelectMenu } from "@/components/ui/select-menu";

/** Super Admin 才读的 /api/team 那一份（权限、职责、首页、部门邮箱）。 */
interface TeamData {
  catalog: TeamCatalog;
  members: TeamMember[];
  /** 各人的完整勾选：列表只给条数，Access 列要按档位算。没拿到的人不在里面。 */
  details: ReadonlyMap<number, TeamMemberDetail>;
}

type ViewState =
  | { kind: "loading" }
  | { kind: "forbidden" }
  | { kind: "error"; message: string }
  | {
      kind: "ready";
      users: AdminUser[];
      /** null = 读不了团队（403：admin 没勾 settings.users，后端 G177 P3）；页面照常，Teams 列写「—」。 */
      teams: Team[] | null;
      /** Super Admin：能改角色、能看 / 改权限、能彻底删除账号。 */
      isSuperAdmin: boolean;
      /** 后端已经认 supervisor（`/api/me` 带 `is_supervisor`）。 */
      withSupervisor: boolean;
      /** 权限那一份（Super Admin；admin 等 G212 B6）；读不到时为 null，原因在 teamError（名单照常）。 */
      team: TeamData | null;
      teamError: string | null;
      /** admin 自己有的勾（Qd：Edit 框里自己没有的项灰掉）；Super Admin / 读不到 = null（不灰）。 */
      ownItems: ReadonlySet<string> | null;
    };

type DialogState =
  | { kind: "invite"; existingUrl?: string }
  /** Super Admin 点 Add person：开那张能勾权限的表。 */
  | { kind: "add-person" }
  | { kind: "edit-name"; user: AdminUser }
  | { kind: "teams"; user: AdminUser }
  | { kind: "role"; user: AdminUser; role: AssignableRole }
  | { kind: "deactivate"; user: AdminUser }
  | { kind: "reset"; user: AdminUser }
  /** 取消待接受的邀请（行上的 🗑）。 */
  | { kind: "delete"; user: AdminUser }
  | { kind: "member"; mode: MemberFormMode }
  | { kind: "contact"; contact: TeamMemberContact }
  /** Edit 框最下面的 Delete 点了：小确认框；Cancel 回到 Edit 框。 */
  | { kind: "delete-person"; user: AdminUser; member: TeamMemberUser }
  /** G397 Role 列下「Also works as…」（只给 Super Admin）。按 id 找人，存好后行上的小标跟着变。 */
  | { kind: "also"; userId: number }
  | { kind: "edit-contact"; userId: number }
  | null;

const LAYOUT_PREF = "team_list_layout";
/** 本机缓存：先用它马上画表，账号里的到了再覆盖（同 HR 页）。 */
const LAYOUT_CACHE = "npe.team_list_layout";

function readCachedLayout(): TeamLayout | null {
  try {
    return parseTeamLayout(window.localStorage.getItem(LAYOUT_CACHE));
  } catch {
    return null;
  }
}

function writeCachedLayout(layout: TeamLayout) {
  try {
    window.localStorage.setItem(LAYOUT_CACHE, JSON.stringify(layout));
  } catch {
    // 无痕窗口等存不了就算了，只是下次不记得。
  }
}

/** 「Show」下拉：只看某一类（人多了好找）。 */
type ShowFilter = "all" | "active" | "pending" | "inactive" | "partners";
const SHOW_OPTIONS: readonly { value: ShowFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "pending", label: "Pending invites" },
  { value: "inactive", label: "Inactive" },
  { value: "partners", label: "Partners" },
];

/** 一次最多同时请求几个人的详情（约 28 个账号）。 */
const DETAIL_CONCURRENCY = 6;

async function fetchDetails(members: TeamMember[], signal?: AbortSignal) {
  const ids = members
    .filter((m) => m.kind === "user" && !m.is_superadmin)
    .map((m) => m.id);
  const details = new Map<number, TeamMemberDetail>();
  let next = 0;
  async function worker() {
    while (next < ids.length) {
      const id = ids[next++];
      try {
        details.set(id, await fetchTeamMember(id, signal));
      } catch (error) {
        // 401 要整份处理；单个人拿不到（admin 看范围外的人 403 / 404）只让那一行的 Access 写「—」。
        // 整个接口不让用的话，名单那一步就已经 403 了，到不了这里。
        if (isStatus(error, 401) || signal?.aborted) {
          throw error;
        }
      }
    }
  }
  await Promise.all(Array.from({ length: DETAIL_CONCURRENCY }, worker));
  return details;
}

async function fetchTeamData(signal?: AbortSignal): Promise<TeamData> {
  const [catalog, members] = await Promise.all([
    fetchTeamCatalog(signal),
    fetchTeamMembers(signal),
  ]);
  const details = await fetchDetails(members, signal);
  return { catalog, members, details };
}

/**
 * G212 B5 / B6：名单改用 /api/team/members（admin 和 Super Admin 一起；admin 拿到的已经去掉了 Super Admin 行和部门邮箱行）。
 * 那边带了 role（B5）才换；否则（后端还旧）照旧用 /api/users。司机 / 导游一律从 /api/users 补。
 */
export function rosterOf(
  users: AdminUser[],
  members: readonly TeamMember[] | null,
  /** Super Admin 才带 Stay signed in（列表灰字只给 Super Admin，preview 第 2 节）。 */
  showStay = false,
): AdminUser[] {
  const memberUsers = (members ?? []).filter(
    (m): m is TeamMemberUser => m.kind === "user",
  );
  if (!memberUsers.length || memberUsers.some((m) => m.role === undefined)) {
    return users;
  }
  const fromMembers: AdminUser[] = memberUsers.map((m) => ({
    id: m.id,
    username: m.username,
    display_name: m.display_name,
    initials: m.initials ?? null,
    role: m.role ?? "staff",
    is_active: m.is_active ?? m.can_login,
    invite_used: !m.pending_invite,
    invite_token: m.invite_token ?? null,
    created_by: m.created_by ?? null,
    created_at: m.created_at ?? null,
    team_ids: m.team_ids,
    is_self: m.is_self ?? false,
    can_edit: m.can_edit,
    edit_block_reason: m.edit_block_reason ?? null,
    // G397：后端没带就不放（页面按「有没有这个字段」决定出不出小标 / 链接）。
    ...(m.field_roles !== undefined
      ? { field_roles: m.field_roles, hr_profile: m.hr_profile ?? null }
      : {}),
    ...(m.operator_label !== undefined
      ? { operator_label: m.operator_label }
      : {}),
    ...(showStay && m.stay_signed_in ? { stay_signed_in: true } : {}),
  }));
  const ids = new Set(fromMembers.map((u) => u.id));
  const field = users.filter(
    // 司机 / 导游账号不在 /api/team/members 里（后端 PERM_ROLES），从 /api/users 补进来照旧显示（2c 定 A）。
    (u) => FIELD_ROLES.includes(normalizeRole(u.role)) && !ids.has(u.id),
  );
  // 照 /api/users 原来的顺序排（两边都按 id）。
  return [...fromMembers, ...field].sort((a, b) => a.id - b.id);
}

/**
 * 用户和团队一起拉：团队列用团队名和颜色显示。团队那条 403（后端 G177 P3 起挂 settings.users，
 * admin 没勾这一项就读不了）时不算整页失败：teams 为 null，其余照常；401 等别的错照旧往外抛。
 * 权限那一份（/api/team/*）：Super Admin 一直能读；admin 等 G212 B6 上线才能读（之前 403 ⇒ 照旧只读 /api/users，不报错）。
 * 它出错（401 除外）只在表上方写一句，名单和 Users 的操作照常。
 * admin 还读自己有哪些勾（Qd：自己没有的项灰掉），读不到 = 不灰（后端照样 400）。
 */
async function fetchPage(isSuperAdmin: boolean, signal?: AbortSignal) {
  const [users, teams, team, mine] = await Promise.all([
    fetchUsers(signal),
    fetchTeams(signal).catch((error: unknown) => {
      if (isStatus(error, 403)) return null;
      throw error;
    }),
    fetchTeamData(signal).then(
      (data) => ({ data, error: null }),
      (error: unknown) => {
        if (isStatus(error, 401) || signal?.aborted) throw error;
        // admin 碰到旧后端（403 / 404）：照以前只读 /api/users，不报错。
        if (!isSuperAdmin && (isStatus(error, 403) || isStatus(error, 404)))
          return { data: null, error: null };
        return { data: null, error: describeError(error) };
      },
    ),
    isSuperAdmin
      ? Promise.resolve(null)
      : fetchMyPermissions(signal).then(
          (r) => new Set(r.permissions.map((p) => p.code)),
          (error: unknown) => {
            if (isStatus(error, 401) || signal?.aborted) throw error;
            return null;
          },
        ),
  ]);
  return {
    users: rosterOf(users, team.data?.members ?? null, isSuperAdmin),
    teams,
    team: team.data,
    teamError: team.error,
    ownItems: mine as ReadonlySet<string> | null,
  };
}

/**
 * Settings › Team：原来的 Users 和 Team 两页并成一页（Annie 2026-10-28：「现在user和team的页面根本就是重复的」，
 * preview https://claude.ai/artifact/QpiQpo6x2b82CxAw86W9zq v3「动手」）。
 * - 名单一律从 /api/users 读（Users 的角色、状态、邀请人、加入日期和操作）；Super Admin 再把 /api/team 的
 *   Access / 职责 / 首页 / Edit 和部门邮箱并进来。
 * - admin 能做的照原来 Users 页；看不到 Super Admin 的行（Annie Qa「看不到」）。
 *   Access 这几列等后端按层级开放再给 admin（第二步）。
 * - 彻底删除账号只给 Super Admin，在 Edit 框最下面。
 */
export function TeamView() {
  const [view, setView] = useState<ViewState>({ kind: "loading" });
  const [dialog, setDialog] = useState<DialogState>(null);
  /**
   * 这次改过、邀请链接已被后端换新的待注册行（G212 SA-8，Annie 2026-11-05 选 A）：行下面出灰字提醒重新发。
   * 点那一行的 Copy Link 就去掉；只存在页面上，离开 / 刷新页面不留。
   */
  const [renewedInvites, setRenewedInvites] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const markRenewed = useCallback((id: number, renewed: boolean) => {
    setRenewedInvites((prev) => {
      if (prev.has(id) === renewed) return prev;
      const next = new Set(prev);
      if (renewed) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  // 不弹框的操作（恢复账号）出错时显示在列表上方。
  const [actionError, setActionError] = useState<string | null>(null);
  // 删除 / 停用成功后的一句绿字。
  const [notice, setNotice] = useState<string | null>(null);
  // 手机上页头那句灰字收进标题后的「i」（Annie 2026-11-01 手机版规则）。
  const headInfo = usePhoneInfo("About this page");
  const [busyUserId, setBusyUserId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [show, setShow] = useState<ShowFilter>("all");
  // 递增即重新校验身份并拉取列表（首次加载、Retry）。
  const [reloadKey, setReloadKey] = useState(0);
  // Columns（10-28 合并 preview v3「动手」那批，等后端白名单的那一项）：拖表头换顺序、拖边改宽，存进账号的 team_list_layout。
  // partner 不出（后端 PUT 对 partner 403）。
  const partnerView = usePermissions().partnerView;
  const [layout, setLayout] = useState<TeamLayout>(defaultTeamLayout);
  /** 账号里存不了（后端还没认 team_list_layout，404）时只存在本机。 */
  const [layoutScope, setLayoutScope] = useState<"account" | "browser">(
    "account",
  );
  // 递增即让开着的 Action Log 重拉第一页（停用 / 改角色 / 重置链接等成功之后，新的那条马上出来）。
  const [logVersion, setLogVersion] = useState(0);
  // ⬆ Import 那一块展开着（只给 Super Admin）。
  const [importOpen, setImportOpen] = useState(false);

  const redirectingRef = useRef(false);

  // 与 teams 页一致：401 跳旧后台登录页，next 带上当前页面完整 URL。
  const redirectToLogin = useCallback(() => {
    if (!redirectingRef.current) {
      redirectingRef.current = true;
      window.location.href = buildLegacyLoginRedirectUrl(window.location.href);
    }
  }, []);

  /** 列表 / 身份请求失败时更新页面状态；401 跳登录，403 显示无权限。 */
  const applyLoadError = useCallback(
    (error: unknown) => {
      if (isStatus(error, 401)) {
        redirectToLogin();
      } else if (isStatus(error, 403)) {
        setView({ kind: "forbidden" });
      } else {
        setView({ kind: "error", message: describeError(error) });
      }
    },
    [redirectToLogin],
  );

  // 列布局：本机缓存先画，账号里的到了再覆盖；没存过（null）或读不到就保持本机的。
  useEffect(() => {
    if (partnerView) return;
    const cached = readCachedLayout();
    if (cached) setLayout(cached);
    const controller = new AbortController();
    fetchUserPref(LAYOUT_PREF, controller.signal)
      .then((text) => {
        const remote = parseTeamLayout(text);
        if (remote) {
          setLayout(remote);
          writeCachedLayout(remote);
        }
      })
      .catch((error: unknown) => {
        if (isStatus(error, 404)) setLayoutScope("browser");
      });
    return () => controller.abort();
  }, [partnerView]);

  function changeLayout(next: TeamLayout) {
    const normalized = normalizeTeamLayout(next);
    setLayout(normalized);
    writeCachedLayout(normalized);
    saveUserPref(LAYOUT_PREF, JSON.stringify(normalized)).catch(
      (error: unknown) => {
        if (isStatus(error, 404)) setLayoutScope("browser");
      },
    );
  }

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setView({ kind: "loading" });

    (async () => {
      try {
        const me = await fetchCurrentUser(signal);
        if (signal.aborted) {
          return;
        }
        // staff 不去拉列表（后端也会 403）。
        if (!me.is_admin) {
          setView({ kind: "forbidden" });
          return;
        }
        const data = await fetchPage(me.is_superadmin, signal);
        if (!signal.aborted) {
          setView({
            kind: "ready",
            ...data,
            isSuperAdmin: me.is_superadmin,
            withSupervisor: supportsSupervisor(me),
          });
        }
      } catch (error) {
        if (!signal.aborted) {
          applyLoadError(error);
        }
      }
    })();

    return () => controller.abort();
  }, [reloadKey, applyLoadError]);

  const isSuperAdmin = view.kind === "ready" && view.isSuperAdmin;

  /** 操作成功后重新拉列表，不切回整页 Loading，避免列表闪一下。返回新名单（读不到 = null）。 */
  const refreshList = useCallback(async (): Promise<AdminUser[] | null> => {
    // 调到这里的都是刚做成的操作：日志里已经有新的一条。
    setLogVersion((v) => v + 1);
    try {
      const data = await fetchPage(isSuperAdmin);
      setView((prev) => (prev.kind === "ready" ? { ...prev, ...data } : prev));
      return data.users;
    } catch (error) {
      applyLoadError(error);
      return null;
    }
  }, [isSuperAdmin, applyLoadError]);

  /**
   * 邀请链接刚被换新（G212 SA-8）：重读名单拿新令牌。重读还没回来时点 Copy Link 先等它，免得复制到已作废的旧链接。
   */
  const renewWaitRef = useRef(new Map<number, Promise<string | null>>());
  const refreshAfterSave = useCallback(
    (id: number, renewed: boolean) => {
      const reload = refreshList();
      if (!renewed) return;
      const token = reload.then(
        (users) => users?.find((u) => u.id === id)?.invite_token ?? null,
      );
      renewWaitRef.current.set(id, token);
      void token.finally(() => {
        if (renewWaitRef.current.get(id) === token)
          renewWaitRef.current.delete(id);
      });
      markRenewed(id, true);
    },
    [refreshList, markRenewed],
  );

  const toActionError = useCallback(
    (error: unknown): ActionFailure => {
      if (isStatus(error, 401)) {
        redirectToLogin();
        return { status: "redirecting" };
      }
      return { status: "error", message: describeError(error) };
    },
    [redirectToLogin],
  );

  /** 弹窗里的操作：成功关弹窗并刷新列表，失败把原因留在弹窗里。 */
  async function runDialogAction(
    action: () => Promise<unknown>,
    done?: string,
  ): Promise<ActionResult> {
    try {
      await action();
    } catch (error) {
      return toActionError(error);
    }
    setDialog(null);
    setNotice(done ?? null);
    void refreshList();
    return { status: "ok" };
  }

  async function handleGenerateInvite(): Promise<InviteOutcome> {
    let token: string;
    try {
      ({ invite_token: token } = await createInvite());
    } catch (error) {
      return toActionError(error);
    }
    // 新的待注册行立即出现在列表里；弹窗保持打开，显示链接。
    void refreshList();
    return { status: "ok", url: buildInviteUrl(token) };
  }

  async function handleCreateResetLink(user: AdminUser): Promise<ResetOutcome> {
    try {
      const { reset_token: token } = await createResetLink(user.id);
      setLogVersion((v) => v + 1);
      return { status: "ok", url: buildResetUrl(token) };
    } catch (error) {
      return toActionError(error);
    }
  }

  async function handleCopyLink(user: AdminUser): Promise<boolean> {
    if (!user.invite_token) {
      return false;
    }
    // 刚换新、名单还在重读：等新令牌（拿不到就用手上的）。
    const wait = renewWaitRef.current.get(user.id);
    const token = (wait ? await wait : null) ?? user.invite_token;
    // 拿到的就是新链接：灰字提醒完成任务，去掉。
    markRenewed(user.id, false);
    const url = buildInviteUrl(token);
    if (await copyText(url)) {
      return true;
    }
    // 复制不了（非 https、浏览器拒绝）：弹窗显示链接，让用户手动复制。
    setDialog({ kind: "invite", existingUrl: url });
    return false;
  }

  async function handleReactivate(user: AdminUser) {
    if (busyUserId !== null) {
      return;
    }
    setActionError(null);
    setBusyUserId(user.id);
    try {
      await reactivateUser(user.id);
      await refreshList();
    } catch (error) {
      const result = toActionError(error);
      if (result.status === "error") {
        setActionError(
          `Failed to reactivate ${displayNameOf(user)}: ${result.message}`,
        );
      }
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleContactDuties(
    contact: TeamMemberContact,
    duties: string[],
  ): Promise<ActionResult> {
    return runDialogAction(() => saveContactDuties(contact.id, duties));
  }

  const closeDialog = useCallback(() => setDialog(null), []);

  /** G397 存好了：只换这一行的小标（名单和 /api/team 那份一起改），不重读整页；Action Log 多一条。 */
  const handleFieldRolesSaved = useCallback(
    (id: number, result: FieldRolesResult) => {
      const patch = {
        field_roles: result.field_roles,
        hr_profile: result.hr_profile,
      };
      setView((prev) =>
        prev.kind === "ready"
          ? {
              ...prev,
              users: prev.users.map((u) =>
                u.id === id ? { ...u, ...patch } : u,
              ),
              team: prev.team && {
                ...prev.team,
                members: prev.team.members.map((m) =>
                  m.kind === "user" && m.id === id ? { ...m, ...patch } : m,
                ),
              },
            }
          : prev,
      );
      setLogVersion((v) => v + 1);
    },
    [],
  );

  const teamsById = useMemo(
    () =>
      new Map(
        view.kind === "ready" && view.teams
          ? view.teams.map((team) => [team.id, team])
          : [],
      ),
    [view],
  );

  const viewerIsSuperAdmin = view.kind === "ready" && view.isSuperAdmin;

  /** 权限那一份按 id 查：档位合计、Team 那边的人、职责名。 */
  const lookups = useMemo(() => {
    if (view.kind !== "ready" || !view.team) {
      return null;
    }
    const { catalog, members, details } = view.team;
    const groups = buildAccessGroups(catalog.modules);
    const summaries = new Map<number, AccessSummary>();
    for (const [id, detail] of details) {
      summaries.set(id, summarize(groups, new Set(detail.items)));
    }
    const memberUsers = members.filter(
      (m): m is TeamMemberUser => m.kind === "user",
    );
    return {
      summaries,
      memberUsers,
      membersById: new Map(memberUsers.map((m) => [m.id, m])),
      contacts: members.filter(
        (m): m is TeamMemberContact => m.kind === "dept_contact",
      ),
      dutiesByCode: new Map(catalog.duties.map((d) => [d.code, d])),
    };
  }, [view]);

  const dutyNames = useCallback(
    (codes: string[]) =>
      codes.length && lookups
        ? codes
            .map((c) => lookups.dutiesByCode.get(c)?.display_name ?? c)
            .join(", ")
        : null,
    [lookups],
  );

  const extras = useMemo(() => {
    if (!lookups) {
      return undefined;
    }
    const map = new Map<number, RowExtras>();
    for (const m of lookups.memberUsers) {
      const summary = lookups.summaries.get(m.id);
      map.set(m.id, {
        access: m.is_superadmin ? (
          "All modules"
        ) : summary ? (
          // 计数用普通文字（不是胶囊、不用蓝色，Annie 2026-10-11）。
          <>
            {summary.modules} modules
            {summary.readOnly ? (
              <span className="block text-[12px] text-[#9ca3af]">
                {summary.readOnly} read only
              </span>
            ) : null}
            {/* 迁移后的勾选和档位对不上的（原样保留），琥珀色提示。 */}
            {summary.custom ? (
              <span className="mt-0.5 inline-block rounded-[6px] border border-[#fcd34d] bg-[#fef3c7] px-[7px] py-px text-[11.5px] font-semibold text-[#92400e]">
                {summary.custom} custom
              </span>
            ) : null}
          </>
        ) : null,
        duties: dutyNames(m.duties),
        // partner 不选首页（首页固定是 partner 首页，Annie 2026-10-27 Q7 A），格子空着；列表没带就留空。
        home:
          m.home_path === undefined ||
          (!m.is_superadmin &&
            (m.account_type === "partner" || m.account_type === "white_label"))
            ? null
            : homeLabel(m.home_path),
        email: m.email,
        inviteRenewed: renewedInvites.has(m.id),
        noEmail: m.duties.length > 0 && !m.email?.trim(),
        // G212 B6 / B7：照后端的 can_edit 出 Edit（不自己另算）；后端还没带时照以前：Super Admin 对非 Super Admin 的人。
        onEdit: (
          m.can_edit === undefined
            ? viewerIsSuperAdmin && !m.is_superadmin
            : m.can_edit
        )
          ? () =>
              setDialog({ kind: "member", mode: { kind: "edit", member: m } })
          : undefined,
        // G397：只给 Super Admin；不跟 can_edit 走（Super Admin 那一行、给自己也能设，7e 核过：接口只挂 require_superadmin）。
        // 行上再按 hasFieldExtras 判断（后端带了 field_roles、不是外勤 / partner / 待注册）。
        // G435：Super Admin 那几行 can_edit 恒 false，后端另给 can_edit_contact（只有账号主人是 true）⇒ 出「Edit contact」。
        // 表格只在这一行没有 Edit 键时才出它。
        onEditContact:
          m.can_edit_contact === true
            ? () => setDialog({ kind: "edit-contact", userId: m.id })
            : undefined,
        onAlsoWorksAs: viewerIsSuperAdmin
          ? () => setDialog({ kind: "also", userId: m.id })
          : undefined,
      });
    }
    return map;
  }, [lookups, dutyNames, viewerIsSuperAdmin, renewedInvites]);

  /** admin 看不到 Super Admin 的行（Annie Qa）；再按搜索框和 Show 筛。 */
  const visibleUsers = useMemo(() => {
    if (view.kind !== "ready") {
      return [];
    }
    const q = search.trim().toLowerCase();
    return view.users.filter((u) => {
      if (!view.isSuperAdmin && normalizeRole(u.role) === "superadmin") {
        return false;
      }
      const pending = isPending(u);
      if (show === "active" && (pending || !u.is_active)) return false;
      if (show === "pending" && !pending) return false;
      if (show === "inactive" && (pending || u.is_active)) return false;
      if (show === "partners" && !isPartner(u)) return false;
      if (!q) return true;
      const email = extras?.get(u.id)?.email ?? "";
      return [pending ? "" : displayNameOf(u), pending ? "" : u.username, email]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [view, search, show, extras]);

  const visibleContacts = useMemo(() => {
    // 部门邮箱只给 Super Admin（Q9；admin 的 members 里本来就没有）。
    if (
      !lookups ||
      !viewerIsSuperAdmin ||
      (show !== "all" && show !== "active")
    ) {
      return [];
    }
    const q = search.trim().toLowerCase();
    return lookups.contacts.filter(
      (c) => !q || `${c.name} ${c.email}`.toLowerCase().includes(q),
    );
  }, [lookups, search, show, viewerIsSuperAdmin]);

  const counts = useMemo(() => {
    if (view.kind !== "ready") {
      return null;
    }
    const list = view.users.filter(
      (u) => view.isSuperAdmin || normalizeRole(u.role) !== "superadmin",
    );
    const pending = list.filter(isPending).length;
    const inactive = list.filter((u) => !isPending(u) && !u.is_active).length;
    return {
      people: list.length - pending,
      pending,
      inactive,
      mailboxes: lookups?.contacts.length ?? 0,
    };
  }, [view, lookups]);

  const usersById = useMemo(
    () =>
      new Map(view.kind === "ready" ? view.users.map((u) => [u.id, u]) : []),
    [view],
  );

  return (
    <main className="text-stone-800 night:text-white/90">
      <CenteredPage className="flex flex-col py-7 max-lg:px-8 max-sm:px-0 max-sm:py-1">
        <header className="mb-7 flex flex-wrap items-center justify-between gap-3 max-sm:mb-3">
          <div>
            {/* 旧页面标题是 #1a1a2e，放在深色底上看不见；按深色底换成旧后台的浅色字。 */}
            <h1 className="m-0 text-[22px] font-bold text-[#f8fafc] max-sm:text-[19px]">
              Team
              {headInfo.button}
            </h1>
            <p
              className={cn(
                "mt-1 text-[13px] text-[#6b7280] night:text-white/55",
                headInfo.hide,
              )}
            >
              {isSuperAdmin
                ? "Everyone who can sign in to NPE Operations: their role, teams and what they can do."
                : "Everyone who can sign in to NPE Operations. Only a Super Admin can change permissions or delete an account."}
            </p>
          </div>
          {view.kind === "ready" ? (
            <div className="flex flex-wrap items-center gap-2">
              {/* ⬆ Import（preview ③-1）：只给 Super Admin，权限那一份读到了才有名单做模板。 */}
              {view.isSuperAdmin && view.team ? (
                <PhoneMore>
                  <BulkImportButton
                    onClick={() => setImportOpen(true)}
                    disabled={importOpen}
                  />
                </PhoneMore>
              ) : null}
              <button
                type="button"
                onClick={() =>
                  // admin 等 G212 B6（能读 /api/team/*）以后也开完整的表（preview v3 ③：角色只到下一层、勾不超过自己的）；
                  // 之前照旧开邀请链接。
                  setDialog(
                    view.isSuperAdmin || view.team
                      ? { kind: "add-person" }
                      : { kind: "invite" },
                  )
                }
                className="flex cursor-pointer items-center gap-2 rounded-[8px] border-0 bg-[linear-gradient(135deg,#1a6b3c,#27ae60)] px-5 py-2.5 text-[14px] font-semibold text-white"
              >
                <span aria-hidden>+</span>
                Add person
              </button>
            </div>
          ) : null}
        </header>

        {/* How to use：电脑上照旧在这里；手机上放到页面最底（Annie 2026-11-01 手机版规则）。 */}
        {view.kind === "ready" ? (
          <div className="max-sm:hidden">
            <TeamHowTo isSuperAdmin={isSuperAdmin} />
          </div>
        ) : null}

        {view.kind === "ready" &&
        view.isSuperAdmin &&
        view.team &&
        importOpen ? (
          <div className="mb-5">
            <TeamImportPanel
              members={view.team.members}
              onClose={() => setImportOpen(false)}
              onSaved={() => void refreshList()}
              onUnauthorized={redirectToLogin}
            />
          </div>
        ) : null}

        {actionError && view.kind === "ready" ? (
          <div className="mb-4">
            <ErrorBanner
              actionLabel="Dismiss"
              onAction={() => setActionError(null)}
            >
              {actionError}
            </ErrorBanner>
          </div>
        ) : null}

        {view.kind === "ready" && view.teamError ? (
          <div className="mb-4">
            <ErrorBanner
              actionLabel="Retry"
              onAction={() => setReloadKey((k) => k + 1)}
            >
              Could not load permissions: {view.teamError}
            </ErrorBanner>
          </div>
        ) : null}

        {view.kind === "loading" ? <Panel>Loading...</Panel> : null}

        {view.kind === "forbidden" ? (
          <Panel>
            <p className="font-medium text-stone-800 night:text-white/90">
              Admin access required
            </p>
            <p className="mt-1">Only admins can manage the team.</p>
          </Panel>
        ) : null}

        {view.kind === "error" ? (
          <ErrorBanner
            actionLabel="Retry"
            onAction={() => setReloadKey((k) => k + 1)}
          >
            Failed to load the team: {view.message}
          </ErrorBanner>
        ) : null}

        {view.kind === "ready" ? (
          <>
            <div className="mb-2.5 flex flex-wrap items-center gap-2.5">
              <input
                type="search"
                aria-label="Search people"
                value={search}
                placeholder="Search name, username or email…"
                onChange={(event) => setSearch(event.target.value)}
                className="h-8 w-[260px] max-w-full rounded-[7px] border border-[#d1d5db] bg-paper px-2.5 text-[13px] text-[#1a1a1a] night:border-white/10 night:bg-white/[.04] night:text-white/90"
              />
              <label className="flex items-center gap-1.5 text-[13px] text-[#cbd5e1]">
                Show:
                <SelectMenu
                  aria-label="Show"
                  value={String(show)}
                  options={[
                    ...SHOW_OPTIONS.map((o) => ({
                      value: String(o.value),
                      label: String(o.label),
                    })),
                  ]}
                  onChange={(next) => setShow(next as ShowFilter)}
                  className="h-8 rounded-[7px] border border-[#d1d5db] bg-paper px-1.5 text-[13px] text-[#1a1a1a] night:border-white/10 night:bg-white/[.04] night:text-white/90"
                />
              </label>
              {counts ? (
                // 普通文字，不是胶囊（Annie 2026-10-11）。
                <span data-team-counts className="text-[13px] text-[#8ea3b8]">
                  {counts.people} people · {counts.pending} pending invite
                  {counts.pending === 1 ? "" : "s"} · {counts.inactive} inactive
                  {counts.mailboxes
                    ? ` · ${counts.mailboxes} mailbox${counts.mailboxes === 1 ? "" : "es"}`
                    : ""}
                </span>
              ) : null}
              {partnerView ? null : (
                <>
                  <span
                    data-team-columns-note
                    className="text-[12px] text-[#8ea3b8] max-sm:hidden"
                  >
                    Drag titles to reorder, drag edges to resize —{" "}
                    {layoutScope === "account"
                      ? "saved to your account."
                      : "saved in this browser."}
                  </span>
                  <button
                    type="button"
                    data-team-columns-reset
                    onClick={() => changeLayout(defaultTeamLayout())}
                    className="h-8 cursor-pointer rounded-[7px] border border-[#d1d5db] bg-paper px-2.5 text-[12.5px] text-[#1a1a1a] max-sm:hidden night:border-white/10 night:bg-white/[.04] night:text-white/90"
                  >
                    Reset columns
                  </button>
                </>
              )}
            </div>
            {notice ? (
              <p
                role="status"
                className="mb-2.5 text-[13px] font-medium text-[#4ade80]"
              >
                {notice}
              </p>
            ) : null}
            {view.users.length === 0 ? (
              <Panel>No users yet.</Panel>
            ) : (
              <UsersTable
                users={visibleUsers}
                teamsById={teamsById}
                teamsUnavailable={view.teams === null}
                // admin 等 G212 B6 起能改下一层的人的角色（Qc：只给比自己低的，不能升成 admin）；
                // 每行再看后端的 can_edit（UsersTable 里）。
                canChangeRoles={view.isSuperAdmin || !!view.team}
                roles={assignableRolesFor(view.withSupervisor).filter(
                  (r) => view.isSuperAdmin || r !== "admin",
                )}
                busyUserId={busyUserId}
                extras={extras}
                layout={layout}
                onLayoutChange={partnerView ? undefined : changeLayout}
                extraRows={visibleContacts.map((c) => (
                  <ContactRow
                    key={`c${c.id}`}
                    contact={c}
                    duties={dutyNames(c.duties)}
                    columns={layout.order}
                    onEdit={() => setDialog({ kind: "contact", contact: c })}
                  />
                ))}
                onEditName={(user) => setDialog({ kind: "edit-name", user })}
                onAssignTeams={(user) => setDialog({ kind: "teams", user })}
                onChangeRole={(user, role) =>
                  setDialog({ kind: "role", user, role })
                }
                onDeactivate={(user) => setDialog({ kind: "deactivate", user })}
                onResetPassword={(user) => setDialog({ kind: "reset", user })}
                onReactivate={handleReactivate}
                onDelete={(user) => setDialog({ kind: "delete", user })}
                onCopyLink={handleCopyLink}
              />
            )}
            <RoleLegend withSupervisor={view.withSupervisor} />
            {/* G282 Reporting lines + Team leads：Super Admin 改、admin 只读；读不到 leave-routing 就不出。 */}
            {view.team ? (
              <ReportingLinesPanel
                teams={view.team.catalog.teams}
                canEdit={view.isSuperAdmin}
                refreshKey={logVersion}
                onSaved={() => setLogVersion((v) => v + 1)}
                onUnauthorized={redirectToLogin}
              />
            ) : null}
            {/* 改动记录（G203，/api/team/action-log；G212 Q6 起 admin 也能读：权限那一份读到了就出）。 */}
            {view.isSuperAdmin || view.team ? (
              <ActionLogPanel
                refreshKey={logVersion}
                reloadOnOpen
                onUnauthorized={redirectToLogin}
                verbs={TEAM_LOG_VERBS}
                load={(before, signal) =>
                  fetchActionLog("/api/team/action-log", before, signal)
                }
              />
            ) : null}
            <div className="mt-5 sm:hidden">
              <TeamHowTo isSuperAdmin={isSuperAdmin} />
            </div>
          </>
        ) : null}
      </CenteredPage>

      {view.kind === "ready" &&
      dialog?.kind === "member" &&
      view.team &&
      lookups ? (
        <MemberFormDialog
          key={dialog.mode.kind === "edit" ? dialog.mode.member.id : "add"}
          mode={dialog.mode}
          catalog={view.team.catalog}
          members={lookups.memberUsers}
          summaries={lookups.summaries}
          ownItems={view.ownItems ?? undefined}
          canSetManager={view.isSuperAdmin}
          onSaved={(result) => {
            if (dialog.mode.kind === "edit") {
              setDialog(null);
              // Stay signed in 这次改了：列表上方绿字（preview 第 2 节原文）。
              if (result?.staySignedIn !== undefined) {
                const who =
                  dialog.mode.member.display_name || dialog.mode.member.username;
                setNotice(
                  result.staySignedIn
                    ? `Saved. ${who} stays signed in after signing in once more.`
                    : `Saved. ${who} is signed out 9 hours after signing in again.`,
                );
              }
              refreshAfterSave(dialog.mode.member.id, !!result?.inviteRenewed);
            } else void refreshList();
          }}
          onClose={closeDialog}
          toFailure={toActionError}
          onAccountTypeChanged={(result) => {
            if (dialog.mode.kind === "edit")
              refreshAfterSave(dialog.mode.member.id, !!result?.inviteRenewed);
            else void refreshList();
          }}
          onDelete={
            // 彻底删除只给 Super Admin（B8）：admin 打开的 Edit 框最下面没有 Delete。
            // 待注册的人不出（行上已有 🗑 Cancel invite）。
            dialog.mode.kind === "edit" &&
            view.isSuperAdmin &&
            !dialog.mode.member.pending_invite
              ? deleteTarget(dialog.mode.member, usersById, (user, member) =>
                  setDialog({ kind: "delete-person", user, member }),
                )
              : undefined
          }
        />
      ) : null}

      {view.kind === "ready" && dialog?.kind === "also"
        ? (() => {
            const target = view.users.find((u) => u.id === dialog.userId);
            return target ? (
              <AlsoWorksAsDialog
                key={target.id}
                user={target}
                onClose={closeDialog}
                onUnauthorized={redirectToLogin}
                onSaved={(result) => handleFieldRolesSaved(target.id, result)}
              />
            ) : null;
          })()
        : null}

      {view.kind === "ready" && dialog?.kind === "edit-contact"
        ? (() => {
            const target = view.users.find((u) => u.id === dialog.userId);
            return target ? (
              <EditContactDialog
                key={target.id}
                user={target}
                onClose={closeDialog}
                onUnauthorized={redirectToLogin}
                onSaved={() => {
                  setDialog(null);
                  setNotice(`${displayNameOf(target)}'s contact was saved.`);
                  void refreshList();
                }}
              />
            ) : null;
          })()
        : null}

      {view.kind === "ready" && dialog?.kind === "contact" ? (
        view.team ? (
          <ContactDutiesDialog
            contact={dialog.contact}
            duties={view.team.catalog.duties}
            onSubmit={(duties) => handleContactDuties(dialog.contact, duties)}
            onClose={closeDialog}
          />
        ) : null
      ) : null}

      {view.kind === "ready" && dialog?.kind === "delete-person" ? (
        <DeletePersonDialog
          name={displayNameOf(dialog.user)}
          meta={`@${dialog.user.username}`}
          canDeactivate={dialog.user.is_active}
          onDelete={() =>
            runDialogAction(
              () => deleteUser(dialog.user.id),
              `${displayNameOf(dialog.user)} was deleted.`,
            )
          }
          // G435：「Deactivate instead」打开同一个 Deactivate User 确认框（要写清排班会怎样），不再一点就停用。
          onDeactivate={() => setDialog({ kind: "deactivate", user: dialog.user })}
          onClose={() =>
            setDialog({
              kind: "member",
              mode: { kind: "edit", member: dialog.member },
            })
          }
        />
      ) : null}

      {view.kind === "ready" ? (
        <UsersDialogs
          dialog={dialog}
          teams={view.teams ?? []}
          runAction={runDialogAction}
          toFailure={toActionError}
          onRefresh={() => void refreshList()}
          onBasicInvite={() => setDialog({ kind: "invite" })}
          onGenerateInvite={handleGenerateInvite}
          onCreateResetLink={handleCreateResetLink}
          ownItems={view.ownItems ?? undefined}
          onClose={closeDialog}
        />
      ) : null}
    </main>
  );
}

/**
 * Edit 框里的 Delete：只给 Super Admin（只有 Super Admin 会打开这个框）；Super Admin 账号、自己、
 * 待接受的邀请（行上有 🗑 Cancel invite）不给。对不上 /api/users 的人也不给（没有账号可删）。
 */
function deleteTarget(
  member: TeamMemberUser,
  usersById: ReadonlyMap<number, AdminUser>,
  open: (user: AdminUser, member: TeamMemberUser) => void,
): (() => void) | undefined {
  const user = usersById.get(member.id);
  if (
    !user ||
    member.is_superadmin ||
    normalizeRole(user.role) === "superadmin" ||
    user.is_self ||
    isPending(user)
  ) {
    return undefined;
  }
  return () => open(user, member);
}

const MUTED = <span className="text-[#9ca3af] night:text-white/35">—</span>;

/** 部门邮箱一行（只给 Super Admin）：只有名字、邮箱、职责和 Edit duties。列数同表头（8 列）。 */
function ContactRow({
  contact,
  duties,
  columns,
  onEdit,
}: {
  contact: TeamMemberContact;
  duties: string | null;
  /** 同表头的列顺序（只有 Super Admin 看得到这些行，那时七列都有）。 */
  columns: readonly TeamColumn[];
  onEdit: () => void;
}) {
  const person = (
    <td className="px-4 py-3.5">
      <div className="flex items-center gap-3">
        <div
          aria-hidden
          className="flex size-[38px] shrink-0 items-center justify-center rounded-full bg-[#0e7490] text-[15px] font-bold text-white"
        >
          ✉
        </div>
        <div className="min-w-0">
          <div className="text-[14px] font-semibold text-[#1a1a2e] night:text-white/90">
            {contact.name}
            <span className="ml-1.5 inline-block rounded-[6px] bg-[#e0f2fe] px-[7px] py-px align-middle text-[11px] font-semibold whitespace-nowrap text-[#075985]">
              Department mailbox
            </span>
          </div>
          <div className="mt-px text-[11px] break-all text-[#1a1a1a] night:text-white/35">
            {contact.email}
          </div>
        </div>
      </div>
    </td>
  );
  return (
    <tr
      data-contact-row
      className="border-b border-[#f3f4f6] night:border-white/10"
    >
      {columns.map((key) =>
        key === "person" ? (
          <Fragment key={key}>{person}</Fragment>
        ) : key === "duties" ? (
          <td
            key={key}
            className="max-w-[220px] px-4 py-3.5 text-[13px] text-[#4b5563] night:text-white/55"
          >
            {duties ?? MUTED}
          </td>
        ) : (
          <td key={key} className="px-4 py-3.5">
            {MUTED}
          </td>
        ),
      )}
      <td className="px-4 py-3.5">
        <div className="flex justify-center">
          <button
            type="button"
            onClick={onEdit}
            className={cn(
              "cursor-pointer rounded-[6px] border border-[#e5e7eb] bg-[#f3f4f6] px-3 py-1.5 text-[12px] font-medium whitespace-nowrap text-[#1a1a1a]",
            )}
          >
            Edit duties
          </button>
        </div>
      </td>
    </tr>
  );
}

function UsersDialogs({
  dialog,
  teams,
  runAction,
  toFailure,
  onRefresh,
  onBasicInvite,
  onGenerateInvite,
  onCreateResetLink,
  ownItems,
  onClose,
}: {
  dialog: DialogState;
  teams: Team[];
  runAction: (
    action: () => Promise<unknown>,
    done?: string,
  ) => Promise<ActionResult>;
  toFailure: (error: unknown) => ActionFailure;
  onRefresh: () => void;
  onBasicInvite: () => void;
  onGenerateInvite: () => Promise<InviteOutcome>;
  onCreateResetLink: (user: AdminUser) => Promise<ResetOutcome>;
  /** admin 自己有的勾（Qd）：Add person 表里自己没有的项灰掉。 */
  ownItems?: ReadonlySet<string>;
  onClose: () => void;
}) {
  switch (dialog?.kind) {
    case undefined:
    case "member":
    case "contact":
    case "delete-person":
      return null;

    case "add-person":
      return (
        <AddPersonDialog
          ownItems={ownItems}
          onSaved={onRefresh}
          onClose={onClose}
          onBasicInvite={onBasicInvite}
          toFailure={toFailure}
        />
      );

    case "invite":
      return (
        <InviteDialog
          existingUrl={dialog.existingUrl}
          onGenerate={onGenerateInvite}
          onClose={onClose}
        />
      );

    case "reset":
      return (
        <ResetLinkDialog
          key={dialog.user.id}
          user={dialog.user}
          onCreate={() => onCreateResetLink(dialog.user)}
          onClose={onClose}
        />
      );

    case "edit-name":
      return (
        <DisplayNameDialog
          user={dialog.user}
          onSubmit={(name) =>
            runAction(() => updateDisplayName(dialog.user.id, name))
          }
          onClose={onClose}
        />
      );

    case "teams":
      return (
        <AssignTeamsDialog
          user={dialog.user}
          teams={teams}
          onSubmit={(teamIds) =>
            runAction(() => updateUserTeams(dialog.user.id, teamIds))
          }
          onClose={onClose}
        />
      );

    case "role": {
      const { message, warning } = describeRoleChange(dialog.user, dialog.role);
      return (
        <ConfirmDialog
          title="Change Role"
          confirmLabel="Change Role"
          busyLabel="Saving…"
          danger={warning !== null}
          onConfirm={() =>
            runAction(() => changeUserRole(dialog.user.id, dialog.role))
          }
          onClose={onClose}
        >
          <p>{message}</p>
          {/* 外勤角色有自己的警告（会失去整个后台），不写这句。 */}
          {warning ? null : (
            <p>Their permissions ticked under Edit stay as they are.</p>
          )}
          {warning ? (
            <p className="rounded-md border border-[#fed7aa] bg-[#fff4e5] px-3 py-2 text-[#9a3412] night:border-amber-400/30 night:bg-amber-400/10 night:text-amber-200">
              {warning}
            </p>
          ) : null}
        </ConfirmDialog>
      );
    }

    case "deactivate":
      return (
        <ConfirmDialog
          title="Deactivate User"
          confirmLabel="Deactivate"
          busyLabel="Deactivating…"
          danger
          onConfirm={() =>
            runAction(
              () => deactivateUser(dialog.user.id),
              `${displayNameOf(dialog.user)} was deactivated.`,
            )
          }
          onClose={onClose}
        >
          <p>
            Deactivate {displayNameOf(dialog.user)}? They will be logged out
            immediately and cannot log back in until reactivated.
          </p>
          {/* G435（preview VadCGNZF8VWYFMfSDoD6Cj 第 4 节）：后端停用账号时同时处理排班。 */}
          <p data-deactivate-schedule-note>
            If they are on the Staff Schedule, their shifts from today on in
            weeks that are not published yet are removed. Shifts in published
            weeks stay and are marked &ldquo;Deactivated &mdash; reassign this
            shift&rdquo;; give each one to someone else.
          </p>
        </ConfirmDialog>
      );

    case "delete":
      return (
        <ConfirmDialog
          title="Cancel invite"
          confirmLabel="Cancel invite"
          busyLabel="Cancelling…"
          danger
          onConfirm={() => runAction(() => deleteUser(dialog.user.id))}
          onClose={onClose}
        >
          <p>Cancel this pending invite? The invite link will stop working.</p>
        </ConfirmDialog>
      );
  }
}

/** Team 日志里 ⬆ Import 写的每人一条（后端 64：action "import"）。 */
const TEAM_LOG_VERBS: Record<string, ActionVerb> = {
  import: { label: "Imported", tone: "change" },
};

/** 折叠的英文说明（同原来 Team 页的蓝框）；两页的说明并成一份。 */
function TeamHowTo({ isSuperAdmin }: { isSuperAdmin: boolean }) {
  return (
    <details className="mb-5 rounded-[10px] border border-[#b5d4f4] bg-[#e8f3fc] px-5 py-3.5 text-[12px] leading-[1.8] text-[#0c3a6b] night:border-sky-400/20 night:bg-sky-400/[.08] night:text-sky-300">
      <summary className="cursor-pointer font-semibold text-[#185FA5] night:text-sky-300">
        📖 How to use — Team
      </summary>
      <ol className="m-0 mt-1.5 list-decimal pl-[18px]">
        <li>
          Add a person: click Add person.{" "}
          {isSuperAdmin
            ? "Tick their permissions, then send an invite link (they choose their own username and password) or create the account now with a username and password."
            : "Click Generate Invite Link, then Copy, and send the link to them. They pick their own username and password when they open it."}{" "}
          Until they register their row shows Pending; Copy Link copies the link
          again and 🗑 Cancel invite stops the link working. If you change the
          access or account type of someone who hasn&apos;t accepted their
          invite yet, their old invite link stops working right away. Click Copy
          Link and send them the new link.
        </li>
        <li>
          Find someone: type in the search box, or pick Show to see only active
          people, pending invites, inactive accounts or partners.
        </li>
        <li>
          Columns: drag a column title onto another to move it, or drag the
          right edge of a title to change its width. This is saved to your
          account. Reset columns puts them back.
        </li>
        <li>
          Teams: click the team names in a person&apos;s row (or + Add), tick
          the teams, then Save. Teams only group people for messages. They give
          no permissions.
        </li>
        <li>
          Leave approvals: a person&apos;s leave requests go to their Manager.
          Without a Manager they go to the team lead of each of their teams, and
          with neither they go to Super Admin, who can always approve.{" "}
          {isSuperAdmin
            ? "Set the Manager in the person’s Edit form and click Save. Set team leads under Reporting lines at the bottom of this page, then click Save there."
            : "Reporting lines at the bottom of this page shows who approves whose leave. Only Super Admin can change it."}
        </li>
        <li>
          Name: click ✏️ Name to change how a person&apos;s name shows. This
          does not change their initials, which are their signature on actions.
        </li>
        <li data-howto-guide>
          Guide accounts: click Add person and choose Guide. Pick the
          guide&apos;s HR record, type a username and a temporary password, then
          click Create account. Tell the guide both in person or by phone. They
          must change the password the first time they sign in. A
          person whose Position is Driver + Guide shows as Driver in the Role
          column. If a guide forgets the username or password, search their name
          on this page: the username is under the name. For the password, click
          Reset password.
        </li>
        {isSuperAdmin ? (
          <>
            <li>
              Role: pick a new role in the Role column, then click Change Role
              in the box that opens. Changing the role does not change the
              permissions ticked under Edit. Driver and Guide lose all
              back-office access. Supervisor works like Staff (no Settings or
              Users).
            </li>
            <li data-howto-also>
              Also works as: some office staff also drive or guide. Click{" "}
              <b>Also works as…</b> under their role, pick their HR record, tick
              Driver and/or Guide, then click Save. They keep their office role
              and access, and get a <b>Driver page</b> / <b>Guide page</b> link
              at the bottom of their menu. This also sets the Position on that
              HR record, so they show up as a driver or guide in Dispatch.
              Untick both and save to take it away: the HR record is unlinked
              and they no longer show up in Dispatch. The + Driver / + Guide
              tags in the Role column show who has it.
            </li>
            <li data-howto-stay>
              Stay signed in: open a person with Edit, turn on Stay signed in,
              then click Save. After they sign in once more, they stay signed in
              on that browser for up to 400 days, until they sign out. To stop
              it, turn it off and click Save; if they signed in more than 9
              hours ago, they are signed out the next time they open a page.
              Only office accounts (Staff, Supervisor, Admin, Super Admin) can
              have it. Only Super Admin can change it, and every change is
              recorded in the Action Log.
            </li>
            <li>
              Permissions: click Edit on a person&apos;s row and choose None,
              Read only or Read &amp; edit for each module (Full access where a
              page cannot be split), then click Save. Read only means they can
              open and look. Read &amp; edit also lets them change, send,
              publish, export and delete. &quot;Custom&quot; means the person
              has part of a module that does not match one of the choices. To
              give someone the same access as another person, pick that person
              in &quot;Copy access from&quot;, click Copy, adjust, then Save. A
              module marked &quot;Not active yet&quot; is not checked by the
              system yet.
            </li>
            <li>
              Notification duties: when something happens (for example a
              complaint), everyone ticked for that duty is notified, plus a
              department mailbox if it is ticked. Edit duties on a mailbox row
              changes only its duties.
            </li>
            <li>
              Edit a person → Contact (top of the form): type Email and Mobile,
              then Save. Both are optional. Leave a box empty to clear it.
            </li>
            <li>
              Email is where duty notifications go. A person with duties but no
              email gets a yellow No email tag and misses those notifications.
            </li>
            <li>Mobile is stored only for now; nothing is sent to it yet.</li>
            <li>
              Drivers and guides with an HR file show the HR phone, read-only.
              To change it, use Edit in Human Resource.
            </li>
            <li>
              If you see &apos;That email address is already used by …&apos;,
              that email belongs to the account named. Use a different one or
              fix the other account first.
            </li>
            <li>
              Phone format: 10 digits (US), or + and the country code. Spaces,
              dashes, dots and brackets are fine.
            </li>
            <li>
              Add person: Contact is there for both ways (create now / invite
              link). An invite keeps the email and mobile you typed after the
              person registers.
            </li>
            <li>
              Change many people&apos;s Email and Mobile at once: click ⬆
              Import, then ⬇ Download template (it lists everyone), edit it and
              choose the file. Check the preview, then click Save. Rows with
              errors are not saved.
            </li>
          </>
        ) : null}
        <li>
          Forgot a password: click Reset password, then Create link, then Copy
          link, and send the link to the person yourself. It is shown only once
          and works once, for 24 hours. A new link cancels the earlier one.
        </li>
        <li>
          Stop someone logging in: click Deactivate, then Deactivate in the box
          that opens. They are logged out straight away. Reactivate lets them
          back in.{" "}
          <span data-howto-deactivate-schedule>
            If they are on the Staff Schedule, their shifts from today on in
            weeks that are not published yet are removed; shifts in published
            weeks stay, marked &ldquo;Deactivated &mdash; reassign this
            shift&rdquo;, for you to give to someone else.
          </span>
        </li>
        {isSuperAdmin ? (
          <li data-howto-edit-contact>
            A Super Admin&apos;s email and mobile can be changed only by the
            account owner: click Edit contact on their row.
          </li>
        ) : null}
        <li>
          {isSuperAdmin
            ? "Delete an account for good: click Edit on their row, then Delete at the bottom left, then Yes. It cannot be undone. If they still have task handovers or Dispatch records it cannot be deleted; the box says why and offers Deactivate instead. Super Admin accounts and your own account cannot be deleted or edited here."
            : "Only a Super Admin can change permissions or delete an account."}
        </li>
      </ol>
    </details>
  );
}
