/**
 * Team 页（Team 权限 v2「按人打勾」，后端 app/routers/team_api.py，接口说明
 * docs/interfaces/team-permissions-v2-2026-10-24.md）。全部只有 superadmin 能调。
 */

import type { FieldRole } from "./auth";

export interface PermItem {
  code: string;
  display_name: string;
  description: string | null;
  /** 这一项后端已经在检查。 */
  wired: boolean;
  /**
   * 只给内部员工（发送类，partner 勾了也不给；Annie 2026-10-27「发送只能是我们内部员工发送」）。
   * 后端 d7 加了才有；catalog 里一项都没带时前端按 isSendCode 判断。
   */
  staff_only?: boolean;
}

export interface PermModule {
  code: string;
  display_name: string;
  /** 整组每一项都接上了才是 true；否则页面标「Not active yet」。 */
  wired: boolean;
  items: PermItem[];
}

export interface Duty {
  code: string;
  display_name: string;
  description: string | null;
}

export interface TeamRef {
  id: number;
  name: string;
  color: string;
}

export interface TeamCatalog {
  modules: PermModule[];
  duties: Duty[];
  teams: TeamRef[];
  /** 邀请时给新账号的默认权限组（perm_default_items，只含 active 项）；新增人员按它预勾（后端 G184 已上线）。没带时页面让人自己选。 */
  default_items?: string[];
}

/**
 * 账号类型（Annie 2026-10-26「账号类型按建议，动手」）：partner = 外部合作方，后端 role='partner'，
 * 没接线的接口一律 403、只按勾放行。
 * white_label（Annie 2026-12-22「把gray line这种划为另一类就好了」「叫white label」，后端 c9 / a6）：White Label 合作方，
 * 只有 /partner/morning-tracking，没有勾选和职责（后端 400 "A White Label account has no permissions or duties."），
 * 绑一家合作方公司（PUT /api/team/members/{id}/operator）。
 * guide（G484，Annie 2026-12-28「4题都按推荐」第 2 题 A）：给 HR 里的导游开登录账号，只有新建时用；
 * 只看自己当天的车和自己的日历，没有勾选 / 职责 / 团队。
 */
export type AccountType = "staff" | "partner" | "white_label" | "guide";

export interface TeamMemberUser {
  kind: "user";
  id: number;
  username: string;
  display_name: string | null;
  email: string | null;
  can_login: boolean;
  pending_invite: boolean;
  is_superadmin: boolean;
  team_ids: number[];
  item_count: number;
  duties: string[];
  /** 保存的首页（后端 G184）；null / 空 = Dashboard。万一没带，Home 列留空。 */
  home_path?: string | null;
  /** 后端还没上线时没有这个字段：页面不出任何类型选项，和以前一样。 */
  account_type?: AccountType;
  /** White Label 账号绑的合作方公司（后端 a6，partner_operator_links）；没绑 / 别的类型 null。 */
  operator_id?: number | null;
  /** 那家公司在 White Label 里的名字（label，空时 name）。 */
  operator_label?: string | null;
  /** 手机（staff 联络方式，后端加 admin_users.phone 以后带；没带 = 还没上）。 */
  phone?: string | null;
  /** 关联了 HR 档案的司机 / 导游：HR 里的电话（后端 G219，名单也带）；其余 null。 */
  hr_phone?: string | null;
  // ── G212 B5（已上线）：Users 页要的字段，名单改读这里（admin / Super Admin 一起）。没带 = 后端还旧，照读 /api/users。
  role?: string;
  is_active?: boolean;
  initials?: string | null;
  /** 只给能 Copy Link 的人、只给没接受的邀请；其余 null（SA-2 / SA-6：范围外的邀请对 admin 也是 null）。 */
  invite_token?: string | null;
  is_self?: boolean;
  created_at?: string | null;
  created_by?: string | null;
  // ── G212 B6 / B7：按层级能不能改。前端照它出 / 藏键，不自己另算；没带 = 后端还旧，照以前的做法。
  can_edit?: boolean;
  /** can_edit = false 时的原因（英文原话，照显示），例如「Only a Super Admin can change another admin.」。 */
  edit_block_reason?: string | null;
  /** G435：这一行的 Email / Mobile 能不能改。Super Admin 那几行只有账号主人是 true（can_edit 恒 false）；其余 = can_edit。没带 = 后端还旧。 */
  can_edit_contact?: boolean;
  // ── G397（后端 7e）：另外也是司机 / 导游。没带 = 后端还旧，页面不出小标和「Also works as…」。
  field_roles?: FieldRole[];
  hr_profile?: TeamHrProfile | null;
  /** Stay signed in（后端 c9 2026-12-22）：开着且角色符合。dept contact 行没有。 */
  stay_signed_in?: boolean;
  /** 能不能开：Staff / Supervisor / Admin / Super Admin 才 true。 */
  stay_signed_in_allowed?: boolean;
}

/** G397：这个账号连着的 HR 档案（position = driver / guide / both / ""）。 */
export interface TeamHrProfile {
  id: number;
  name: string;
  position: string;
}

/** GET /api/team/members/{id}/hr-candidates 的一项：没连账号的档案 + 已连这个人的那份，按名字排。 */
export interface TeamHrCandidate extends TeamHrProfile {
  linked_to_this_member: boolean;
}

/** PUT /api/team/members/{id}/field-roles 的请求体。已连着档案、只改勾时可以不带 hr_profile_id。 */
export interface FieldRolesInput {
  hr_profile_id?: number | null;
  driver: boolean;
  guide: boolean;
}

export interface FieldRolesResult {
  ok: true;
  field_roles: FieldRole[];
  hr_profile: TeamHrProfile | null;
}

export interface TeamMemberContact {
  kind: "dept_contact";
  id: number;
  name: string;
  email: string;
  duties: string[];
}

export type TeamMember = TeamMemberUser | TeamMemberContact;

export interface TeamMemberDetail {
  id: number;
  username: string;
  display_name: string | null;
  email: string | null;
  can_login: boolean;
  pending_invite: boolean;
  is_superadmin: boolean;
  items: string[];
  duties: string[];
  team_ids: number[];
  home_path: string | null;
  /** 后端 8a 起带；superadmin 那行是 "staff"，靠 is_superadmin 区分。 */
  account_type?: AccountType;
  /** White Label 账号绑的合作方公司（后端 a6）；没绑 null。 */
  operator_id?: number | null;
  operator_label?: string | null;
  /** 手机（staff 联络方式）。 */
  phone?: string | null;
  /**
   * 关联了 Human Resource 档案的 driver / guide：HR 里的电话（Team 这里只显示，去 HR 改，
   * Annie 2026-10-29 Q3 A）。没关联 = null / 不带。
   */
  hr_phone?: string | null;
  /** Stay signed in（后端 c9 2026-12-22）：开着且角色符合。dept contact 行没有。 */
  stay_signed_in?: boolean;
  /** 能不能开：Staff / Supervisor / Admin / Super Admin 才 true。 */
  stay_signed_in_allowed?: boolean;
}

/** PUT /api/team/members/{id}/contact：空的存 null。 */
export interface TeamContactInput {
  email: string | null;
  /** 有 HR 档案的不带（电话照 HR）。 */
  phone?: string | null;
}

/** PUT /api/team/members/{id}、POST /api/team/invites 的请求体：四样整组替换，没给 = 没有。 */
export interface TeamSelection {
  items: string[];
  /** partner 不带（后端对 partner 的职责 400，没给 = 没有）。 */
  duties?: string[];
  team_ids: number[];
  /** null = Dashboard。 */
  home_path: string | null;
}

/** POST /api/team/invites 的请求体；account_type 只在后端支持时才带（默认 staff）。 */
export interface NewTeamInvite extends TeamSelection {
  account_type?: AccountType;
  /** 发邀请时填的联络方式，先存在占位账号上（Annie 2026-10-29 Team 联络方式 Q7 A）。 */
  email?: string | null;
  phone?: string | null;
}

export interface NewTeamAccount extends NewTeamInvite {
  username: string;
  password: string;
  initials: string;
  display_name: string | null;
  email: string | null;
  phone?: string | null;
}

/**
 * 导游账号（G484 接口第 6 节）：只走 POST /api/team/members。
 * 不能带 items / duties / team_ids / home_path，带了后端回 400。display_name 空 = 用 HR 的名字。
 */
export interface NewGuideAccount {
  account_type: "guide";
  hr_profile_id: number;
  username: string;
  password: string;
  display_name: string;
  initials: string;
  email: string;
  phone: string;
}

export interface TeamInviteResult {
  ok: boolean;
  id: number;
  invite_url: string;
  invite_token: string;
}
