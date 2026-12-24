# Plateora 0.2 — feature status

## Mobile companion pilot � Android and iOS

The `mobile/` project adds native Android/iOS connection and workspace shells using Capacitor 8.6.3. It uses the existing username login, licences, roles and restaurant isolation. This is a connected companion: independent disconnected phone billing is not implemented. The iOS project requires a Mac and Apple signing before an installable IPA can be produced. Local hub sharing is opt-in via one exact private IPv4 `MALAR_LAN_ORIGIN`; default Windows loopback behaviour is preserved. See [MOBILE.md](MOBILE.md).

## Plateora 0.4.0 — usernames and separate contact emails

Master administrators, restaurant owners and staff sign in with username/password. Restaurant owner and staff creation/edit forms keep contact email separate and optional. Usernames are globally unique, case insensitive, and reserved centrally for desktop staff creation/renaming. Existing identities and passwords are migrated with a pre-migration database backup. Desktop activation, offline cached sign-in and synced recovery support usernames. See [USERNAME-ACCOUNTS.md](USERNAME-ACCOUNTS.md).

## Plateora 0.3.4 — wordmark spacing

The shared application wordmark now uses a 5px gap after the boxed M and consistent letter spacing in ALAR, retaining the aligned baseline and sidebar toggle placement.

## Plateora 0.3.3 — aligned branding and sidebar control

The installer and application now use a continuous boxed **M** + **ALAR** wordmark. The installer draws both parts against one shared baseline. The restaurant and master sidebars replace their X control with the three-line toggle; the compact rail keeps the toggle and logo visible. A workspace launcher remains available when the phone drawer is closed.

## Plateora 0.3.2 — window fit, navigation and Settings

- Window-bounded restaurant and master workspaces, with pinned headers and internal content scrolling. Restaurant footer controls remain visible.
- Three-line sidebar toggle, remembered desktop collapse to a fixed logo/icon rail, and tablet/mobile drawers with keyboard dismissal.
- Settings categories replace the long combined page. Restaurant details, service/GST, payments, bill controls, licence/outlets, backups/export, account security and delivery tools are shown separately according to role and plan. Unsaved edits remain when switching categories during the same Settings visit.
- See [SETTINGS-GUIDE.md](SETTINGS-GUIDE.md) for the new navigation and the location of each setting.
- Uploaded restaurant QR images now appear first in UPI settlement. Image-only configurations, replacement/reload and scoped master support previews work through authenticated image requests. Uploading enables manual UPI, with an explicit Save action; bank-confirmation requirements are unchanged.

## Plateora 0.3.1 — enforced licence plans

Core, Growth and Scale now have real interface and server access rules. Core covers single-outlet restaurant operations and basic sales/GST reporting; Growth adds management and detailed reports; Scale adds multiple outlets, head office and consolidated reports. Roles still apply. Downgrades retain records, and signed desktop sync carries plan changes. See [PLAN-FEATURES.md](PLAN-FEATURES.md) for the complete matrix and offline behaviour.

10 December 2026 — **Plateora 0.3.0** adds account-first desktop setup: credentials-only sign-in, automatic tenant/licence identification, personal-password selection, one-click activation or synchronized-data restore, explicit owner-approved primary replacement, interrupted-setup recovery and direct entry to the local workspace. Existing profiles retain offline data and identity during upgrades. Master computer/offline policy is editable; legacy serial APIs are retained. Private server keys and customer databases are not included in the installer. The current desktop release targets the temporary Infinix test service, not a deployed AWS production service.

9 December installer update: standard Welcome → Options → Review → Install → Finish wizard, white/blue native UI, install-folder selection for new installations, existing-location upgrades, optional Desktop shortcut, real progress, safe cancellation before finalization, inline errors/retry and optional launch on Finish. Restaurant data stays outside the installation folder. See [DESKTOP.md](DESKTOP.md) for validation and manual integration limits.

9 December master-console update: dedicated overview/restaurant/licence/device/activity/backup navigation, date-filtered sales/tax and software-payment totals, search and licence filters, tabbed customer consoles and summary export. Direct master-only **Reset owner password** needs no current password; revokes old owner sessions, requires personal password selection on next login, records the reason without password values and synchronizes to registered hubs. **My admin password** remains a separate self-service operation.

9 December update: Change password moved to Settings → Account & security for every restaurant user; initial-password enforcement retained. Menu preparation now includes Both (dine-in kitchen, takeaway/delivery ready). Occupied tables support explicit separate group bills, each with independent KOT, discounts and payment. Table status counts all open bills; group names appear in kitchen and printouts. See [ACCOUNT-FLOW.md](ACCOUNT-FLOW.md).

Updated 4 December 2026. Reference screenshots describe desired functions; their sample figures, people, logos and marketing claims are not Plateora data. This is a restaurant release candidate with commercial onboarding foundations, rather than complete Petpooja feature parity.

## Current additions (supersede the earlier baseline below)

5 December update: the live source/desktop profiles were reset to a master-only start. Demo shortcuts/default seeding were removed. Added explicit master dashboard identity, scoped restaurant/owner edit/reset/delete, owner restaurant setup/profile and sanitized owner/master data downloads. Added authenticated change notifications, live list/report refresh and near-immediate hub synchronization with five-second retries. Logout visibility/cart responsiveness and plus/equal/numpad zoom handling were fixed. See [ACCOUNT-FLOW.md](ACCOUNT-FLOW.md) for the exact onboarding flow and the remaining read-only cloud replica limitation.

- Operator-managed restaurant businesses and initial owners; forced password change; tenant isolation; owners create co-owners and staff; authorized managers create operational staff within their own rights/outlets.
- Operator purchase records (cash/GPay/bank), one-time-displayed random activation codes, signed device-bound offline licences, seat limits, expiry/suspension and device revocation.
- Fresh Windows hub activation, local SQLite billing without internet, durable queued row deltas, signed requests, idempotent upload acknowledgements and signed lease renewal. One primary writer per business; cloud copies are read only once a hub is registered.
- Operator date-filtered sales/credits/tax, devices, licence purchases and last-sync monitoring; reasoned, scoped, audited 15-minute owner-workspace support. Support cannot bypass the primary-hub cloud write restriction.
- Owner-created additional outlets inside the same business, with linked owner attendance profiles. Different customers require separate businesses.
- Counter-ready item routing; configurable counter takeaway bypasses KDS and prints a customer receipt plus a numbered collection token. Paid pickup collection cannot consume stock twice.
- Inclusive/exclusive pricing, configurable CGST/SGST/GSTIN and tax enablement; date-filtered GST working report; original paid snapshots and credit issue-date adjustments.
- Owner-controlled unpaid bill editing/cancellation, append-only paid correction notes and immutable full local credits. Originals remain available; a paid void does not perform a bank refund or stock return.
- Manual UPI ID/generated amount QR/uploaded private QR and explicit receipt confirmation. Hosted Cashfree verifies provider payment and signed webhooks with duplicate protection; live merchant acceptance is still pending. The offline-hub/cloud Cashfree bridge is not implemented.
- Configurable daily/manual consistent encrypted SQLite backups, integrity checks, retention and authenticated restoration into a new file. Off-site copying needs hosting configuration.
- Custom keyboard-accessible theme/outlet dropdowns, sticky header, four themes and responsive layouts. See verification for measured browser checks.

Commercial deployment still needs a server/domain, signing/encryption keys, off-site backup rehearsal and client/printer acceptance. Native Android/iOS installers, disconnected multi-master devices and live Swiggy/Zomato integration are not implemented. LAN clients need configured network/HTTPS access to the primary server; the desktop binds loopback by default. Current sync cap: 30 MB changed rows / 48 MB initial response; oversized backlogs retain data and require reconciliation. See [LICENSING-AND-SYNC.md](LICENSING-AND-SYNC.md) and [SERVER-SETUP.md](SERVER-SETUP.md).

## Earlier baseline and remaining extended product scope

The following table records the earlier local baseline. Where it says tenant administration, signed activation, cloud sync, verified payment or credit notes are outstanding, the additions above supersede that entry. Other extended product gaps remain.

| Area | Implemented locally | Outstanding or limited |
|---|---|---|
| Analytics | Recorded paid sales by channel/outlet, date ranges, time slots, average bill, daily sales/expense/purchase timelines, yearly totals and owner/manager monthly cashier/activity reports | Cloud consolidation, dedicated festival comparisons and a verified 80+ report catalog |
| Tax working reports | Historical line tax snapshots, rate/month and non-taxable summaries, CSV and print content | Validated statutory treatment, e-invoicing, ITC/GSTR reconciliation and filing |
| User rights | Individual owner/manager/cashier/waiter/chef/general-staff logins, activation, outlet assignment, linked attendance profiles and API-enforced module read/write rights | Tenant operator administration, invitations, password recovery and device enrollment |
| Head office | Local catalog selection, price editing and publication to authorized outlets; preserved bill snapshots | Live provider publication and central-kitchen transfers; external requests remain an unconnected queue |
| Billing | Dine-in/takeaway/direct delivery, search, drafts, new-item KOT batches, percent/fixed discounts, mixed-rate tax snapshots and split payment records | Separate bills by guest/item, coupon campaigns, modifiers/combos, refunds and verified bank payments |
| Round-off | Separate signed final-payable adjustment; nearest rupee, no-rounding and reasoned manual API target within ₹10; paid-bill immutability | Restaurant-specific approval policies beyond the current module rights |
| Tables | Areas, maintenance, occupied/free status, overlapping-reservation checks and eligible open-order moves/merges | Graphical floor planning, waitlist, independent devices and cleanup lifecycle |
| Kitchen | Durable new-item tickets, preparing/ready/served progression, elapsed times and targets | Station printer routing, unattended hardware printing and multi-device acceptance |
| Inventory | Materials, opening balances, signed stock ledger, purchase/wastage/adjustment, recipes, low-stock indicators, CSV material import and current stock export | Atomic bulk CSV import, saved daily physical counts, historical closing sessions, conversions, expiry/batches, transfers and returns |
| Purchasing | Suppliers, purchase orders, atomic receipt/stock movements, payables and actual date on imported bills | Subsequent supplier-payment workflow, purchase returns and full invoice matching |
| Bill-image import | JPG/PNG/WEBP review through local Windows English OCR; editable quantities/units/amounts; inventory or expense mode; original-image history and linked records | Guaranteed extraction accuracy, other-language/handwriting validation, cloud OCR, automatic approval and arbitrary document formats |
| Online orders | Labeled Swiggy/Zomato/website simulation; ordinary acceptance to KDS or reasoned whole-order Already packed acceptance directly to ready; handover/delivered progression | Partner approval, credentials, real incoming webhooks, live menu mapping and payout reconciliation |
| Finance | Dated/category expenses, recorded partial payments, audited edit/void; customer invoices and manual receipts; balances and recorded operating result | Double-entry accounting, credit notes, bank reconciliation and legal tax reports |
| Attendance | Individual self clock-in/out/breaks/leave, explicit login-to-employee links, employee directory, salary reference, shifts, owner/manager team administration and supervisor leave approval | Shift assignment, biometrics, overtime, payroll/slips and statutory payroll processing |
| Tasks/issues | Owner/manager assignment, employee own-assigned-task progress, due times, supervisor verification and saved-record summaries | Recurrence, attachments, escalations and push notifications |
| Appearance | Four profile-local persisted choices: White default, Current, Blue & White and Dark | Browser theme/view/layout matrix passed; normal desktop GUI/profile acceptance remains outstanding |
| Windows | Electron shell, bundled Node/SQLite, local-service lifecycle, system print entry points, separate data directory and stable draft origin | Normal install/launch/restart/upgrade/uninstall acceptance outside restricted tools, signing and automatic updates |

## Staff identity, attendance and recorded work

Every worker can have an individual login. The owner can create a linked employee profile for each assigned outlet while creating the account, or explicitly link an existing employee through Team & attendance. Existing links/history are preserved; matching names never establish identity automatically. Inactive or unlinked profiles cannot clock themselves in. My attendance shows only the signed-in person's time/break/leave records; owner/manager team administration remains separate. Staff only advance tasks assigned to their linked profile, while supervisors assign, edit and verify work.

Order creator and payment collector are separate immutable action snapshots. Current account renames or role changes do not rewrite old bill credit. Owner/manager Staff activity reports support an outlet or all authorized outlets, dates and report-month selection, with separate CSV exports. Cashier ranking uses paid/closed bills by settlement date in Asia/Kolkata, credited to a cashier-role creator at creation. Equal counts share competition ranks; zero completions are unranked. Open/cancelled and merged-source bills do not earn completed-bill credit; the final paid merged target is credited to its creator. Historical unknown attribution and simulated orders cannot improve the ranking. Order counts by creation date and payment collector totals are displayed separately from completed-order/net-sales credit.

Attendance is clipped to the chosen period, subtracts recorded breaks and counts simultaneous outlet intervals once. Historical completed-break totals have no exact placement and are prorated over clipped records. Kitchen start/ready/served, task completion, POS orders and payments are recorded by the acting login, with duplicate transitions excluded. The report is a record of application actions and attendance; it does not infer idle time or determine whether someone performed all their work. Simulated delivery acceptance is identified separately in the activity policy. These accounts do not add LAN/device pairing or cloud synchronization.

## Financial and stock behavior

Money is stored in integer paise. Menu prices and tax rates are sample configuration that the restaurant must review. Issued line prices/taxes are snapshots rather than live links to later menu edits. Order discount, tax and round-off are separate values. Collected totals and recorded operating result include signed rounding; net sales and tax reports do not reclassify it as a discount or tax.

Nearest rounding follows the current unrounded payable. A manual target requires a reason, is limited to ₹10 from that payable and clears when its calculated amount changes. Split payments settle one bill; they do not create independent item/guest bills.

Recipes consume recorded ingredients exactly once on settlement; unpaid cancellation consumes none. Current recipe quantities and recorded unit cost determine that settlement's recorded ingredient cost. Moving an order does not create another consumption. Merging eligible unpaid orders consolidates their later settlement without another kitchen preparation; prepared delivery orders cannot be mixed through a merge or later item additions.

Missing recipes or incomplete purchases/expense entries make recorded profit incomplete. Receive inventory in Purchasing; recording the same stock purchase again as an operating expense can double-count its cost. There is no automatic ingredient restoration merely because money is refunded; a refund workflow itself remains outstanding.

## Bill-image review and history

Purchases and Inventory are separate workspaces. Purchases owns purchase orders/history, suppliers, bill imports and recorded payments/balances; Inventory owns stock, low-stock alerts, recipes, closing stock and the movement ledger. Manual movements in Inventory are wastage/adjustments. Purchase CSV imports are reviewed against existing material units before creating an order and do not automatically receive stock. Pending orders do not inflate outstanding supplier balances. Inventory-only access excludes supplier contacts and purchase-order balances while supplying minimal recipe-menu names for recipe editing.

Uploads are limited to 8 MB and 20 megapixels, with additional native OCR dimension limits. Windows and an installed English OCR language resource are required. Recognition is local. Samples demonstrate the tested layouts only; operators must check supplier/reference, actual date, every line quantity/unit/amount, tax and the final total against the original.

Missing or uncertain quantities/units require review; summary totals are not raw-material quantities. A bundled local Tesseract.js pass checks missing quantity cells against their original row/column positions and preserves already known quantities, units, descriptions and amounts. Low-confidence, conflicting or unaligned candidates remain unresolved. The supplied FreshMart sample now reads all eight quantities, including Sunflower Oil 5 L and Toor Dal 5 kg.

Unit is a dropdown that preserves the printed notation (`kg`, `L`, `ml`, `gm` and recognized aliases) in the reviewed record. Known aliases such as L/litre and pcs/piece are normalized for stock, but kg/g or L/ml conversions are not inferred. A reviewed pre-tax line amount remains authoritative even when a rounded unit price cannot reproduce it exactly. Unreceived saved drafts can be explicitly reread from the original image; received records are protected from rereading and duplicate receipt. Saved records display their reviewed item quantities and unit labels.

Receiving requires explicit review confirmation. Inventory mode requires both inventory and purchasing write permissions and atomically creates/reuses the relevant supplier/materials, purchase receipt, movements and payable. Expense mode requires expense write permission and creates no stock. Non-zero receipt round-off is limited to ₹10 and requires a reason; a printed/reviewed total mismatch also requires an explanation.

Original image bytes, OCR text, review metadata and linked records remain in the local SQLite database. Original-image access is authenticated and outlet/module scoped with private, no-store responses. Exact-image and entered supplier/reference/date checks reduce duplicate imports; missing or differently entered identity fields limit those checks.

## Local operation and service boundaries

The server binds to this computer's loopback interface. Local billing, records and bundled assets can operate without external internet while the local service is running. A saved browser draft is not a confirmed offline order queue.

LAN pairing, an outlet hub, cloud endpoints, synchronization/outbox/inbox, cloud backup and multi-tenant self-registration are not implemented. Responsive layouts alone do not connect independent waiter/kitchen devices.

Plan/status settings are manually managed records. They do not collect recurring subscription payments or enforce signed offline licenses. Card/UPI/payment-method recording does not verify a bank transaction. Simulated delivery and queued external catalog controls do not contact providers.

## Prepared delivery meaning

Already packed is a whole-order staff confirmation that every ordered item is ready for handover. It records a reason, creates one ready POS order without a KOT and permits handover followed by delivered status. It is not a separate prepacked-box inventory or production-batch system. Normal acceptance still requires KDS preparation. Retrying acceptance cannot duplicate the order or change its accepted fulfillment mode, and cancelling a POS order prevents dispatch.

## Appearance and export

Themes persist in local storage for the browser/desktop profile, not in a synchronized account. White is the default and fallback. Browser checks passed all 16 views across four themes at 1440px and 390px, with saved selection, draft/reload persistence and no collected JavaScript errors. Sampled contrast checks found no failures; this is not a complete accessibility audit. Normal desktop GUI/restart acceptance remains outstanding.

Private uploaded receipts, raw OCR captures, databases/WAL files, logs and scratch profiles must remain outside source exports. See [VERIFICATION.md](VERIFICATION.md) for completed checks and remaining acceptance.
