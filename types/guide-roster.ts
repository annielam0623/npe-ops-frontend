/**
 * 7 Days › Guides（G484，方案 v2 2026-12-28）：排导游表和月汇总。
 * 接口：GET / PUT /api/guide-roster、GET /api/guide-availability/month、PUT /api/guide-availability。
 */

/** null = Not answered。 */
export type GuideStatus = "available" | "off" | null;

export interface RosterGuideOption {
  hr_id: number;
  name: string;
  position: "guide" | "both";
}

export interface RosterGuide {
  /** CCL 出名单的日子是 null（不能改）。 */
  plan_id: number | null;
  hr_id: number | null;
  name: string;
  status: GuideStatus;
  driver_guide: boolean;
  /** false = 对不上 HR 里唯一一个人（照原文显示 + Not matched）。 */
  matched: boolean;
}

/** 行的颜色由后端定，前端照用，不自己算。 */
export type RosterRowState =
  "closed" | "no_guests" | "short" | "multi_bus" | "ok";

export interface RosterRow {
  manifest_id: number;
  section: string;
  tour: string;
  fixed: boolean;
  guests: number;
  guests_per_bus: number | null;
  buses: number | null;
  buses_source: "estimate" | "ccl" | "none";
  guides_needed: number | null;
  guides: RosterGuide[];
  notes: string;
  notes_meta: { updated_by: string; updated_at: string } | null;
  running: boolean;
  closed_reason: string;
  state: RosterRowState;
}

export interface RosterDay {
  date: string;
  /** snapshot = 过去的日子，读当晚 11:55 PM 的那一份；missing = 那晚没存到。 */
  basis: "live" | "snapshot" | "missing";
  source: "plan" | "ccl";
  guides_editable: boolean;
  notes_editable: boolean;
  /** 只有填过的人；没列的 = Not answered。 */
  availability: Record<string, "available" | "off">;
  available_unassigned: number[];
  ccl_unread: number;
  rows: RosterRow[];
}

export interface GuideRoster {
  today: string;
  from: string;
  to: string;
  guides: RosterGuideOption[];
  days: RosterDay[];
}

export interface RosterAdd {
  run_date: string;
  manifest_id: number;
  section: string;
  guide_hr_id?: number;
  guide_name?: string;
}

export interface RosterNote {
  date: string;
  manifest_id: number;
  section: string;
  value: string;
}

export interface GuideRosterSave {
  add: RosterAdd[];
  remove: number[];
  notes: RosterNote[];
}

export interface GuideMonthTour {
  manifest_id: number;
  label: string;
  source: "plan" | "ccl";
}

export interface GuideMonthCell {
  status: GuideStatus;
  tours: GuideMonthTour[];
  by_office: boolean;
  updated_by: string | null;
  updated_at: string | null;
}

export interface GuideMonthPerson extends RosterGuideOption {
  cells: Record<string, GuideMonthCell>;
  totals: {
    available: number;
    off: number;
    not_answered: number;
    assigned: number;
  };
}

export interface GuideMonth {
  month: string;
  today: string;
  days: string[];
  days_missing: string[];
  guides: GuideMonthPerson[];
  day_unmatched: Record<
    string,
    { name: string; manifest_id: number; label: string }[]
  >;
  day_totals: Record<
    string,
    { available: number; assigned: number; needed: number }
  >;
}

export interface GuideAvailabilityChange {
  hr_id: number;
  day: string;
  status: "available" | "off";
}

/** GET /api/team/guide-candidates 的一项：HR 里是导游 / 司兼导、还没有登录账号的人。 */
export interface GuideCandidate {
  hr_profile_id: number;
  name: string;
  position: "guide" | "both";
}
