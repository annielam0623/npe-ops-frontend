# G480 Guide & Driver Commission — HTTP interface (backend main e73b4b04)

Written from code (app/routers/guide_commission.py = R, app/services/guide_commission.py = S, app/routers/field.py = F, app/routers/sales_report.py = SR). Spot-checked by 后端子窗口-84.

## 0. Common
- Permissions: enter = settings.hr.commission.enter (staff standard); manage = settings.hr.commission.manage (admin/superadmin only, stripped from other roles). Superadmin always passes. No page/widget gate on /api/commission/*.
- Partners: neither permission ⇒ every /api/commission/* call 403 "You do not have permission to do this."
- Error body: {"detail": "<message>"}. 401 "Authentication required"; 403 "Password change required"; 403 "You do not have permission to do this."; 422 FastAPI default (query too long, bad int, body not object); 503 "Could not reach the database. Try again."; business errors 400/403/404 with the message below.
- All /api/commission/* responses: Cache-Control: no-store.

## 1. Row shape (entry_out, S:133-159)
id, order_number, supplier_conf, lead_guest_name, service_date "YYYY-MM-DD"|null, week (Excel WEEKNUM(d,2), not ISO)|null, pax|null, addon_id|null, product_name,
guide {hr_id|null, name, in_hr} | null, driver (same) | null,
status "" | "pending" | "paid", status_label "" | "Pending" | "Paid", source "guide"|"office"|"import",
paid_at ISO|null, paid_by, no_rate bool, created_by, updated_by, created_at, updated_at.
Only with manage (keys ABSENT otherwise, not null): rate "12.50"|null, commission|null, due_guide|null, due_driver|null, supplier_pay ""|"yes"|"debited"|"na", supplier_pay_label ""|"Yes"|"Debited"|"N/A".
Split: guide+driver ⇒ guide half (round half-up), driver remainder; only one ⇒ all to that one.
"pending" is automatic once the row has order number, date, pax, product and a guide or driver.

## 2. HR › Commission
### GET /api/commission/entries — enter
Query (optional): from, to (YYYY-MM-DD), week ("2026-51", WEEKNUM-2, overrides from/to), person ("hr:<id>" | "name:<text>", use summary.person_key), status (pending|paid|blank|"").
→ {can_manage, from, to, rows:[row], summary:[...] (manage only)}
summary item: {person_key, hr_id, name, in_hr, rows, pax, due_guide, due_driver, due, paid, pending} (money as strings).
400: "Use a week like 2026-51." / "Use a week number from 1 to 54." / "{year} has no week {week}." / "Use a date like 2026-12-14 for from." / "Use a date like 2026-12-14 for to." / "'To' can't be before 'from'." / "Pick a person from the list." / "Status must be pending, paid or blank."

### GET /api/commission/entries.csv — manage
Same query/errors. text/csv + BOM, filename commission-{from|start}-{to|end}.csv.
Columns: Supplier Pay NPE?, Order number (CHD#), Supplier Conf., Lead Guest Name, Service Date (MM/DD/YYYY), # of Pax, Product Name, Week #, Tour Guide, Commission Due Guide, Bus Driver, Commission Due Driver, Commission, Status.

### POST /api/commission/entries/save — enter
Body {"rows":[row...]} 1–200 (else 400 "Send 1 to 200 rows."). Each row own savepoint.
Row: no id = create; id = partial update (send only changed keys). Keys: id, order_number (≤60), supplier_conf (≤100), lead_guest_name (≤200), service_date (YYYY-MM-DD|""|null), pax (1–999, ""/null clears), addon_id (int|null), guide/driver ({hr_id}|{name}|null; {name:""} clears), supplier_pay (manage only). Rate is never sent; server looks it up by date.
→ HTTP 200 {"results":[{index, ok:true, changed, warnings:[str], entry:row} | {index, ok:false, status, error}]}
Warnings: "{product_name} has no rate on {date}. Commission stays blank until an admin adds one." / "{order_number} already has a {product_name} row on {date}. Check it is not entered twice."
Per-row errors: 400 "Send the row." · 403 "Only an admin can change Supplier Pay NPE?." · 400 "Unknown field: {key}." · 404 "Row not found. It may have been deleted." · 403 "This row is paid. Only an admin can change it." · 400 "Order number must be text." / "Supplier conf must be text." / "Lead guest name must be text." · 400 "Order number is too long (at most 60 characters)." / "Supplier conf is too long (at most 100 characters)." / "Lead guest name is too long (at most 200 characters)." · 400 "Use a date like 2026-12-14 for the service date." · 400 "# of pax must be a whole number from 1 to 999." · 400 "Pick an add-on from the list." · 404 "Add-on not found." · 400 "{label} ({product_name}) is turned off. Pick another add-on." · 400 "Pick the guide from the list." / "Pick the driver from the list." · 404 "That guide is not in HR any more. Pick again." / "That driver is not in HR any more. Pick again." · 400 "The guide name must be text, at most 200 characters." (same for driver) · 400 "Supplier Pay NPE? must be blank, yes, debited or na." · 400 "A paid row must keep order number, date, pax, add-on and a guide or driver. Change it back to Pending first." · 409 "A guide already reported this add-on for this order on this date. Edit that row instead."
Whole request: 503 "Could not reach the database. Nothing was saved. Try again."

### DELETE /api/commission/entries/{id} — enter
Soft delete → {"deleted": id}. 404 "Row not found. It may have been deleted." · 403 "This row is paid. Only an admin can delete it." (no manage).

### POST /api/commission/entries/paid — manage
Body {"ids":[int], "paid": true|false}. All or nothing. → {"changed":[row with money]} (only rows that changed).
400 "Send paid: true or false." · 400 "Pick 1 to 200 rows." · 404 "Row {id} not found. It may have been deleted." · 400 "{order_number or 'A row'} is missing order number, date, pax, product or a guide / driver, so it can't be paid yet." · 400 "{order_number} has no commission rate, so it can't be paid yet."

### GET /api/commission/lookup?order= — enter
order required ≤60; blank 400 "Enter an order number." → {found, days:[{service_date, week, order_number, lead_guest_name, tour, guide, driver}]} (from Main Manifest + Dispatch; TG or Rezdy number). No match = {found:false, days:[]}.

### GET /api/commission/entries/{id}/history?before=&limit= — enter
limit 1–200 (default 50). → {entries:[{id, at, by, action create|update|delete, label, what, from, to}], next_cursor}. Without manage Rate / Supplier pay hidden (updates touching only those dropped). Bad cursor 400 "That page of the log could not be read. Reload the page."

### GET /api/commission/options — enter
→ {can_manage, addons:[{id, manifest_id, tour, label, product_name, sort_order, active, rate_today?, rates?}] (incl. inactive; rate_today/rates manage only; rates [{id, addon_id, from, rate, created_by}]), guides:[{hr_id,name}], drivers:[{hr_id,name}], supplier_pay:[{value,label}] (4 incl. blank), tours:[{id,name,active}] (manage only)}

### PUT /api/commission/addons — manage
Body {id?, manifest_id, label (≤40), product_name (≤200), sort_order? 0–1000, active?, rate?, from?}. Create needs manifest_id + label + product_name + rate + from. Edit: tour can't change; rate/from not allowed.
→ {changed, addon:{id, tour, label, product_name, sort_order, active} (unchanged save: no id key), rate: first_rate|null}
400 "Send the add-on." · 404 "Add-on not found." · 400 "Pick a tour." · 404 "Tour not found." · 400 "Enter the button text (at most 40 characters)." · 400 "Enter the product name (at most 200 characters)." · 400 "Order must be a whole number from 0 to 1000." · 400 "Active must be true or false." · 400 "Use a date like 2026-12-14 for 'from'." · 400 "Enter the date the rate starts." · 400 "Enter an amount." / "Enter an amount like 30 or 16.50." / "Enter an amount from 0 to 100000, at most two decimals." · 400 "To change the rate, add a new rate with the date it starts." · 400 "{tour} already has a button called {label}."

### PUT /api/commission/rates — manage
Body {id?, addon_id (when no id), from, rate} → {changed, rate:{id, addon_id, from, rate, created_by}}. Rates already on rows are not changed.
400 "Send the rate." · 404 "Rate not found." · 400 "Pick an add-on." · 404 "Add-on not found." · 400 "Use a date like 2026-12-14 for 'from'." · 400 "Enter the date this rate starts." · amount messages as above · 400 "{Tour Label (Product)} already has a rate starting {date}. Change that one instead."

### DELETE /api/commission/rates/{id} — manage → {"deleted": id}; 404 "Rate not found."
### GET /api/commission/action-log?before=&limit= — manage — same shape as history, all three entity types, nothing hidden.

## 3. GET /api/sales-report/add-ons (SR:226)
Gates: widget sales_report (403 "This section is not available yet."; partner 403 "Access denied"), reports.view, orders.money_view (403 "You do not have permission to do this."). Commission included only with manage.
Query: same period params as other sales-report endpoints (granularity, year, month, years, start_date, end_date, bucket); format=csv or omit (400 "format must be csv or left out."; period SalesError texts).
→ {range:{start,end}, periods:[{key,label,start,end}], items:[{product_name, cells:{<key>:{orders, rows, pax, commission, no_rate_rows}}, total}], total:{cells,total}} — commission string; key removed without manage. Counts all non-deleted rows.
CSV: Add-on, Period, Orders, Pax, Commission (last column dropped without manage); filename add-ons-{start}-{end}.csv.

## 4. Field pages (guide / Driver&Guide driver), F:665-745 — no commission permission; field-link auth
POST /guide/api/commission, POST /driver/api/commission: {guest_id, addon_id, pax (1–999), supplier_conf? (≤100)} → {ok:true, changed, saved:{pax, supplier_conf}|null}. Server fills order, guest, date, guide/driver, product, rate.
POST /guide/api/commission/delete, /driver/api/commission/delete: {guest_id, addon_id} → {ok:true, deleted: bool}.
Errors (400 unless noted): "Send the numbers." · "Which one? Reload the page." · "Which guest? Reload the page and try again." · "That guest is no longer on the list. Reload the page." · "You can only report add-ons on the day of the tour." · "This guest is not on your vehicle today." · "On this bus the guide reports add-ons. Call the guide." · "This button is not on this tour any more. Reload the page." · "Enter how many guests (1 to 999)." · "# of pax must be a whole number from 1 to 999." · "Supplier conf must be text." / "Supplier conf is too long (at most 100 characters)." · "This guest has no order number. Call the office." · "This one is already paid. Call the office to change it." · "The other bus already reported this for this order. Call the office." · 409 "This was just saved from another phone. Pull down to refresh." · 500 "Could not save. Try again."
Page state is server-rendered (item.commission = {buttons:[{addon_id,label}], entries:{<order#>:{<addon_id>:{pax, supplier_conf, paid}}}, can_edit}), not a JSON endpoint.

## 5. Paid-row lock (Q1 = A: only manage changes a Paid row)
- save with id of a Paid row, no manage: that row ok:false status 403 "This row is paid. Only an admin can change it." (HTTP 200 overall). With manage: allowed, row must stay complete (400 message above); Supplier Pay can change.
- DELETE Paid row, no manage: HTTP 403 "This row is paid. Only an admin can delete it."; manage: allowed.
- /entries/paid (mark Paid / back to Pending): manage-only route ⇒ 403 "You do not have permission to do this." for others.
- Field pages: 400 "This one is already paid. Call the office to change it." (save and delete).
- paid is not a save key ("Unknown field: paid."); the only way to Paid is /entries/paid.

## 6. Notes
- Paid lock is 403 on HR, 400 on field pages.
- Manage editing a Paid row's date/add-on re-looks up the rate; may become null while still Paid.
- PUT /addons unchanged save returns addon without id.
- Over-length query strings return FastAPI 422 format.
- Add-ons JSON has no no-store header; its CSV does.
