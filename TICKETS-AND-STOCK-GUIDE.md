# Plateora tickets and practical stock tracking

## Tickets and daily routines — implemented in 0.6.0

Open **Tasks & issues** in a Growth or Scale restaurant. The owner creates employee logins in User rights and links each login to its employee profile in Team. Assigned people need Tasks read/write permission. Existing licences and restaurant records are retained.

- **Instant ticket:** title, description, department, project (optional), employee(s), due time and optional checklist. The employee sees it in their own Tickets workspace, with a new-ticket notice.
- **Schedule routine:** configure a daily, weekly or monthly occurrence, first date, optional last date, creation time, work start and deadline. Times use Asia/Kolkata. The server creates a separate ticket per occurrence; no daily Generate action is necessary. A deadline earlier than the start time means the next day.
- **Work flow:** New → Acknowledged → In progress → Completed → Closed. Required answers and photo proof block premature completion. Select automatic closure or manager review. Managers can reopen with a reason; checks and answers reset, and fresh required proof must be supplied. Earlier chat and proof remain in history.
- **Ticket details:** checklist, ticket chat, proof images, project, routine occurrences and attributed activity history. Employee/task/team progress and CSV export use the selected filters.
- **Checklist responses:** checkbox, written answer, numeric quantity or cash amount. For example: wash vessels (photo proof); opening cash (cash amount); onion bags counted (quantity). These are task answers, not stock adjustments or financial postings.
- **Calendar:** quick periods, custom start/end dates, a selectable calendar and relative-day options. The same control filters dashboard performance and task due dates. Open orders remain a current operational snapshot.

The local server checks routines every 30 seconds and when it starts. If the PC/server is off, missed dates catch up on restart in bounded batches. Pausing preserves tickets and skips paused dates when resumed. Monthly dates such as the 31st skip months without that day. Existing manually generated schedules remain manual and can be replaced with an automatic routine, then paused.

The scheduler respects licence, permissions, employee state and the primary offline hub authority. It does not generate a second copy on a cloud replica while a primary hub is registered. New columns require server and desktop to be updated together for synchronization compatibility. Online workspace changes use the existing event stream; email, SMS and background mobile push notifications are not part of this change.

## Stock — recommended operating model

Software cannot measure an unrecorded handful of onions. Use estimated consumption plus quick physical counts, with bulk entries rather than per-serving entries.

1. **Receive purchases.** Check image/CSV/manual rows, quantities, units and prices before receipt. Receiving increases raw-material stock and records the purchase once.
2. **Estimate normal cooking.** Recipes estimate ingredient use. For dishes cooked in bulk, a future production-batch mode should record raw ingredients once when cooking starts, and sales should reduce prepared portions. A menu item must use either recipe-on-sale or production-batch consumption, so the same onions are never deducted twice.
3. **Record free extras in bulk.** A shift entry such as “2 kg onions issued for salad/extras” covers many servings. Record material transfers and waste in bulk with reasons.
4. **Count critical ingredients daily.** Check perishables and expensive materials before the next purchase; cycle-count less important stock weekly. Save the actual quantity, variance, reason, employee and timestamp. Keep estimated balance and last counted quantity clearly labelled.
5. **Refill before zero.** Set a minimum and supplier lead time. Reorder point = average daily use × delivery lead days + safety buffer. Show an estimated days-of-stock value and deduplicate alerts until the item is replenished.

Example: last counted onions 50 kg + purchases 20 kg − cooking estimate 15 kg − extras 2 kg − waste 1 kg = **52 kg estimated**. A physical count of 49 kg means a **3 kg shortage/variance** to review and reconcile. It does not prove theft or employee inactivity.

Existing Plateora already receives purchases, records material stock movements, supports recipes, wastage, closing stock and minimum levels. Recipe consumption currently happens at bill settlement. The production-batch/extra-issue/lead-time forecasting model above is a recommendation for the next inventory upgrade, not a claim that these new consumption policies have been implemented. Daily grocery-check tickets can organize the counting work now.

## Delivery and verification

Source: `E:\Plateora`. Installer: `release\PLATEORA-Setup-0.6.0-x64.exe`.
Close Plateora and run the installer to update the desktop. It uses the existing separate restaurant data folder. No customer accounts, records or licence dates were edited during development/testing. The installer still uses the previously configured test service; permanent AWS hosting remains a separate deployment step.
