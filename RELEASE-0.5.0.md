# Plateora 0.5.0 — Restaurant workspace

Source: `E:\Plateora`. Windows setup: `release\PLATEORA-Setup-0.5.0-x64.exe` after package verification.

## Where to find the new work

| Area | What works |
| --- | --- |
| Dashboard (Growth / Scale) | Paid sales, orders, discounts, net taxes, expenses, payment mix, dine-in/takeaway/delivery charts, channel revenue, selling items, recorded operating result, outlet statistics, CSV export and locally saved widget visibility. |
| Reporting controls | Today, yesterday, this week, last week, this month, last month, last 12 months and custom dates. India business time. Consolidated outlet reporting follows the Scale licence and account access. |
| Ask Plateora | Local, read-only business questions. Sales, recorded profit, expenses, purchases, GST totals, payment mix, highest/lowest selling items, average paid bill and previous-period comparisons. A question can request several supported metrics. Text, amount widgets, tables and sales charts use saved calculations. No external AI provider, key or subscription. |
| Operations console | Permission-aware shortcuts, live/unpaid/held bills, custom service labels, resume billing and existing bill/KOT printing. A hold or service label does not change payment or kitchen state. |
| Cash drawer | One open session per outlet, opening cash, recorded cash receipts, top-ups, withdrawals with reasons, expected balance, counted closing cash, variance and the latest 60 reconciliations with CSV export. Closing rejects stale receipt/movement reviews. |
| Currency calculator | Explicit manual reference rate. It does not change invoice currency or record a payment. |
| Tasks & operations | Projects with category, owner, description and tags; single or shared employee assignments; start/due times; issues; required/optional checklist steps; required image proof; comments; attributed history; supervisor verification and reopening. Reopening requires fresh proof. |
| Task templates & schedules | Opening/closing starter templates, reusable saved templates, daily/weekly/monthly schedules and explicit, duplicate-safe occurrence generation for up to 32 days at a time. |
| Progress | User, task and department progress, project completion, overdue work, search/project/type/date filters and CSV export. Shared task completion is shared; actual individual contributions remain attributed in history/activity. |
| Layout | Theme-aware panels and dialogs, responsive phone/tablet/desktop layouts, internal table scrolling and sidebar focus that does not shift the page sideways. White remains the default theme. |

## Data and reporting limits

- Profit is the **recorded operating result**, not an audited net profit. Missing historical recipe costs and unrecorded expenses can overstate it. Inventory investment is separate from cost of food sold.
- Unique customer counts and retention need stable customer identifiers. Existing customer names cannot establish identity. The assistant explains the missing data rather than fabricating a percentage.
- Bill print counts are not recorded. They are not shown as zero. Local full credits are included in the existing revenue/tax policies; they do not prove a bank refund or return inventory.
- Cash reconciliation uses the receipts available on that server. Expenses and refunds require an explicit cash withdrawal if they were paid from the drawer. Late receipts from an offline device need reconciliation.
- Repeating tasks are generated explicitly; this release does not claim an unattended scheduler, email/WhatsApp notifications or automatic photo verification. A supervisor reviews proof. Monthly schedules skip months without the chosen day.
- The business assistant understands supported reporting intents. It is not an unrestricted language model and cannot edit records. Desktop reporting works against its local restaurant server without an external AI connection. Mobile remains a connected companion.

## Upgrade order

1. Keep a current database backup and finish pending synchronization on the existing version where possible.
2. Update the master/central service first, then restaurant desktop clients. This release adds task and cash tables to restaurant backups/snapshots; matching server and desktop schemas are required. Existing customer databases were not wiped or merged during development.
3. Restart the updated service to load the new backend and built web assets. Web and connected mobile screens use the server they are connected to. An older installed server will continue to serve its older UI until updated.

This installer retains the configured **temporary test-channel connection**. It is not an AWS production deployment. The separate production server/domain work and general multi-writer offline conflict resolution are not completed by this UI release.

## Verification

Backend regression suite: `npm test`. Feature tests: `tests/v28-workspace.test.mjs`. Browser workflow/theme/layout evidence: `.test-results/v28-workspace/verification.json` and screenshots in that directory.

Final results: **252 backend tests passed**, **39 browser workflow/layout checks passed**, and no browser page errors. All four themes were checked at 1440, 939 and 390 CSS pixels. Non-zero sales/expense/tax/cash fixtures reconciled correctly. The staged package matched 69 application/resource files, verified 235 OCR files, and passed a bundled-runtime smoke test for the four new reporting/workspace endpoints. The setup integrity check passed with `installationPerformed: false`.

The first automated packaging attempt encountered a directory-copy error. The staging copy was repaired, compared to source and the built assets, and verified before creating the final installer. No installed customer profile was modified during this work.

Native installer package verification does not replace an interactive installation test on a client computer. Browser checks cover the responsive application, not native printer hardware, a real Android camera or an iOS IPA.
