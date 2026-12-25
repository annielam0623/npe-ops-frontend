# G477 v1.2 DOR Lunch — backend interface (后端子窗口-84)

On main: 1148f02c (Railway auto-deploys). code-reviewer + security-auditor PASS.
Note for the detail page (GET /{id}): `lunch` has crew_default / driver_is_guide / crew_people / crew_final / crew_final_people / crew_changed (no follow_up there; the report itself already has follow_up).

## 1. Per-bus fields (all three places: GET lunch-day `buses[]`, GET lunch-range `groups[].buses[]`, GET /api/operation-reports/{id} `lunch`)
New keys, added next to the existing ones (no existing key changed or removed):
| key | type | meaning |
|---|---|---|
| `crew_default` | int 0/1/2 or null | Default count from the Bus Manifest bus: guide + driver are different people ⇒ 2; same person, or only one assigned ⇒ 1; nobody ⇒ 0. null only when the bus is gone from the Bus Manifest and there is no snapshot |
| `driver_is_guide` | bool | Same person drives and guides |
| `crew_people` | list of {name, role: guide\|driver\|driver_guide\|"", meal: null} | The default people behind crew_default |
| `crew_final` | int or null | Count saved at the last Confirm (null = not confirmed, or confirmed before v1.2) |
| `crew_final_people` | list or null | People saved at the last Confirm (meal is null for now) |
| `crew_changed` | bool | crew_final ≠ the current crew_default |
| `follow_up` | {id, username, display_name} or null | lunch-day and lunch-range only (same shape as the DOR list) |
`final.crew` (inside the existing `final` / `guide` brief) = the same count as crew_final.

## 2. POST /api/operation-reports/lunch-day/confirm
Body: `{date, manifest_id, bus_key, crew?}`
- `crew` omitted / null ⇒ the default people are saved.
- `crew` int 0–9 ⇒ saved as that many people: the default people first, then blank ones.
- Anything else (10, -1, "2", true, 2.0) ⇒ 400 `{"detail": "Driver & guide must be 0 to 9."}`
- Reserved for v1.3 (accepted now, no need to use it): a list of up to 9 `{name, role, meal}`, meal = turkey/veggie/beef/null.
- Permissions unchanged: report.edit required; partner gets 403.
- Response: `{report_id, final}`, where `final.crew` = the count.
- The guide / Driver&Guide page Confirm lunch saves the default people.

## 3. Receipt check (Q2-A as worded by 81; same rule in lunch-day `differences`, lunch_flags.differences, detail)
Detail `lunch.guide_vs_receipt` (and `compare.receipt_delta` is unchanged) now has:
`{same, delta{turkey,veggie,beef} (= receipt − guests), total_delta (= receipt total − (guests total + crew)), short{turkey,veggie,beef}, crew}`
- Red when `total_delta ≠ 0` or any `short[k]`. `short[k]` = receipt < guests + crew who picked that meal (nobody picks today ⇒ receipt < guests).
- Crew used: the count from the last Confirm; if not confirmed (or confirmed before v1.2), the current Bus Manifest default.

## 4. GET /api/operation-reports/lunch-range (new)
Query: `from`, `to` (YYYY-MM-DD; default 12-17 .. today; clamped to 12-17 .. today), `status` (open / in_progress / resolved, comma-separated; empty or `all` = all), `tour` (manifest_id), `follow_up_user_id` (number or `none`), `q` (tour name / bus # / guide / driver), `limit` (groups, default 20, max 100), `offset`.
Permission: same as lunch-day (report.view; partner can read, receipts as totals only).
Response:
```
{from, to, start_date, limit, offset,
 total,                     // number of groups (tour date × tour) after filters
 can_confirm, can_upload,   // same meaning as lunch-day (every date in range is ≤ today)
 groups: [{date, manifest_id, tour, buses: [ <same per-bus object as lunch-day> ]}],   // today first, then newest date first; within a date, by tour name
 counts: {unresolved, tours: [{manifest_id, tour, unresolved}]}}                    // date range only (status / tour / follow-up / q filters ignored)
```
- A bus with no record (today only) counts as status `open` with no follow-up when filtering.
- Errors are 400 `{"detail": "..."}`, e.g. "status must be one or more of: open, in_progress, resolved."

## 5. Q3-C counts (per 81's definition)
- Past days: every bus that carried lunch gets a DOR Lunch row (status open) when it is read. This runs before GET /api/operation-reports and GET lunch-range; it isn't an edit, so nothing goes to the action log.
- Unresolved = rows whose status is open / in_progress / waiting_reschedule, confirmed or not. Today's buses with no record have no row, so they aren't counted. A red receipt on its own doesn't count.
- So `counts_unresolved.lunch` on GET /api/operation-reports, plus the Unresolved filter there, use the same rule as `counts` in lunch-range.
- Side effect: past Lunch rows now show in the DOR list (status Open) until staff set them to Resolved.
