# Plateora API contract

## Workspace API map

The web interface and the Windows and Android clients call the workspace server for business data. The server checks the signed-in user, outlet access and applicable permissions before acting. The frontend sends JSON for mutations and uses `GET` for reads, `POST` for creation and workflow commands, and `PATCH` for partial updates. Authenticated writes include the session's CSRF token.

| Workspace | Reads | Writes |
| --- | --- | --- |
| Account | `GET /api/session`, `/api/license` | `POST /api/login`, `/api/logout`, `/api/me/password` |
| POS and orders | `GET /api/bootstrap`, `/api/reports` | `POST /api/orders`; `POST /api/orders/:id/{items,line-quantity,discount,roundoff,loyalty,pay,cancel,delete,collect}` |
| Kitchen | `GET /api/kitchen/tickets` | `POST /api/kitchen/:ticketId` |
| Floor and table areas | `GET /api/tables` | `POST /api/tables`, `/api/table-areas`, `/api/reservations`; `PATCH /api/tables/:id`; `POST /api/orders/:id/{move,merge}` |
| Menu and POS filters | `GET /api/bootstrap`, `/api/menu/:id/photo` | `POST /api/menu`, `/api/menu/import`, `/api/menu/filters`; `PATCH /api/menu/:id` |
| Inventory and cooking | `GET /api/inventory`, `/api/inventory/cooking` | `POST /api/inventory/{materials,movements,recipes,counts}`; `PATCH /api/inventory/materials/:id`; `POST /api/inventory/cooking/{products,portion-sizes,batches}` |
| Purchasing | `GET /api/purchases`, `/api/purchase-bills`, `/api/purchase-bills/:id` | `POST /api/suppliers`, `/api/purchase-orders`, `/api/purchase-orders/:id/receive`, `/api/purchase-bills/scan`, `/api/purchase-bills/:id/{reread,receive}` |
| Finance, GST and reporting | `GET /api/expenses`, `/api/expenses/closeout`, `/api/invoices`, `/api/reports`, `/api/tax-report`, `/api/analytics` | `POST /api/expenses`, `/api/invoices`, `/api/invoices/:id/payment`; `PATCH /api/expenses/:id` |
| Staff, attendance and tasks | `GET /api/staff`, `/api/team`, `/api/staff-activity`, `/api/my-dashboard`, `/api/tasks/workspace` | `POST /api/staff`, `/api/team/me/attendance`, `/api/team/leaves`, `/api/tasks/workspace/tasks`; `PATCH /api/staff/:id`, `/api/team/leaves/:id` |
| Customers | `GET /api/customers`, `/api/customers?phone=...` | `POST /api/orders/:id/loyalty` |
| Notifications and announcements | `GET /api/notifications`, `/api/bootstrap`, `/api/events` (event stream) | `POST /api/notifications/read`, `/api/notifications/announcements` |
| Restaurant configuration and payments | `GET /api/outlet-settings`, `/api/payment-settings`, `/api/orders/:id/upi`, `/api/client-documents` | `PATCH /api/outlet-settings`, `/api/payment-settings`, `/api/restaurant-profile`; `POST /api/outlets`, `/api/orders/:id/cashfree` |
| Platform administration | `GET /api/platform/dashboard`, `/api/platform/restaurants`, `/api/platform/client-documents`, `/api/platform/backups` | `POST /api/platform/restaurants`, `/api/platform/client-documents`, `/api/platform/backups`; `PATCH /api/platform/restaurants/:id/{license,device-policy}` |

Paths in braces represent separate endpoints. Theme, sidebar state, dialog interactions, and unsent cart drafts are device-local UI state. Submitting a draft creates or updates an order through the API.

`GET /api/notifications?outletId=...` returns `{notifications}` with each item's `read` flag for the signed-in user. `POST /api/notifications/read` accepts `{outletId,ids}` and returns `{readIds}` for notifications visible to that user at the outlet. Repeating the same request is safe. Bootstrap includes the same read flags.

## Commercial additions (4 December 2026)

All ordinary writes use the authenticated session and CSRF token. Platform endpoints require `platform_admin`; restaurant owners cannot create other restaurant businesses.

- `GET/POST /api/platform/restaurants`: list/provision isolated restaurant with initial owner and licence.
- `POST /api/platform/restaurants` accepts `serviceWorkflow`: `kitchen` for table service, `food-court` for prepaid counter pickup, or `both` for mixed service. It initializes the first outlet; `PATCH /api/outlet-settings` can change the workflow for future orders. Legacy `counter` remains supported.
- `PATCH /api/platform/restaurants/:businessId/license`: plan/status/validUntil; audited.
- `POST /api/me/password`: current/new password, revoke all account sessions.
- `GET /api/license`: own restaurant licence only.
- `POST /api/platform/restaurants/:businessId/activation-codes`: `{paymentReceived:true,amountPaise,method,reference,deviceLimit,offlineDays}`; returns plaintext serial once and public authority key.
- `GET /api/platform/restaurants/:businessId/devices|purchases`; `POST /api/platform/restaurants/:businessId/devices/:deviceId/revoke`.
- `GET /api/platform/restaurants/:businessId/overview?from=YYYY-MM-DD&to=YYYY-MM-DD`: scoped sales/credits/tax, users, latest paid orders and last sync.
- `POST /api/platform/restaurants/:businessId/support`: reason required; short-lived support token additionally requires the original operator cookie. Subsequent restaurant requests use `X-MALAR-Support` and are audited.
- `GET/POST /api/platform/backups`: status / encrypted consistent server backup; operator only; not a restaurant download endpoint.
- `POST /api/outlets`: owner-only `{commandId,name,code,address}` inside the same business.
- `GET /api/license/public-key`; owner `POST /api/devices/activate` with signed activation; `GET /api/devices`.
- `GET /api/hub/status`; loopback-only first-use `POST /api/hub/activate`; authenticated owner `POST /api/hub/sync`.
- Signed-device `POST /api/device-sync/bootstrap|upload|renew` uses timestamp/nonce/device/signature headers, not restaurant cookies. Upload commits tenant-scoped records and its batch receipt atomically. See LICENSING-AND-SYNC.md.
- `GET/PATCH /api/outlet-settings`, `GET /api/tax-report`, `POST /api/orders/:id/collect` implement outlet routing/GST and counter pickup.
- `GET/PATCH /api/payment-settings`, private `GET /api/payment-settings/qr`, order `upi|cashfree` operations, signed Cashfree webhook and isolated checkout implement manual/verified UPI. Static QR never confirms payment.
- Bill-history settings, unpaid details, paid correction, void and history operations preserve paid originals and create append-only records/local credits. They do not issue bank refunds or erase tax history.

Commercial source/deployment behavior supersedes earlier local-pilot statements below.

Same-origin JSON API. Mutations require `X-CSRF-Token` from login/session response. Session uses HttpOnly SameSite cookie. Money is integer paise. Dates are ISO8601; reporting date is Asia/Kolkata. Unknown/error requests return `{error: string}` with appropriate non-2xx status.

## Auth
- POST /api/login `{username,password}` -> `{user,outlets,csrfToken,license}`. Legacy clients can send `email` in place of `username`.
- GET /api/session -> `{user,outlets,csrfToken}` or 401.
- POST /api/logout -> `{ok:true}`.
- Restaurant users have two active sign-ins and up to five remembered browser or app profiles each. The web client sends a stable random `X-Plateora-Device` identifier during sign-in. A new sign-in on a remembered device replaces that device's old session. The retired restaurant-wide concurrent limit does not affect sign-in admission.
- `GET /api/me/sign-in-devices` lists the caller's remembered devices. `POST /api/me/sign-in-devices/:id/sign-out` ends another session while keeping its device remembered. `DELETE /api/me/sign-in-devices/:id` signs it out and forgets it.
- user: `{id,name,email,role:'owner'|'manager'|'cashier'|'waiter'|'chef'|'staff'}`; outlet `{id,name,address,code}`.
- Seed owner: owner@plateora.local / Plateora123!; cashier: cashier@plateora.local / Plateora123!. Cashier only accesses first outlet. Local demo accounts only.

## Outlet bootstrap
GET /api/bootstrap?outletId=... -> `{user,outlets,outlet,menu,tables,orders,stats,subscription,integration}`
- menu item: `{id,name,description,category,pricePaise,available:boolean,vegetarian:boolean}`
- table: `{id,name,seats,orderId:null|string,status:'available'|'occupied'}`
- order: `{id,number,outletId,revision,orderType:'dine-in'|'takeaway'|'delivery',tableId,tableName,customerName,notes,source:'pos'|'simulation',status:'open'|'closed'|'cancelled',kitchenStatus:'pending'|'preparing'|'ready',paymentStatus:'unpaid'|'paid',paymentMethod:null|'cash'|'card'|'upi',subtotalPaise,discountPaise,taxPaise,totalPaise,createdAt,items:[{id,menuItemId,name,pricePaise,quantity,notes}]}`
- stats: `{todaySalesPaise,todayOrders,openOrders,avgBillPaise}`
- subscription: `{plan:'Core'|'Growth'|'Scale',status:'active'|'expired',expiresAt}`. Manual administration only; expired status is displayed, not automatic paid access enforcement in this pilot.
- integration: `{mode:'simulation',provider:'Demo delivery'}`.

## Orders
- POST /api/orders `{outletId,commandId,orderType:'dine-in'|'takeaway',tableId:null|string,customerName,notes,items:[{menuItemId,quantity,notes}]}` -> `{order}`; duplicates return original result.
- POST /api/orders/:id/items `{outletId,commandId,revision,items:[{menuItemId,quantity,notes}]}` -> `{order}`. Adds quantities to an open order, with optimistic revision validation.
- POST /api/orders/:id/line-quantity `{outletId,commandId,revision,itemId,quantity}` -> `{order}`. Edit an unpaid item's quantity before kitchen preparation starts. A quantity of zero removes the line and updates its pending kitchen ticket. The last line can only be removed by cancelling the bill.
- POST /api/orders/:id/kitchen `{outletId,commandId,status:'preparing'|'ready'}` -> `{order}`.
- POST /api/orders/:id/pay `{outletId,commandId,revision,expectedTotalPaise,method:'cash'|'card'|'upi'}` -> `{order}`. Alternatively supply `payments:[{method,amountPaise}]` for split payment. Manual payment recording only. The UI freezes the reviewed revision and total; a mismatch returns 409 before payment or stock changes. Legacy callers may omit review guards. A successful identical command replays its saved response.
- POST /api/orders/:id/cancel `{outletId,commandId}` -> `{order}`. Owner only; unpaid open orders only.

## Kitchen batches

Each order creation or item addition creates a durable ticket containing only its new lines. Bootstrap includes `kitchenTickets`, and each order includes its ordered ticket history. A ticket has `{id,orderId,outletId,number,ticketNumber,orderNumber,batch,orderType,tableId,tableName,source,notes,createdAt,kitchenStatus,paymentStatus,items}`. Cancelled-order tickets are excluded from the kitchen queue. Paid unfinished tickets remain available.

- POST /api/kitchen/:ticketId `{outletId,commandId,status:'preparing'|'ready',complete?}` -> `{ticket,order}`. The kitchen board starts a ticket with `preparing` and finishes it with `ready` and `complete:true`. Other batches are preserved. The order-level kitchen endpoint remains compatible for existing callers.
- KOT printing from the POS/order detail prints the latest batch only; printing from a kitchen card prints that specific batch. A full bill includes every order line.

## Administration
- POST /api/menu `{outletId,name,description,category,pricePaise,vegetarian}` -> `{item}`. Owner only.
- PATCH /api/menu/:id `{outletId,name?,description?,category?,pricePaise?,vegetarian?,available?}` -> `{item}`. Owner only.
- POST /api/subscription `{outletId,plan,status}` -> `{subscription}`. Owner only, manually managed, no payment collection.
- POST /api/integrations/simulate `{outletId,commandId}` -> `{order}`. Owner only, explicitly simulation source and orderType delivery.
- GET /api/reports?outletId=... -> `{summary:{todaySalesPaise,todayOrders,openOrders,avgBillPaise},daily:[{date,salesPaise,orders}],topItems:[{name,quantity,revenuePaise}],byPayment:[{method,totalPaise,count}],orders}`. Summaries count paid/closed sales; daily covers recent seven local dates, includes zeros.
- GET /api/health -> `{ok:true,version:'0.1.0'}`. This legacy service marker is retained for launcher compatibility; package release metadata is in package.json.

## December 2026 local pilot additions

See [UPGRADE-CONTRACT.md](UPGRADE-CONTRACT.md) for the broader operations modules and [FEATURES.md](FEATURES.md) for implemented scope and service boundaries. Monetary values use integer paise, inventory quantities use integer thousandths of their explicitly selected unit, and every mutation remains subject to session/CSRF/outlet/module authorization.

- POST `/api/orders/:id/roundoff` `{outletId,commandId,revision?,mode:'nearest'|'none'|'manual',targetPaise?,reason?}`. Nearest rounds the final payable to a whole rupee. Manual targets require a reason and a maximum ₹10 adjustment. The saved order exposes `roundOffPaise`, `roundOffMode`, `roundOffTargetPaise`, `roundOffReason` and `unroundedTotalPaise`. Tax and discount remain separate. Paid orders cannot be changed.
- POST `/api/delivery/:id/status` `{outletId,commandId,status:'accepted',fulfillment:'kitchen'|'prepacked',reason?}`. Kitchen is the default. Prepacked requires a reason and confirms every item is already prepared/packed; it creates one ready POS order and no KOT. Continue with `status:'dispatched'`, then `status:'delivered'`. It cannot receive later items, merge with ordinary orders or move to a table. These are simulated provider orders; no live Swiggy/Zomato connection is implied.
- POST `/api/purchase-bills/scan` `{outletId,commandId,imageBase64,mimeType,fileName}` -> `{draft,materials,suppliers,duplicate?}`. JPG/PNG/WEBP, maximum 8 MB and 20 MP. Local Windows English OCR produces a review draft and preserves the original. Missing quantities, units, dates and uncertain totals require review; no stock or expense is created by scanning.
- GET `/api/purchase-bills?outletId=...` -> `{bills,drafts}`. GET `/api/purchase-bills/:id?outletId=...` returns the review record; GET `/api/purchase-bills/:id/image?outletId=...` serves the authorized original with private/no-store caching.
- POST `/api/purchase-bills/:id/receive` `{outletId,commandId,reviewed:true,mode:'inventory'|'expense',supplierId?,supplierName,reference,date,paidPaise,taxPaise,roundOffPaise,printedTotalPaise,reconciliationReason?,expenseCategory?,items:[{description,materialId?,name?,unit,quantityMilli,unitCostPaise,lineTotalPaise,taxBps}]}`. Reviewed line totals are authoritative. Inventory mode atomically receives stock and records the supplier purchase; expense mode creates no stock. Image/command/bill identity checks prevent duplicate receipt. Reopening a received draft is read-only.
- Themes are local UI preferences, stored under `plateora-application-theme`: `white` (default), `current`, `blue-white`, `dark`. They require no API or business-data mutation.

Receipt items additionally expose `unitLabel`, preserving the recognized/reviewed spelling (for example `unit:'litre',unitLabel:'L'` or `unit:'g',unitLabel:'gm'`). Receive accepts `unitLabel`; when provided it must canonicalize to the submitted stock unit. Labels do not authorize kg/g or L/ml conversion. Legacy callers may omit the label and fall back to their unit.

The Inventory workspace fetches `/api/inventory`; Purchases fetches `/api/purchases`. Inventory additionally returns `recipeMenuItems:[{id,name}]` scoped to the outlet so recipe management does not require Menu management access. Its `suppliers`/`purchaseOrders` arrays are empty unless the user also has purchase-read permission. Purchase CSV review builds the existing `/api/purchase-orders` request; creating an order does not receive stock or create a supplier payable. The existing receive endpoint records paid amounts and adds stock once.

POST `/api/purchase-bills/:id/reread` `{outletId,commandId}` rereads an unreceived draft's stored original image without another upload. It replaces recognition only after success, rechecks current authorization after OCR, and rejects concurrent/previous receipt. Identical command replay returns the current saved record without rerunning OCR. A new command on a received bill returns 409. No stock or expense is created by rereading.

## Individual accounts, self attendance and activity reports

All routes below require the current session, relevant module rights and an authorized outlet. Mutations require CSRF protection. Role limits remain authoritative even if a broader module permission is selected.

- POST `/api/staff` and PATCH `/api/staff/:id` are owner-managed account operations. Optional `employeeSetup:{mode:'new',department,jobTitle}` creates a zero-salary-reference employee profile linked to the active login in each missing assigned outlet within the same transaction. Omitting setup preserves the existing API behavior and does not infer a profile from a matching name. Existing links/history are preserved. The owner UI enables profile creation by default for new accounts. Staff responses include `employeeLinks:[{outletId,employeeId,name}]`.
- POST `/api/team/employees` and PATCH `/api/team/employees/:id` accept an explicit `userId` link/unlink only from the owner. The login must be active, in the same business and assigned to that outlet; one employee profile per login/outlet is allowed. Open punches prevent unlink or deactivation. Historical attendance identity cannot be transferred to another login.
- GET `/api/team?outletId=...&date=YYYY-MM-DD` returns team data to owners/managers, and only self records to other staff. `self=1` selects own arrays for a supervisor too. It includes `capabilities:{manageTeam,viewTeam,clockSelf,linkLogins}` and `self:{userId,name,employee,attendance,todayAttendance,openAttendance}`. Staff responses exclude other employees' attendance, salary and login-account directory. A GET creates no profile.
- POST `/api/team/me/attendance` `{outletId,commandId,action:'in'|'out'|'break-start'|'break-end'}` resolves the employee from the authenticated login. It cannot target another employee. Actions record current server time independent of a history date and enforce clock/break chronology; identical commands replay without duplicate punches. Unlinked/inactive profiles are rejected. An overnight open record can be closed without creating a new today's row.
- The legacy `/api/team/attendance` route is own-only for non-supervisors. Owners/managers retain manual team clocks. Leave creation is own-only for staff, and approval requires a supervisor who is not the requester.
- GET `/api/tasks?outletId=...` returns all outlet tasks to an owner/manager, and only tasks assigned to the logged-in employee to other staff. Only owners/managers can create or change task details/assignments. A staff PATCH may contain `outletId,commandId,status` only and advance their assigned task from assigned to in_progress to done. Only a supervisor verifies done work. Task completion activity counts once per task.
- Order responses expose `createdBy` and `settledBy` as `{id,name,role}` snapshots or null, plus `attribution:{creationKind,createdSource,settledSource}`. Creator and collector come from the authenticated server-side actor; client-supplied actor fields do not assign credit. Old audit IDs without historical name/role snapshots remain limited evidence and do not become guessed cashier credit.
- GET `/api/staff-activity?outletId=...&from=YYYY-MM-DD&to=YYYY-MM-DD` requires owner/manager and reports-read access. `outletId=all` is limited to the caller's authorized business outlets. The ordered inclusive date range is at most 366 days and follows Asia/Kolkata. Defaults are month start through today. Response: `{period,outlets,cashiers,staff,unattributedOrders,unattributedPayments,attendancePolicy,activityPolicy}`.
- Cashier rows include `userId,name,role,rank,completedOrders,ordersTaken,openOrders,cancelledOrders,mergedOrders,netSalesPaise,paymentsRecorded,collectedPaise`. Completion/net sales use the paid date and cashier-role creator snapshot; taken/open/cancelled/merged counts use creation dates. Equal completion counts share competition ranks; zero completion is unranked. Merged source bills and simulated orders are excluded from completion credit. Payment collector counts/amounts are separate and must not be added as extra sales.
- Staff rows include `userId,name,role,attendanceMinutes,attendanceStatus,lastActivityAt,ordersTaken,ordersAccepted,kitchenStarted,kitchenReady,kitchenServed,tasksCompleted,paymentsRecorded`. Attendance is clipped to the selected period, subtracts recorded breaks and deduplicates overlapping outlet intervals. Completed-break totals are prorated within clipped records. Application events are records, not an idle-time score. Simulated delivery acceptance is separate from POS completion/ranking.

## Server contract for tests
`server/app.mjs` exports `createApp({dbPath,assetsDir,seed=true})` returning `{server,db,close}`; server is a Node HTTP server not yet listening. Tests use temporary DB paths and server.listen(0,'127.0.0.1'). close() closes server and database. server/index.mjs uses PORT(default4173), HOST(default127.0.0.1), DB_PATH(default data/malar.sqlite), and serves dist. API handlers run before static frontend fallback. Server refuses untrusted Host/Origin for mutation, handles malformed input, bounds request sizes and uses parameterized SQL.
