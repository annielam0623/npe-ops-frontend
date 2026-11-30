/** GET /api/me 的返回体：当前登录的后台用户。 */
export interface CurrentUser {
  id: number;
  username: string;
  display_name: string | null;
  initials: string | null;
  role: string;
  /** admin 及以上（superadmin 也为 true）；按角色显示/隐藏请用它，不要自己比较 role 字符串。 */
  is_admin: boolean;
  is_superadmin: boolean;
  /**
   * supervisor 及以上（admin、superadmin 也为 true）。后端加 supervisor 角色时才有这个字段，
   * 没有 = 后端还不认 supervisor（见 `supportsSupervisor`）。
   */
  is_supervisor?: boolean;
  /**
   * 这次会话的登录时间（ISO，UTC；置顶 83，后端 94）。Dispatch 12:00 AM–8:30 AM（洛杉矶）登录的默认看今天（134 起点由 2:00 改 0:00）。
   * 旧后端没有这个字段 ⇒ 照旧。
   */
  logged_in_at?: string | null;
  /**
   * 147 / G318：这个人今天在已发布的 Staff Schedule 里是 Open 班，并且现在（洛杉矶）在 Super Admin 设的时间窗内
   *（默认 12:00 AM–10:00 AM）⇒ true，Dispatch 打开时默认看今天。后端每次请求现算；false 或旧后端没有 ⇒ 走登录时间规则。
   */
  dispatch_open_today?: boolean;
  /**
   * G397（后端 7e，docs/interfaces/team-field-roles-2026-11-30.md）：这个办公室账号另外也是司机 / 导游
   *（取连着的 HR 档案 Position）。partner、查不了 ⇒ []；旧后端没有这个字段 ⇒ 当 []。
   */
  field_roles?: FieldRole[];
  /** 非空 ⇒ 侧栏底部名字卡下出「Driver page ›」「Guide page ›」，整页跳到 path（后端老页面，同一个登录 cookie）。 */
  field_pages?: FieldPage[];
}

/** G397：办公室账号另外的外勤身份。 */
export type FieldRole = "driver" | "guide";

export interface FieldPage {
  kind: FieldRole;
  path: string;
}
