import type { RelayPreviewHotel, RelayPreviewRound } from "@/lib/dispatch-api";

/**
 * Relay preview 顶上的 Summary（Annie 2026-12-28「在relay preview里加一个summary表格，统计1st round和2nd round各酒店的pick up 人数是多少」）：
 * 只把后端已经分好的 rounds[].hotels[].pax 按酒店并成一行，不另数客人，所以每列合计 = 那一轮的 Total Pax。纯逻辑。
 */

export interface RelaySummaryRow {
  key: string;
  hotel: string;
  /** 每一轮的人数，顺序同 rounds；null = 那一轮没有这家酒店。 */
  pax: (number | null)[];
  total: number;
}

export interface RelaySummary {
  /** 轮名（后端 name 去掉「Morning Relay · 」）。 */
  columns: string[];
  rows: RelaySummaryRow[];
  roundTotals: number[];
  total: number;
  /** Need a look：不在 hotels 里，所以没算进表。 */
  notCounted: {
    orders: number;
    /** 有一单没写人数就是 null（加起来会少算），页面改写单数。 */
    pax: number | null;
  };
}

/** "Morning Relay · 1st Round" → "1st Round"。 */
export function shortRoundName(name: string): string {
  return name.split(" · ").pop() || name;
}

/** 同后端 tour_manifest.time_sort_key：'4:35 AM' → 275，读不出的排最后。 */
function timeKey(text: string): number {
  const m = /(\d{1,2}):(\d{2})\s*(am|pm)?/i.exec(text);
  if (!m) return 24 * 60 + 1;
  const ap = (m[3] ?? "").toLowerCase();
  let h = Number(m[1]);
  if (ap === "pm" && h < 12) h += 12;
  else if (ap === "am" && h === 12) h = 0;
  return h * 60 + Number(m[2]);
}

/** 同一家酒店：接客点 id；没有 id 时按酒店文字（同后端 hotel_groups）。 */
const hotelKey = (h: RelayPreviewHotel) =>
  h.location_id
    ? `id:${h.location_id}`
    : `text:${h.hotel.trim().toLowerCase()}`;

export function relaySummary(rounds: RelayPreviewRound[]): RelaySummary {
  const byHotel = new Map<
    string,
    RelaySummaryRow & { time: number; sortName: string }
  >();
  rounds.forEach((round, i) => {
    for (const h of round.hotels) {
      const key = hotelKey(h);
      let row = byHotel.get(key);
      if (!row) {
        row = {
          key,
          hotel: h.hotel_short || h.hotel,
          pax: rounds.map(() => null),
          total: 0,
          time: Infinity,
          sortName: h.hotel.toLowerCase(),
        };
        byHotel.set(key, row);
      }
      row.pax[i] = (row.pax[i] ?? 0) + h.pax;
      row.total += h.pax;
      row.time = Math.min(row.time, timeKey(h.first_pickup));
    }
  });
  const rows = [...byHotel.values()].sort(
    (a, b) =>
      a.time - b.time ||
      (a.sortName < b.sortName ? -1 : a.sortName > b.sortName ? 1 : 0),
  );
  const roundTotals = rounds.map((_, i) =>
    rows.reduce((sum, r) => sum + (r.pax[i] ?? 0), 0),
  );
  const look = rounds.flatMap((r) => r.need_a_look);
  return {
    columns: rounds.map((r) => shortRoundName(r.name)),
    rows,
    roundTotals,
    total: roundTotals.reduce((a, b) => a + b, 0),
    notCounted: {
      orders: look.length,
      pax: look.every((g) => g.pax)
        ? look.reduce((sum, g) => sum + (g.pax ?? 0), 0)
        : null,
    },
  };
}
