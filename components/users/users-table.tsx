"use client";

import {
  type DragEvent,
  Fragment,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";

import { cn } from "@/lib/utils";
import type { AdminUser, AssignableRole, Team, UserRole } from "@/types";

import {
  ROLE_STYLES,
  avatarTextOf,
  displayNameOf,
  formatJoinedDate,
  isAssignableRole,
  isPartner,
  isPending,
  normalizeRole,
} from "./config";
import {
  EXTRA_COLUMNS,
  MIN_COL_WIDTH,
  TEAM_COLUMN_LABEL,
  type TeamColumn,
  type TeamLayout,
  defaultTeamLayout,
} from "./layout";
import { SelectMenu } from "@/components/ui/select-menu";

export interface UserRowActions {
  onEditName: (user: AdminUser) => void;
  onAssignTeams: (user: AdminUser) => void;
  onChangeRole: (user: AdminUser, role: AssignableRole) => void;
  onDeactivate: (user: AdminUser) => void;
  onResetPassword: (user: AdminUser) => void;
  onReactivate: (user: AdminUser) => void;
  onDelete: (user: AdminUser) => void;
  /** 复制待注册邀请链接，成功返回 true。 */
  onCopyLink: (user: AdminUser) => Promise<boolean>;
}

/**
 * Super Admin 才有的几格（合并后的 Team 页，Annie 2026-10-28「动手」）：从 /api/team 按 id 并进来。
 * 没有这一项的人（读不到 /api/team、或者对不上）这几格写「—」，也没有 Edit。
 */
export interface RowExtras {
  access: ReactNode;
  duties: ReactNode;
  home: ReactNode;
  /** 原来 Team 页在名字下面写的邮箱。 */
  email?: string | null;
  /**
   * 有通知职责却没填 email：名字下面出黄签「No email — misses notifications」
   * （staff 联络方式 Q6 A，只标会漏收通知的人）。
   */
  noEmail?: boolean;
  /** 开 Team 的权限框（Access、Teams、职责、首页、账号类型；Delete 在框最下面）。没有 = 不能编辑。 */
  onEdit?: () => void;
  /** 待注册的人这次改了权限 / 账号类型、后端已换新邀请链接（G212 SA-8）：行下面出灰字提醒重新发。 */
  inviteRenewed?: boolean;
  /** G397：开「Also works as」小框（只给 Super Admin）。没有 = 不出链接。 */
  onAlsoWorksAs?: () => void;
  /** G435：开「Edit contact」小框（只改 Email / Mobile）。只在这一行没有 Edit 键时出（Super Admin 那几行给账号主人）。 */
  onEditContact?: () => void;
}

/**
 * G397：这一行能不能有「+ Driver / + Guide」小标和「Also works as…」：后端带了 field_roles（7e 上线）、
 * 是办公室账号（不是本身就是司机 / 导游、不是 partner）、不是待注册的邀请。
 */
export function hasFieldExtras(user: AdminUser): boolean {
  if (user.field_roles === undefined || isPending(user) || isPartner(user)) {
    return false;
  }
  const role = normalizeRole(user.role);
  return role !== "driver" && role !== "guide";
}

interface UsersTableProps extends UserRowActions {
  users: AdminUser[];
  teamsById: ReadonlyMap<number, Team>;
  /** 团队读不了（403）：Teams 列每格写「—」、不能点。 */
  teamsUnavailable?: boolean;
  /** 只有 superadmin 能改角色。 */
  canChangeRoles: boolean;
  /** 下拉框里给的角色（后端还不认 supervisor 时不含它）。 */
  roles: readonly AssignableRole[];
  /** 正在恢复的账号（恢复不弹确认框，按钮上显示进行中）。 */
  busyUserId: number | null;
  /** 有就多出 Access / Notification duties / Home page 三列（只给 Super Admin）。 */
  extras?: ReadonlyMap<number, RowExtras>;
  /** 表尾多出的行（Super Admin 看到的部门邮箱），列数要和表头一样。 */
  extraRows?: ReactNode;
  /** 列顺序 / 列宽（team_list_layout）。给了 onLayoutChange 才能拖表头、拖边改宽。 */
  layout?: TeamLayout;
  onLayoutChange?: (layout: TeamLayout) => void;
}

// 样式照旧页面 settings_users.html 的行内 style。
const TH_CLASS =
  "px-4 py-3 text-[12px] font-semibold tracking-[.05em] text-[#1a1a1a] night:text-white/55 uppercase";

const SMALL_BUTTON_CLASS =
  "cursor-pointer rounded-[6px] py-1.5 text-[12px] whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-60";

/** 旧页面的 🗑：浅红底、无边框。 */
const BIN_BUTTON_CLASS = cn(
  SMALL_BUTTON_CLASS,
  "border-0 bg-[#fef2f2] night:bg-red-500/10 px-2.5 text-[#dc2626] night:text-red-300",
);

const MUTED = <span className="text-[#9ca3af] night:text-white/35">—</span>;

const BADGE_CLASS =
  "inline-block rounded-[20px] px-2.5 py-[3px] text-[12px] font-semibold whitespace-nowrap";

export function UsersTable({
  users,
  teamsById,
  teamsUnavailable = false,
  canChangeRoles,
  roles,
  busyUserId,
  extras,
  extraRows,
  layout = defaultTeamLayout(),
  onLayoutChange,
  ...actions
}: UsersTableProps) {
  // 只给 Super Admin 的三列：没有 extras 时跳过（顺序照存的，只是不画）。
  const columns = layout.order.filter((k) => !!extras || !EXTRA_COLUMNS.has(k));
  const [dragging, setDragging] = useState<TeamColumn | null>(null);
  const [drop, setDrop] = useState<{ key: TeamColumn; after: boolean } | null>(
    null,
  );
  /** 正在拖的列宽（松手才存）。 */
  const [liveWidth, setLiveWidth] = useState<{
    key: TeamColumn;
    px: number;
  } | null>(null);
  const resizingRef = useRef(false);

  function finishDrop() {
    if (onLayoutChange && dragging && drop && drop.key !== dragging) {
      const order = layout.order.filter((k) => k !== dragging);
      order.splice(order.indexOf(drop.key) + (drop.after ? 1 : 0), 0, dragging);
      onLayoutChange({ ...layout, order });
    }
    setDragging(null);
    setDrop(null);
  }

  function startResize(event: ReactMouseEvent, key: TeamColumn) {
    if (!onLayoutChange) return;
    event.preventDefault();
    event.stopPropagation();
    const th = (event.currentTarget as HTMLElement).parentElement;
    if (!th) return;
    const startX = event.clientX;
    const startW = th.getBoundingClientRect().width;
    resizingRef.current = true;
    let px = startW;
    function move(e: MouseEvent) {
      px = Math.max(MIN_COL_WIDTH, Math.round(startW + e.clientX - startX));
      setLiveWidth({ key, px });
    }
    function up() {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
      resizingRef.current = false;
      setLiveWidth(null);
      const measured = th
        ? Math.round(th.getBoundingClientRect().width)
        : Math.round(px);
      onLayoutChange?.({
        ...layout,
        widths: { ...layout.widths, [key]: Math.max(MIN_COL_WIDTH, measured) },
      });
    }
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  }

  const widthOf = (key: TeamColumn) =>
    liveWidth?.key === key ? liveWidth.px : layout.widths[key];

  return (
    <div className="overflow-x-auto rounded-[12px] bg-paper shadow-[0_1px_6px_rgba(0,0,0,.08)] night:bg-white/[.04]">
      <table
        className={cn(
          // 能拖宽时同 HR 页（w-max min-w-full）：设的列宽才不会被摊回去；至少还是占满整行。
          onLayoutChange
            ? "w-max min-w-full border-collapse"
            : "w-full border-collapse",
          extras ? "min-w-[1180px]" : "min-w-[900px]",
        )}
      >
        <colgroup>
          {columns.map((key) => (
            <col
              key={key}
              data-col={key}
              style={widthOf(key) ? { width: widthOf(key) } : undefined}
            />
          ))}
          <col />
        </colgroup>
        <thead>
          <tr className="border-b border-[#e5e7eb] bg-paper night:border-white/10 night:bg-white/[.03]">
            {columns.map((key) =>
              onLayoutChange ? (
                <th
                  key={key}
                  scope="col"
                  data-team-col={key}
                  draggable
                  onDragStart={(event: DragEvent) => {
                    if (resizingRef.current) {
                      event.preventDefault();
                      return;
                    }
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", key);
                    setDragging(key);
                  }}
                  onDragOver={(event: DragEvent) => {
                    if (!dragging) return;
                    event.preventDefault();
                    const rect = (
                      event.currentTarget as HTMLElement
                    ).getBoundingClientRect();
                    setDrop({
                      key,
                      after: event.clientX > rect.left + rect.width / 2,
                    });
                  }}
                  onDrop={(event: DragEvent) => {
                    event.preventDefault();
                    finishDrop();
                  }}
                  onDragEnd={() => {
                    setDragging(null);
                    setDrop(null);
                  }}
                  className={cn(
                    TH_CLASS,
                    "relative cursor-grab text-left select-none",
                    dragging === key && "opacity-45",
                    drop?.key === key &&
                      dragging !== key &&
                      (drop.after
                        ? "shadow-[inset_-3px_0_0_#3b82f6]"
                        : "shadow-[inset_3px_0_0_#3b82f6]"),
                  )}
                >
                  {TEAM_COLUMN_LABEL[key]}
                  <span
                    aria-hidden
                    data-resizer={key}
                    onMouseDown={(e) => startResize(e, key)}
                    className="absolute top-0 right-0 h-full w-[7px] cursor-col-resize hover:bg-[rgba(59,130,246,.35)]"
                  />
                </th>
              ) : (
                <th
                  key={key}
                  scope="col"
                  data-team-col={key}
                  className={cn(TH_CLASS, "text-left")}
                >
                  {TEAM_COLUMN_LABEL[key]}
                </th>
              ),
            )}
            <th className={cn(TH_CLASS, "text-center")}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {users.map((user) => (
            <UserRow
              key={user.id}
              user={user}
              teamsById={teamsById}
              teamsUnavailable={teamsUnavailable}
              canChangeRole={
                canChangeRoles &&
                // G212：照后端的 can_edit（同级 admin、Super Admin、范围外的人不出下拉）。
                user.can_edit !== false &&
                !isPartner(user) &&
                !isPending(user) &&
                !user.is_self &&
                isAssignableRole(user.role) &&
                roles.includes(user.role)
              }
              roles={roles}
              busy={busyUserId === user.id}
              actions={actions}
              columns={columns}
              extra={extras?.get(user.id)}
            />
          ))}
          {extraRows}
        </tbody>
      </table>
    </div>
  );
}

function UserRow({
  user,
  teamsById,
  teamsUnavailable,
  canChangeRole,
  roles,
  busy,
  actions,
  columns,
  extra,
}: {
  user: AdminUser;
  teamsById: ReadonlyMap<number, Team>;
  teamsUnavailable: boolean;
  canChangeRole: boolean;
  roles: readonly AssignableRole[];
  busy: boolean;
  actions: UserRowActions;
  /** 这一行按哪些列、什么顺序画（同表头）。 */
  columns: readonly TeamColumn[];
  extra: RowExtras | undefined;
}) {
  const pending = isPending(user);
  const role = normalizeRole(user.role);
  const cells: Record<TeamColumn, ReactNode> = {
    person: (
      <td className="px-4 py-3.5">
        <div className="flex items-center gap-3">
          <div
            aria-hidden
            className={cn(
              // 旧页面待注册行也按角色上色（只是字是 ?）。
              "flex size-[38px] shrink-0 items-center justify-center rounded-full text-[15px] font-bold text-white",
              ROLE_STYLES[role].avatarClass,
            )}
          >
            {avatarTextOf(user)}
          </div>
          <div className="min-w-0">
            {pending ? (
              <div className="text-[14px] font-semibold text-[#9ca3af] italic night:text-white/35">
                Pending registration…
              </div>
            ) : (
              <>
                <div className="text-[14px] font-semibold break-words text-[#1a1a2e] night:text-white/90">
                  {displayNameOf(user)}
                  {user.is_self ? (
                    <span className="ml-1 text-[11px] text-[#1a1a1a] night:text-white/35">
                      (you)
                    </span>
                  ) : null}
                </div>
                <div className="mt-px text-[11px] break-all text-[#1a1a1a] night:text-white/35">
                  @{user.username} · {user.initials?.trim() || "—"}
                  {extra?.email ? ` · ${extra.email}` : ""}
                </div>
                {extra?.noEmail ? (
                  <span
                    data-no-email
                    className="mt-1 inline-block rounded-full border border-[#e7b75a] bg-[#fdf6e7] px-2 text-[11px] font-bold text-[#8a5a00] night:border-amber-400/30 night:bg-amber-400/10 night:text-amber-200"
                  >
                    No email — misses notifications
                  </span>
                ) : null}
              </>
            )}
          </div>
        </div>
      </td>
    ),
    role: (
      <td className="px-4 py-3.5">
        <div className="flex flex-wrap items-center gap-1">
          {canChangeRole ? (
            <RoleSelect
              user={user}
              roles={roles}
              onChange={actions.onChangeRole}
            />
          ) : (
            <span className={cn(BADGE_CLASS, ROLE_STYLES[role].badgeClass)}>
              {ROLE_STYLES[role].label}
            </span>
          )}
          {/* White Label：标签后面灰字写绑的公司（preview v2 第 3 节「White Label · Gray Line Las Vegas」）。 */}
          {role === "white_label" ? (
            <span
              data-operator-label
              className="text-[12px] text-[#6b7280] night:text-white/50"
            >
              · {user.operator_label || "no partner company"}
            </span>
          ) : null}
          {/* G397：另外也是司机 / 导游，用 Driver / Guide 本来的颜色加「+」，只是标签不是按钮。
              本身就是外勤角色、partner、待注册的人不出。 */}
          {hasFieldExtras(user)
            ? (user.field_roles ?? []).map((k) => (
                <span
                  key={k}
                  data-field-tag={k}
                  className={cn(BADGE_CLASS, ROLE_STYLES[k].badgeClass)}
                >
                  + {ROLE_STYLES[k].label}
                </span>
              ))
            : null}
        </div>
        {extra?.onAlsoWorksAs && hasFieldExtras(user) ? (
          <button
            type="button"
            data-also-link
            onClick={extra.onAlsoWorksAs}
            className="mt-1 cursor-pointer border-0 bg-transparent p-0 text-[11.5px] text-[#1f4e79] underline night:text-sky-300"
          >
            Also works as…
          </button>
        ) : null}
        {/* partner 的角色不能在这里改（后端 400）：类型在 Edit 框里的 Account type 换（只给 Super Admin）。 */}
      </td>
    ),
    status: (
      <td className="px-4 py-3.5">
        <StatusBadge user={user} />
        <div
          data-joined
          className="mt-1 text-[11.5px] whitespace-nowrap text-[#6b7280] night:text-white/45"
        >
          {pending
            ? `Invited by ${user.created_by || "—"}`
            : `Joined ${formatJoinedDate(user)}${user.created_by ? ` · by ${user.created_by}` : ""}`}
        </div>
        {user.stay_signed_in ? (
          <div
            data-stay-signed-in
            className="mt-0.5 text-[11.5px] whitespace-nowrap text-[#4b5563] night:text-white/55"
          >
            Stays signed in
          </div>
        ) : null}
      </td>
    ),
    teams: (
      <td className="px-4 py-3.5">
        <TeamChips
          user={user}
          teamsById={teamsById}
          unavailable={teamsUnavailable}
          onClick={
            // 改不了这个人（G212 can_edit = false）：团队照样显示，点不开。
            user.can_edit === false
              ? undefined
              : () => actions.onAssignTeams(user)
          }
        />
      </td>
    ),
    access: (
      <td className="px-4 py-3.5 text-[13px] whitespace-nowrap tabular-nums">
        {extra?.access ?? MUTED}
      </td>
    ),
    duties: (
      <td className="max-w-[220px] px-4 py-3.5 text-[13px] text-[#4b5563] night:text-white/55">
        {extra?.duties ?? MUTED}
      </td>
    ),
    home: (
      <td className="px-4 py-3.5 text-[13px]">{extra ? extra.home : null}</td>
    ),
  };

  const renewed = pending && !!extra?.inviteRenewed;
  return (
    <>
      <tr
        className={cn(
          // 有灰字时分隔线画在灰字那一行下面，看起来是同一行。
          !renewed && "border-b border-[#f3f4f6] night:border-white/10",
          !pending && !user.is_active && "opacity-55",
        )}
      >
        {columns.map((key) => (
          <Fragment key={key}>{cells[key]}</Fragment>
        ))}

        <td className="px-4 py-3.5">
          <div className="flex justify-center gap-2">
            {/* 待注册的人也能 Edit（Annie 2026-11-05 选 A）：改了权限 / 账号类型后端换新链接，见下面灰字。 */}
            {extra?.onEdit && !user.is_self && role !== "superadmin" ? (
              <button
                type="button"
                onClick={extra.onEdit}
                className={cn(
                  SMALL_BUTTON_CLASS,
                  "border border-[#e5e7eb] bg-[#f3f4f6] px-3 font-medium text-[#1a1a1a] night:border-white/10 night:bg-white/[.07] night:text-white/75",
                )}
              >
                Edit
              </button>
            ) : extra?.onEditContact ? (
              <button
                type="button"
                data-edit-contact
                onClick={extra.onEditContact}
                className={cn(
                  SMALL_BUTTON_CLASS,
                  "border border-[#e5e7eb] bg-[#f3f4f6] px-3 font-medium whitespace-nowrap text-[#1a1a1a] night:border-white/10 night:bg-white/[.07] night:text-white/75",
                )}
              >
                Edit contact
              </button>
            ) : null}
            <RowActions user={user} role={role} busy={busy} actions={actions} />
          </div>
        </td>
      </tr>
      {renewed ? (
        <tr
          data-invite-renewed
          className="border-b border-[#f3f4f6] night:border-white/10"
        >
          <td
            colSpan={columns.length + 1}
            className="px-4 pt-0 pb-3 text-[12px] text-[#6b7280] night:text-white/50"
          >
            {/* 跟名字对齐（头像 38px + 间距 12px）；表格比屏幕宽时贴着左边不跟着滚走（手机上也看得到）。 */}
            <div className="sticky left-4 w-fit max-w-[calc(100vw-80px)] pl-[50px]">
              The old invite link no longer works. Click Copy Link and send the
              new one.
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}

function RoleSelect({
  user,
  roles,
  onChange,
}: {
  user: AdminUser;
  roles: readonly AssignableRole[];
  onChange: (user: AdminUser, role: AssignableRole) => void;
}) {
  const role = normalizeRole(user.role);
  return (
    // 受控：值始终是后端的当前角色；选了新值只打开确认框，取消后自然回到原值。
    <SelectMenu
      aria-label={`Role for ${displayNameOf(user)}`}
      value={String(role)}
      options={[
        ...roles.map((option) => ({
          value: String(option),
          label: String(ROLE_STYLES[option].label),
        })),
      ]}
      onChange={(picked) => {
        const next = picked;
        if (isAssignableRole(next) && roles.includes(next) && next !== role) {
          onChange(user, next);
        }
      }}
      className={cn(
        "cursor-pointer rounded-[20px] border border-[#d1d5db] bg-paper px-2 py-[3px] text-[12px] font-semibold night:border-white/10 night:bg-white/[.04]",
        ROLE_STYLES[role].textClass,
      )}
    />
  );
}

function StatusBadge({ user }: { user: AdminUser }) {
  if (isPending(user)) {
    return (
      <span
        className={cn(
          BADGE_CLASS,
          "bg-[#fef9c3] text-[#854d0e] night:bg-amber-400/10 night:text-amber-200",
        )}
      >
        ⏳ Pending
      </span>
    );
  }
  if (user.is_active) {
    return (
      <span
        className={cn(
          BADGE_CLASS,
          "bg-[#dcfce7] text-[#166534] night:bg-emerald-400/10 night:text-emerald-300",
        )}
      >
        ● Active
      </span>
    );
  }
  return (
    <span
      className={cn(
        BADGE_CLASS,
        "bg-[#f3f4f6] text-[#1a1a1a] night:bg-white/[.07] night:text-white/55",
      )}
    >
      ○ Inactive
    </span>
  );
}

function TeamChips({
  user,
  teamsById,
  unavailable,
  onClick,
}: {
  user: AdminUser;
  teamsById: ReadonlyMap<number, Team>;
  unavailable: boolean;
  /** 没有 = 只显示，不能点（改不了这个人）。 */
  onClick?: () => void;
}) {
  // partner 不进任何团队（同 Team 页「Not for external partners」）；团队读不了时也只写「—」。
  if (isPartner(user) || unavailable) {
    return (
      <span className="text-[12px] text-[#9ca3af] night:text-white/35">—</span>
    );
  }
  const teams = user.team_ids
    .map((id) => teamsById.get(id))
    .filter((team): team is Team => team !== undefined);

  if (!onClick) {
    return teams.length === 0 ? (
      <span className="text-[12px] text-[#9ca3af] night:text-white/35">—</span>
    ) : (
      <span className="flex flex-wrap items-center gap-[5px]">
        {teams.map((team) => (
          <span
            key={team.id}
            className="rounded-[12px] border px-[9px] py-0.5 text-[12px] font-semibold"
            style={{
              color: team.color,
              backgroundColor: `${team.color}22`,
              borderColor: `${team.color}55`,
            }}
          >
            {team.name}
          </span>
        ))}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      title="Assign teams"
      className="flex cursor-pointer flex-wrap items-center gap-[5px] text-left focus-visible:ring-2 focus-visible:ring-stone-400 focus-visible:outline-none"
    >
      {teams.length === 0 ? (
        <span className="text-[12px] text-[#1a1a1a] night:text-white/35">
          + Add
        </span>
      ) : (
        teams.map((team) => (
          <span
            key={team.id}
            className="rounded-[12px] border px-[9px] py-0.5 text-[12px] font-semibold"
            style={{
              color: team.color,
              backgroundColor: `${team.color}22`,
              borderColor: `${team.color}55`,
            }}
          >
            {team.name}
          </span>
        ))
      )}
    </button>
  );
}

/** 只有 admin 看得到这页；自己的账号、superadmin、已停用的账号灰掉，鼠标移上去写后端的原话。 */
function ResetPasswordButton({
  user,
  role,
  onClick,
}: {
  user: AdminUser;
  role: UserRole;
  onClick: (user: AdminUser) => void;
}) {
  const reason = user.is_self
    ? "Cannot generate a reset link for your own account"
    : role === "superadmin"
      ? "Cannot reset a superadmin account's password"
      : !user.is_active
        ? "Cannot generate a reset link for an inactive account"
        : undefined;
  return (
    <button
      type="button"
      onClick={() => onClick(user)}
      disabled={reason !== undefined}
      title={reason}
      className={cn(
        SMALL_BUTTON_CLASS,
        "border border-[#e5e7eb] bg-paper px-3 font-medium text-[#1a1a1a] night:border-white/10 night:bg-white/[.07] night:text-white/75",
      )}
    >
      Reset password
    </button>
  );
}

function RowActions({
  user,
  role,
  busy,
  actions,
}: {
  user: AdminUser;
  role: UserRole;
  busy: boolean;
  actions: UserRowActions;
}) {
  // 自己那一行：Reset password 灰着（同现在）+ ✏️ Name（preview v3 ②「自己：Reset password（灰掉）· ✏️ Name」，
  // admin「同左」；后端自己的显示名照旧能改）。
  if (user.is_self) {
    return (
      <>
        <ResetPasswordButton
          user={user}
          role={role}
          onClick={actions.onResetPassword}
        />
        <button
          type="button"
          onClick={() => actions.onEditName(user)}
          className={cn(
            SMALL_BUTTON_CLASS,
            "border border-[#e5e7eb] bg-[#f3f4f6] px-3 font-medium text-[#1a1a1a] night:border-white/10 night:bg-white/[.07] night:text-white/75",
          )}
        >
          ✏️ Name
        </button>
      </>
    );
  }

  // 后端对 superadmin 的停用 / 恢复 / 删除一律 400，这里不显示这些按钮；改显示名不受限。
  const protectedAccount = role === "superadmin";

  // G212 B6 / B7：后端说改不了（同级 admin、Super Admin、范围外的邀请）⇒ 行上只写后端的原话，不出改的键；
  // 有链接（invite_token）的邀请照旧能 Copy Link。Super Admin 账号照 preview v3 留 ✏️ Name。
  if (user.can_edit === false) {
    return (
      <>
        {isPending(user) && user.invite_token ? (
          <CopyLinkButton user={user} onCopy={actions.onCopyLink} />
        ) : null}
        <span
          data-edit-block
          className="text-[12px] whitespace-nowrap text-[#9ca3af] night:text-white/45"
        >
          🔒 {user.edit_block_reason || "View only"}
        </span>
        {protectedAccount && !isPending(user) ? (
          <button
            type="button"
            onClick={() => actions.onEditName(user)}
            className={cn(
              SMALL_BUTTON_CLASS,
              "border border-[#e5e7eb] bg-[#f3f4f6] px-3 font-medium text-[#1a1a1a] night:border-white/10 night:bg-white/[.07] night:text-white/75",
            )}
          >
            ✏️ Name
          </button>
        ) : null}
      </>
    );
  }

  // 行上的 🗑 只剩取消待接受的邀请（还不是账号，admin 也能用）。彻底删除账号搬进 Edit 框最下面、
  // 只给 Super Admin（Annie 2026-10-28：「delete不用这么麻烦，就把它放在权限的选择页，在最下面设置个删除键」）。
  if (isPending(user)) {
    return (
      <>
        {user.invite_token ? (
          <CopyLinkButton user={user} onCopy={actions.onCopyLink} />
        ) : null}
        {protectedAccount ? null : (
          <button
            type="button"
            onClick={() => actions.onDelete(user)}
            disabled={busy}
            title="Cancel this invite"
            className={BIN_BUTTON_CLASS}
          >
            🗑 Cancel invite
          </button>
        )}
      </>
    );
  }

  if (user.is_active) {
    return (
      <>
        <ResetPasswordButton
          user={user}
          role={role}
          onClick={actions.onResetPassword}
        />
        <button
          type="button"
          onClick={() => actions.onEditName(user)}
          className={cn(
            SMALL_BUTTON_CLASS,
            "border border-[#e5e7eb] bg-[#f3f4f6] px-3 font-medium text-[#1a1a1a] night:border-white/10 night:bg-white/[.07] night:text-white/75",
          )}
        >
          ✏️ Name
        </button>
        {protectedAccount ? null : (
          <button
            type="button"
            onClick={() => actions.onDeactivate(user)}
            className={cn(
              SMALL_BUTTON_CLASS,
              "border border-[#fed7aa] bg-[#fff4e5] px-3.5 font-semibold text-[#c2410c] night:border-amber-400/30 night:bg-amber-400/10 night:text-amber-200",
            )}
          >
            Deactivate
          </button>
        )}
      </>
    );
  }

  if (protectedAccount) {
    return (
      <ResetPasswordButton
        user={user}
        role={role}
        onClick={actions.onResetPassword}
      />
    );
  }

  return (
    <>
      <ResetPasswordButton
        user={user}
        role={role}
        onClick={actions.onResetPassword}
      />
      <button
        type="button"
        onClick={() => actions.onReactivate(user)}
        disabled={busy}
        className={cn(
          SMALL_BUTTON_CLASS,
          "border border-[#bbf7d0] bg-[#dcfce7] px-3.5 font-semibold text-[#166534] night:border-emerald-400/30 night:bg-emerald-400/10 night:text-emerald-300",
        )}
      >
        {busy ? "Reactivating…" : "Reactivate"}
      </button>
    </>
  );
}

function CopyLinkButton({
  user,
  onCopy,
}: {
  user: AdminUser;
  onCopy: (user: AdminUser) => Promise<boolean>;
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  return (
    <button
      type="button"
      onClick={async () => setCopied(await onCopy(user))}
      title="Copy invite link"
      className={cn(
        SMALL_BUTTON_CLASS,
        "border-0 bg-[#f3f4f6] px-3 font-medium text-[#1a1a1a] night:bg-white/[.07] night:text-white/75",
      )}
    >
      {copied ? "✓ Copied" : "📋 Copy Link"}
    </button>
  );
}
