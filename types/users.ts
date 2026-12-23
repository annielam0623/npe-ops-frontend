import type { FieldRole } from "./auth";
import type { TeamHrProfile } from "./team-permissions";

/**
 * 后台账号的角色。superadmin 只能直接改库，界面上改不出来；
 * supervisor（Annie 2026-10-14 定的「主管」）排在 admin 和 staff 之间，现有功能上和 staff 一样；
 * driver / guide 是外勤身份，没有任何后台权限；
 * partner 是外部合作方（例如 CCL，后端 8a），只能在 Settings › Team 切换类型，这里改不了（后端 400）。
 */
export type UserRole =
  | "superadmin"
  | "admin"
  | "supervisor"
  | "staff"
  | "driver"
  | "guide"
  | "partner"
  /** White Label 合作方（Annie 2026-12-22，后端 c9）：只有 Morning Pickup，类型在 Team 页改。 */
  | "white_label";

/**
 * POST /api/users/{id}/role 接受的角色（与后端 app/auth.py 的 ASSIGNABLE_ROLES 一致）。
 * supervisor 要等后端上线才接受，页面按 `/api/me` 有没有 `is_supervisor` 决定给不给选。
 */
export type AssignableRole = "staff" | "supervisor" | "admin" | "driver" | "guide";

/** GET /api/users 返回数组中的一项；数组按 id 升序。 */
export interface AdminUser {
  id: number;
  /** 待注册邀请是占位名 `__pending_xxxxxxxx`，页面不显示。 */
  username: string;
  display_name: string | null;
  initials: string | null;
  /** 库里是自由字符串，老数据理论上可能不在 UserRole 里，按 staff 显示。 */
  role: string;
  is_active: boolean;
  /** false = 邀请还没人注册（占位账号）。 */
  invite_used: boolean;
  /** 只有注册接口会接受的邀请才有值，其余 null；拿到就能注册后台账号，不要打日志。 */
  invite_token: string | null;
  /** 发出邀请的管理员用户名。 */
  created_by: string | null;
  /** 带 +00:00 的 ISO 字符串。 */
  created_at: string | null;
  team_ids: number[];
  is_self: boolean;
  /**
   * G212 B6 / B7（Team 页名单从 /api/team/members 来时带）：能不能改这个人。false = 行上只写 edit_block_reason；
   * 没带（司机 / 导游从 /api/users 补进来、或后端还旧）= 照以前的做法出键。
   */
  can_edit?: boolean;
  edit_block_reason?: string | null;
  /**
   * G397（名单从 /api/team/members 来、后端 7e 上线后才带）：办公室角色之外另外也是司机 / 导游、连着哪份 HR 档案。
   * 没带 = 不出小标、不出「Also works as…」。
   */
  field_roles?: FieldRole[];
  hr_profile?: TeamHrProfile | null;
  /** White Label 账号绑的合作方公司名（名单从 /api/team/members 来时带，后端 a6）。 */
  operator_label?: string | null;
  /** Team 列表：这人开着 Stay signed in（只给 Super Admin 看时才带）。 */
  stay_signed_in?: boolean;
}

/** POST /api/users/{id}/reset-link 的返回体：链接只返回这一次，24 小时内一次性有效。 */
export interface ResetLinkResult {
  ok: boolean;
  /** 后端按收到请求的地址拼的，经过代理时主机名可能不对；页面用 reset_token 自己拼。 */
  reset_url: string;
  reset_token: string;
}

/** POST /api/users/invite 的返回体。 */
export interface InviteResult {
  /** 后端按收到请求的地址拼的，经过代理时主机名可能不对；页面用 invite_token 自己拼。 */
  invite_url: string;
  invite_token: string;
}
