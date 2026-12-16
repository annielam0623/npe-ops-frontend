import { isSendCode } from "@/lib/staff-permissions";
import type { PermModule } from "@/types";

/**
 * Team 页的「档位」（Annie 2026-10-25，preview 第 4 版「动手」）：
 * 每个模块只分 Read only / Read & edit（「所有职权只包括read only，read & edit」）；发送、导出、发布、删除等都算 edit；
 * 分不出看和改的（只有一项，或没有「看」项）只有 None / Full access。
 * 只有一个「看」、本身没有改的行（HR › Schedule、HR › Working Record，2026-12-15）是 None / Read only。
 * 后端仍按单项存（perm_user_items）：选档 = 把这一行的项换成对应的一组；读回来由项算档，对不上的是 custom，原样保留。
 */

export type AccessKind = "read-edit" | "on-off" | "read-only";
export type AccessLevel = "none" | "read" | "edit" | "custom";

export interface AccessRow {
  key: string;
  /** 所属模块（「Not active yet」看它的 wired）。 */
  module: string;
  label: string;
  kind: AccessKind;
  /** Read only 包含的项（on-off 为空）。 */
  read: string[];
  /** Read & edit / Full access 包含的项。 */
  all: string[];
  /**
   * 只有 Admin / Super Admin 账号能给（138 Payroll，后端 ADMIN_UP_ONLY_ITEMS；Annie V4 题 2 A）：
   * 别的账号这一行除了 None 都灰掉、标「Admin only」，后端也 400。
   */
  adminOnly?: boolean;
  /** Settings 组里的小标题（HR 四行放在「Human Resource」下面）；同一小标题的行挨着放。 */
  section?: string;
  /**
   * 这一行的「改」不在这一行勾，而是别的行的一项（HR › Schedule 的改 = Staff Schedule › Read & edit 的 schedule.edit）。
   * 页面只显示有没有、带链接跳到那一行；这一行本身不改那一项（选档、Qd 灰掉都不算它）。
   */
  editFrom?: {
    code: string;
    rowKey: string;
    rowLabel: string;
    itemLabel: string;
  };
  /** 还要页面开关放行（HR › Working Record：hr_working_record）。 */
  needsSwitch?: "hr_working_record";
}

export interface AccessGroup {
  /** 一个模块一行；Settings 是一组多行。 */
  kind: "row" | "group";
  key: string;
  label: string;
  module: string;
  rows: AccessRow[];
}

/** 改报价价目表（含活动日历）不归 My Workspace 的 Full access（Annie「Full 不含改价目表」），放进 Settings 单独一行。 */
const RATES_ITEM = "quotation.rates_edit";

/** Tasks 的 Read only 只看自己的（Annie「看自己的」）。 */
/**
 * Team 页上的行名改写（后端 17 定：messages.view / messages.reply 就是「站外 = 客人对话」，
 * 站内 Team Board 以后另加两项）。只改这一页的标签，catalog 原样。
 */
const LABEL_OVERRIDES: Readonly<Record<string, string>> = {
  messages: "Guest messages",
};

const READ_OVERRIDES: Readonly<Record<string, string[]>> = {
  tasks: ["tasks.view_own"],
};

/** 每行下面的固定说明。 */
export const ACCESS_NOTES: Readonly<Record<string, string>> = {
  report:
    "Everyone can edit the report entries they logged themselves. Read & edit adds Edit report entries: edit everyone's report entries.",
};

/** 导游工资两项合成一行 Payroll（None / Read only / Read & edit），只有 Admin 能给。 */
const PAYROLL_PREFIX = "settings.payroll.";

/**
 * HR 四页签分开划权限（Annie 2026-12-15「HR权限都动手」，preview 4XLq5tPzccajbdWGLqxiQZ，后端 v205）：
 * Settings 组里「Human Resource」小标题下四行 Profile / Schedule / Working Record / Payroll。
 * Profile = settings.hr.view / edit；Schedule、Working Record 各只有一个「看」（None / Read only）；Payroll 照旧。
 */
const HR_PREFIX = "settings.hr.";
export const HR_SCHEDULE_VIEW = "settings.hr.schedule.view";
export const HR_RECORD_VIEW = "settings.hr.record.view";
/** HR › Schedule 的改 = Staff Schedule 那一行的这一项（同一个勾不放两处）。 */
const SCHEDULE_EDIT = "schedule.edit";
const HR_SECTION = "Human Resource";
const isHrCode = (code: string) =>
  code.startsWith(HR_PREFIX) || code.startsWith(PAYROLL_PREFIX);
/** 只有 Admin / Super Admin 账号能给的项（Payroll 两项）。 */
export const isAdminOnlyCode = (code: string) =>
  code.startsWith(PAYROLL_PREFIX);

const isView = (code: string) => /\.view(_own|_all)?$/.test(code);

function moduleRow(
  mod: PermModule,
  codes: string[],
  key = mod.code,
): AccessRow {
  const read = (READ_OVERRIDES[mod.code] ?? codes.filter(isView)).filter((c) =>
    codes.includes(c),
  );
  const split = read.length > 0 && read.length < codes.length;
  return {
    key,
    module: mod.code,
    label: LABEL_OVERRIDES[mod.code] ?? mod.display_name,
    kind: split ? "read-edit" : "on-off",
    read: split ? read : [],
    all: codes,
  };
}

/** 一行的「看」和「改」：多于一项分 Read only / Read & edit，只有一项是 Full access。 */
function splitRow(codes: string[]): Pick<AccessRow, "kind" | "read" | "all"> {
  const split = codes.length > 1;
  return {
    kind: split ? "read-edit" : "on-off",
    read: split ? codes.filter(isView) : [],
    all: codes,
  };
}

/** Settings 组「Human Resource」小标题下的四行（catalog 里没有的项那一行就不出）。 */
function buildHrRows(modules: PermModule[], codes: string[]): AccessRow[] {
  const rows: AccessRow[] = [];
  const base = { module: "settings", section: HR_SECTION } as const;
  const profile = codes.filter(
    (c) =>
      c.startsWith(HR_PREFIX) && c !== HR_SCHEDULE_VIEW && c !== HR_RECORD_VIEW,
  );
  if (profile.length) {
    rows.push({
      ...base,
      key: "settings.hr",
      label: "Profile",
      ...splitRow(profile),
    });
  }
  if (codes.includes(HR_SCHEDULE_VIEW)) {
    const scheduleMod = modules.find(
      (m) =>
        m.code !== "settings" && m.items.some((i) => i.code === SCHEDULE_EDIT),
    );
    rows.push({
      ...base,
      key: HR_SCHEDULE_VIEW,
      label: "Schedule",
      kind: "read-only",
      read: [HR_SCHEDULE_VIEW],
      all: [HR_SCHEDULE_VIEW],
      ...(scheduleMod
        ? {
            editFrom: {
              code: SCHEDULE_EDIT,
              rowKey: scheduleMod.code,
              rowLabel:
                LABEL_OVERRIDES[scheduleMod.code] ?? scheduleMod.display_name,
              itemLabel:
                scheduleMod.items.find((i) => i.code === SCHEDULE_EDIT)
                  ?.display_name ?? SCHEDULE_EDIT,
            },
          }
        : {}),
    });
  }
  if (codes.includes(HR_RECORD_VIEW)) {
    rows.push({
      ...base,
      key: HR_RECORD_VIEW,
      label: "Working Record",
      kind: "read-only",
      read: [HR_RECORD_VIEW],
      all: [HR_RECORD_VIEW],
      needsSwitch: "hr_working_record",
    });
  }
  const payroll = codes.filter((c) => c.startsWith(PAYROLL_PREFIX));
  if (payroll.length) {
    rows.push({
      ...base,
      key: "settings.payroll",
      label: "Payroll",
      ...splitRow(payroll),
      adminOnly: true,
    });
  }
  return rows;
}

/** 去掉「Settings: 」前缀，组里每页只写页名。 */
function settingsLabel(name: string) {
  return name.replace(/^Settings:\s*/i, "");
}

/** 由后端 catalog 排出页面上的行；以后迁移加了项，自动落进它模块的那一行（Settings 新项各占一行）。 */
export function buildAccessGroups(modules: PermModule[]): AccessGroup[] {
  const groups: AccessGroup[] = [];
  let ratesLabel: string | null = null;
  for (const mod of modules) {
    const codes = mod.items.map((i) => i.code);
    if (mod.code === "settings") {
      const rows: AccessRow[] = [];
      const hrRows = buildHrRows(modules, codes);
      for (const item of mod.items) {
        if (isHrCode(item.code)) {
          // 四行一起放在第一个 HR 项的位置。
          rows.push(...hrRows.splice(0));
          continue;
        }
        rows.push({
          key: item.code,
          module: "settings",
          label: settingsLabel(item.display_name),
          kind: "on-off",
          read: [],
          all: [item.code],
        });
      }
      groups.push({
        kind: "group",
        key: "settings",
        label: mod.display_name,
        module: "settings",
        rows,
      });
      continue;
    }
    let own = codes;
    if (codes.includes(RATES_ITEM)) {
      own = codes.filter((c) => c !== RATES_ITEM);
      ratesLabel =
        mod.items.find((i) => i.code === RATES_ITEM)?.display_name ?? null;
    }
    if (own.length) {
      const row = moduleRow(mod, own);
      groups.push({
        kind: "row",
        key: row.key,
        label: row.label,
        module: mod.code,
        rows: [row],
      });
    }
  }
  if (ratesLabel !== null) {
    const settings = groups.find((g) => g.key === "settings");
    const row: AccessRow = {
      key: RATES_ITEM,
      module: "settings",
      label: "Quotation rates (rate card and event calendar)",
      kind: "on-off",
      read: [],
      all: [RATES_ITEM],
    };
    if (settings) {
      settings.rows.push(row);
    } else {
      groups.push({
        kind: "row",
        key: RATES_ITEM,
        label: row.label,
        module: "settings",
        rows: [row],
      });
    }
  }
  return groups;
}

/**
 * 只给内部员工的项（partner 不能发送，Annie 2026-10-27 Q1–Q3 全按推荐「动手」）：catalog 带了 `staff_only`
 * 就按它，一项都没带（后端 d7 还没上线）时按 `isSendCode`（对外发送的 7 项，同 partner 页面藏键的规则）。
 */
export function staffOnlyCodes(modules: readonly PermModule[]): Set<string> {
  const flagged = modules.some((m) =>
    m.items.some((i) => i.staff_only !== undefined),
  );
  return new Set(
    modules.flatMap((m) =>
      m.items
        .filter((i) => (flagged ? i.staff_only === true : isSendCode(i.code)))
        .map((i) => i.code),
    ),
  );
}

/** 这一行里只给内部员工的项。 */
export function staffOnlyIn(
  row: AccessRow,
  staffOnly: ReadonlySet<string> | undefined,
): string[] {
  return staffOnly ? row.all.filter((c) => staffOnly.has(c)) : [];
}

/**
 * partner 的这一行没有「Read & edit / Full access」可选：去掉发送项以后，除了「看」没别的了
 * （Broadcasting、Messages 这种只有看 + 发送的模块，partner 只能 None / Read only）。
 */
export function editLockedFor(
  row: AccessRow,
  staffOnly: ReadonlySet<string> | undefined,
): boolean {
  const send = staffOnlyIn(row, staffOnly);
  if (send.length === 0) {
    return false;
  }
  return row.all.length - send.length <= row.read.length;
}

/**
 * 这一行现在是哪一档。传了 `staffOnly`（partner）时：勾着任何发送项 = custom（Q2：照实显示，保存时去掉）；
 * 其余按去掉发送项后的那一组算，Read & edit 就是「看 + 改，不含发送」。
 */
export function levelOf(
  row: AccessRow,
  items: ReadonlySet<string>,
  staffOnly?: ReadonlySet<string>,
): AccessLevel {
  const send = staffOnlyIn(row, staffOnly);
  if (send.some((c) => items.has(c))) {
    return "custom";
  }
  const all = row.all.filter((c) => !send.includes(c));
  const have = all.filter((c) => items.has(c)).length;
  if (have === 0) {
    return "none";
  }
  if (have === all.length) {
    if (row.kind === "read-only") return "read";
    // partner 只剩「看」的行：全勾 = Read only（没有 Read & edit 可选）。
    return send.length &&
      row.kind === "read-edit" &&
      all.length === row.read.length
      ? "read"
      : "edit";
  }
  if (
    row.kind === "read-edit" &&
    have === row.read.length &&
    row.read.every((c) => items.has(c))
  ) {
    return "read";
  }
  return "custom";
}

/** 选一档：先清掉这一行的项，再放进这一档的项（其他行不动）。传了 `staffOnly`（partner）时发送项不放进去。 */
export function withLevel(
  row: AccessRow,
  level: Exclude<AccessLevel, "custom">,
  items: ReadonlySet<string>,
  staffOnly?: ReadonlySet<string>,
): Set<string> {
  const next = new Set(items);
  for (const c of row.all) {
    next.delete(c);
  }
  for (const c of level === "edit"
    ? row.all
    : level === "read"
      ? row.read
      : []) {
    if (!staffOnly?.has(c)) {
      next.add(c);
    }
  }
  return next;
}

export const LEVEL_OPTIONS: Readonly<
  Record<
    AccessKind,
    readonly { level: "none" | "read" | "edit"; label: string }[]
  >
> = {
  "read-edit": [
    { level: "none", label: "None" },
    { level: "read", label: "Read only" },
    { level: "edit", label: "Read & edit" },
  ],
  "on-off": [
    { level: "none", label: "None" },
    { level: "edit", label: "Full access" },
  ],
  // 只有一个「看」、没有改（HR › Schedule、Working Record）：写 Read only，不写 Full access（preview 定）。
  "read-only": [
    { level: "none", label: "None" },
    { level: "read", label: "Read only" },
  ],
};

export interface AccessSummary {
  /** 有任何权限的模块数（Settings 算一个）。 */
  modules: number;
  /** 只读的模块数。 */
  readOnly: number;
  /** 和档位对不上的行数。 */
  custom: number;
}

export function summarize(
  groups: AccessGroup[],
  items: ReadonlySet<string>,
  staffOnly?: ReadonlySet<string>,
): AccessSummary {
  const out: AccessSummary = { modules: 0, readOnly: 0, custom: 0 };
  for (const group of groups) {
    const levels = group.rows.map((r) => levelOf(r, items, staffOnly));
    if (levels.some((l) => l !== "none")) {
      out.modules += 1;
    }
    out.custom += levels.filter((l) => l === "custom").length;
    if (group.kind === "row" && levels[0] === "read") {
      out.readOnly += 1;
    }
  }
  return out;
}
