# G477 v1.3 DOR Lunch: staff meals API (backend main 4791f84f)

Sent by 后端子窗口-84 on 2026-12-25. Replaces the v1.2 crew_* fields (1148f02c; see G477_v12_lunch_api.md for the other fields). Old confirmed snapshots still read correctly. **Superseded for guide Confirm and staff blocks by G477_v14_lunch_two_blocks_api.md (backend 9d594e93).**

## 1. Per bus fields

These appear in GET lunch-day buses[], GET lunch-range rows and the report detail lunch{}.

- `staff_default: [{name, role, hr_id}]`
  - Built from the Bus Manifest bus:
    - guide and driver are different people ⇒ 2 entries (guide, driver);
    - the same person ⇒ 1 entry (driver_guide);
    - only one of them assigned ⇒ 1 entry;
    - neither ⇒ [].
  - If the bus is no longer on the Bus Manifest, the list comes from the confirmed snapshot.
  - `hr_id` is always null for now.
- `driver_is_guide: bool`
- `staff_final: [{name, role, meal}] | null`
  - The staff saved by the last confirm.
  - null when the bus is not confirmed, or when it was confirmed before v1.2.
- `staff_totals: {count, turkey, veggie, beef, unpicked}`
  - The staff used by the receipt check: `staff_final`, or `staff_default` (all counted as unpicked) when there is no final.
- `crew_changed: bool`
  - true when the names in `staff_default` differ from those in `staff_final` (case-insensitive). An added "other" person also makes it true.
  - false when the bus is not confirmed or is no longer on the Bus Manifest.
- The `final` and guide brief objects carry `staff` (= `staff_final`). It replaces `crew`.

## 2. POST lunch-day confirm (staff Confirm)

Body: `{date, manifest_id, bus_key, staff?}`

`staff: [{name, role, meal}]` is optional:
- left out or null ⇒ `staff_default` is stored, every meal null;
- `[]` ⇒ 0 staff.

Validation rules (400 `{"detail": ...}`, nothing saved):

| Rule | Error detail |
| --- | --- |
| `staff` must be a list | "Driver & guide must be a list of people." |
| At most 9 people | "Driver & guide: at most 9 people." |
| Only the keys name, role, meal | "Each driver / guide needs only name, role and meal." |
| `name`: 1–60 characters after trimming | "Each driver / guide needs a name of 1 to 60 characters." |
| `role`: guide \| driver \| driver_guide \| other | "Driver / guide role must be guide, driver, driver_guide or other." |
| `meal`: turkey \| veggie \| beef \| null | "Driver / guide meal must be turkey, veggie, beef or empty." |

Response: `{report_id, final: {by, at, totals, role, staff}}`

Other effects:
- The guide-page Confirm lunch has no front-end change. If the bus was confirmed before with staff saved, the saved staff (name / role / meal) are kept and only the guest meals are updated from the Bus Manifest; if it was never confirmed, it stores `staff_default` with every meal null. A crew change on the schedule also keeps the saved staff, and `crew_changed` lights up (backend 87a28fdc, Annie 12-25 「导游Confirm保留员工餐，不要清空」).
- The update line reads "Driver & guide 3 (1 Turkey, 1 Beef, 1 not picked)".
- action_log records the staff list before and after.

## 3. Receipt check (Q2 A)

Applies to the detail `guide_vs_receipt`, `lunch_flags.differences` and lunch-day `differences`.

- **Each flavor:** `receipt[k] == guests[k] + staff who picked k`.
- **Total:** `receipt sum == guest sum + staff count`. Staff with meal null count toward the total only.
- **`guide_vs_receipt`:** `{same, delta (receipt − guests per flavor), total_delta, expected {total, turkey, veggie, beef}, mismatch {turkey, veggie, beef: bool}, staff (count)}`. `short` and `crew` are removed.
- **Detail `compare`:** gains `expected {total, turkey, veggie, beef}`; null when there is no receipt.

Consequences:
- While any staff meal is null, `same` is never true, so the bus stays red until staff pick the meals in the DOR detail.
- A guide Confirm made after a staff Confirm keeps the saved staff meals (backend 87a28fdc).

## 4. Unchanged

- Q3 C: no change; `unresolved_counts` is the same as before.
- Q4 A: no change; Ordered counts guests only.

## 5. Display

Names may contain markup or control characters. Escape them when displaying (security-auditor SA-3).
