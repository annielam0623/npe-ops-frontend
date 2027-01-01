// fg / fd 两个 mock 共用：一台车的 lunch_check 和 Confirm lunch，照后端 docs/interfaces/crew-meal-2026-12-31.md。
// r.crew = 车上的司机导游；r.meals = 这个团能选的；r.confirm / r.office = 导游确认的 / 办公室改的；r.old = 旧页那种确认（没带 staff）。
// c = {today, cutoff: 过了 5:40 AM 没有, by: 谁确认的, now: 名单现在的份数, noShow: 带餐的 No show 人数}
const LABEL = { beef: "Beef", turkey: "Turkey", veggie: "Veggie" };
const ROLE = { guide: "Tour Guide", driver: "Driver", driver_guide: "Driver Guide", other: "Staff" };
const MSG = {
  lunch_locked: "Lunch is locked. To change it, send a Google message to the office.",
  office_entered: "The office already entered the lunch numbers. To change them, send a Google message to the office.",
  crew_changed: "The guide or driver on this bus changed. Reload the page and pick the meals again.",
};
const count = (t) => ({ turkey: t.turkey, veggie: t.veggie, beef: t.beef, total: t.turkey + t.veggie + t.beef });
const person = (p) => ({ name: p.name, role: p.role, role_label: ROLE[p.role], meal: p.meal || null });
const names = (l) => l.map((p) => `${p.role}|${p.name}`).sort().join();
const isLocked = (r, c) => !!r.office || (!!r.confirm && (c.cutoff || r.confirm.late));

function lunchCheck(r, c) {
  const now = count(c.now), { confirm: guide = null, office = null } = r, locked = isLocked(r, c);
  const last = office || guide;
  const meal = (p) => last?.staff?.find((x) => x.name === p.name && x.role === p.role)?.meal;
  const changed = !!guide && !locked && (JSON.stringify(guide.guests) !== JSON.stringify(now) || guide.noShow !== c.noShow || (!!guide.staff && names(guide.staff) !== names(r.crew)));
  const out = (x) => x && { by: x.by, at: "2026-12-31T05:18:04-08:00", at_label: x.at, guests: x.guests, staff: x.staff && x.staff.map(person) };
  return {
    can_confirm: c.today, confirmed_label: guide ? `Confirmed by ${guide.by} at ${guide.at}` : r.old || "", receipts: 0, no_show_changed: false,
    state: office ? "office" : !guide ? "open" : locked ? "locked" : changed ? "changed" : "confirmed",
    locked, after_cutoff: !!c.cutoff, cutoff_label: "5:40 AM",
    crew_confirm: { guide: guide && { ...out(guide), late: !!guide.late }, office: out(office), final: last && { source: office ? "office" : "guide", guests: last.guests, staff: out(last).staff }, locked, changed_after_confirm: changed },
    guests_now: now, not_marked: 0, no_shows_after_lock: locked && guide ? Math.max(0, c.noShow - guide.noShow) : 0,
    staff: r.crew.map((p) => person({ ...p, meal: meal(p) })), meal_options: r.meals.map((key) => ({ key, label: LABEL[key] })),
  };
}
const refuse = (r, c) => { const code = r.office ? "office_entered" : isLocked(r, c) ? "lunch_locked" : ""; return code && [409, { detail: MSG[code], code }]; };
function confirmLunch(r, body, c) {
  const no = refuse(r, c);
  if (no) return no;
  // 不带 staff = 旧页的流程：不锁、没有 state。
  if (!body.staff) { r.old = `Confirmed by ${c.by} at 5:18 AM`; return [200, { ok: true }]; }
  if (names(body.staff) !== names(r.crew)) return [409, { detail: MSG.crew_changed, code: "crew_changed" }];
  if (body.staff.some((p) => Object.keys(p).sort().join() !== "meal,name,role")) return [400, { detail: "Each person needs only name, role and meal." }];
  if (body.staff.some((p) => p.meal && !r.meals.includes(p.meal))) return [400, { detail: "That meal is not on this tour. Reload the page." }];
  r.confirm = { by: c.by, at: c.cutoff ? "5:52 AM" : "5:18 AM", late: !!c.cutoff, guests: count(c.now), staff: body.staff, noShow: c.noShow };
  return [200, { ok: true, same: null, at: "2026-12-31T05:18:04-08:00", lunch_check: lunchCheck(r, c) }];
}
module.exports = { lunchCheck, confirmLunch, refuse };
