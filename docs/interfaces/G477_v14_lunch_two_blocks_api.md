# G477 v1.4 DOR Lunch: two separate blocks (backend main 9d594e93)

Sent by 后端主窗口-ed (interface from 后端子窗口-84) on 2026-12-26. Replaces the guide-Confirm behaviour in G477_v13_lunch_staff_api.md (the v1.3 "guide Confirm resets / keeps staff meals" lines no longer apply; the 4f9bf9d0 "keeps saved staff" rewrite is also superseded).

Annie 12-25: 「导游confirm的数字就放进导游统计的数字，不要去改动其他的，数据就是两块，一块是staff统计的，团出发前的，一块是导游上车之后统计的，两块就单独的」; the 3 proposal questions answered 「照建议」:
- staff can confirm tomorrow's buses ahead of time;
- receipt = guide-block guests + staff-block driver/guide meals;
- no red when the two blocks differ.

## 1. New fields (each bus in lunch-day, and `lunch{}` in the detail GET)

- `staff_block: {by, at, role: "staff", totals: {pax, turkey, veggie, beef}, staff: [{name, role, meal}]} | null`
  - Old Bus Manifest Submits were saved with `role = null`, `staff = null`.
- `guide_block: {by, at, role: "guide" | "driver", totals, staff: null} | null`
- `final` is kept and equals `guide_block` (old name).
- In the detail, `guide` = `guide_block` and `dispatch` = `staff_block` (old names, still sent).
- `staff_final` = `staff_block.staff`.
- `crew_changed`: the crew changed after the staff confirm (compared with the staff block).
- `staff_totals`: the staff counted in the receipt check.
- `guide_not_confirmed` looks at the guide block only. A staff Confirm does not count.

## 2. POST /api/operation-reports/lunch-day/confirm (staff Confirm)

- Body is unchanged from v1.3: `{date, manifest_id, bus_key, staff?: [{name, role, meal}]}` with the same 6 validation errors.
- Response: `{report_id, staff_block, final}`. Here `final` = `staff_block` (old name, NOT the same block as `final` in lunch-day). The front end reads `staff_block`.
- It saves only the staff block. It never touches the guide block.

## 3. Dates

- Tomorrow's buses: `can_confirm = true`, `can_upload = false`.
- The day after tomorrow and later return 400 "You can confirm only up to tomorrow."
- Receipts and the range table still stop at today.

## 4. Guide page Confirm lunch

- Returns `{ok, same: null, at}`.
- Saves the guide block (guest lunches) only. It never changes the staff block or the staff meals.

## 5. Receipt check and comparison

- The receipt is checked against the guide-block guest lunches (or the Bus Manifest when there is no guide block) plus the staff-block driver/guide meals. Red = receipt mismatch only (`guide_vs_receipt.mismatch`).
- The detail `compare.same` / `totals_delta` now compare the staff block with the guide block. Show them side by side only. ⚠️ Never color anything red from them (CR-2).

## 6. Change history

- New action `lunch_staff_confirm`, label "Staff lunch count confirmed".
- `lunch_confirm` is unchanged: "Lunch confirmed on the bus".

## 7. DOR How to use (backend wording, replaces the old "staff meals go back to not picked" sentence)

- "Each bus has two lunch counts, kept apart. Staff count: before the tour leaves, check the guest lunches and pick each driver's and guide's meal in the bus's details, then click Confirm. You can confirm today's and tomorrow's buses, and fix a past day."
- "Guide count: the guide (or the driver who is also the guide) clicks Confirm lunch on the guide page once guests are on the bus. It saves the guest lunches only and never changes the staff count or the staff meals."
- "Each count keeps its last confirm and shows who confirmed it and when. The two counts can differ. That is not marked red."
- "The receipt is checked against the guide's guest lunches (or the Bus Manifest if the guide has not confirmed) plus the staff meals from the staff count. Red means the receipt does not match. Write an Outcome before setting Resolved."
- "Guide did not confirm means the guide never confirmed. A staff Confirm does not count. Receipts can be added for today and past days only."
