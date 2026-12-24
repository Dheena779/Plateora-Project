# Plateora desktop SaaS: expanded product specification

Recorded on 30 November 2026. Active project folder: `E:\Plateora`, confirmed by the user. This document captures the requested target; it does not mark these features implemented. The current v0.1 remains the local web pilot described in VERIFICATION.md.

## Product and delivery model

Plateora will be an installable Windows restaurant POS with a separate cloud SaaS control plane. The Windows installer must include its required runtime and start the outlet service automatically; operators should launch Plateora from its desktop/Start menu shortcut without manually opening a terminal. Keep application data in a persistent user-data location, separate from replaceable program files. Installer upgrades and uninstallation behavior must protect business data by explicit policy.

Maintain a professional interface for each role: dense keyboard/touch-friendly cashier POS, large kitchen tickets, phone/tablet-friendly waiter interface and a complete owner administration workspace. The temporary name is PLATEORA; final branding/logo will be provided later.

## Business isolation and accounts

- Platform administrator: restaurant provisioning, plans, subscription operations, licenses, device administration and audited support actions.
- Restaurant owner/admin: all authorized management functions inside their own restaurant business and its outlets.
- Manager: assigned outlet operations, approved discount/cancellation controls and reports according to rights.
- Waiter: floor/table status, assigned table orders, notes, ready notifications and served acknowledgement.
- Kitchen: station-specific tickets, quantities/modifiers, elapsed cooking time, target/overdue indicators and preparation/ready actions.
- Cashier: dine-in settlement, direct takeaway orders, authorized discounts, receipts and cash-shift operations.

Each restaurant is a separate tenant. Outlet permissions are subordinate to tenant permissions. An owner must never gain access to another restaurant because both use Plateora. Enforce this in API requests, background jobs, exports, sync and local activation profiles.

## Subscription and activation

Proposed Plateora flow:

1. Owner creates and verifies a restaurant account while online.
2. Owner creates a business/outlet and chooses a subscription plan.
3. Verified payment or an audited platform-admin grant activates the appropriate entitlement.
4. Owner downloads/installs Plateora and signs in to activate the outlet/device.
5. Cloud issues a signed license entitlement scoped to restaurant, outlet/device, enabled features and validity.
6. The application caches the entitlement for an explicitly defined offline validity/grace period.
7. Owner creates staff and assigns roles/permissions; staff use their own identities.
8. Renewal refreshes entitlement. Failed payments, cancellation, refunds and expiry follow published policies.

Subscription payment to Plateora and food payment from a restaurant customer are different transaction flows. A frontend success message cannot authorize a paid subscription without server-side verification. Revocation cannot instantly reach a disconnected device; define that limitation honestly. Plan prices, device limits and grace duration remain configurable business decisions rather than invented requirements.

## Restaurant order flows

### Dine-in

`Available table → waiter selects table → adds food/modifiers/notes → submits order → station kitchen tickets → preparing → ready → waiter acknowledges served → cashier applies authorized discount and settles → guests leave/table cleared → available`

Keep table occupancy, preparation, serving, billing and payment as separate state dimensions. A paid bill does not prove guests have vacated a table. Multiple waiters/counters see shared table status through the outlet authority on the restaurant network. Simultaneous claims or edits must be resolved by validated commands/revisions.

Later item additions generate separate kitchen batches containing only new items. Original batches retain their states. Reprints must be identifiable and must not create another preparation job or stock deduction.

### Takeaway

`Cashier enters order → ticket/token and bill → payment recorded/verified according to configured flow → kitchen prepares → ready → counter handover`

Preparation and payment order can vary by outlet. Customer pickup does not require allocating a dine-in table.

### Delivery platforms

`Authorized provider message → tenant/outlet/menu mapping → deduplicated order → acceptance → kitchen ticket → preparing/ready → dispatch/handover → provider status/reconciliation`

Live Swiggy/Zomato operation requires authorized integration access and restaurant account mapping. Simulators remain visibly marked until live integration has been exercised. An internet outage cannot provide fresh external orders or confirm bank payments by itself.

## Menu and owner administration

- Categories, dishes, variants, modifiers, descriptions, prices, food type and station assignment.
- Create, edit, archive and restore items with appropriate audit history.
- Draft dishes and scheduled future publication/expiry in the outlet's timezone.
- Item availability, sold-out state and outlet/channel-specific prices.
- Photos and an efficient search/shortcut path for cashier billing.
- Existing order/bill lines preserve the actual name, price, tax and discounts used when sold.
- Administrative corrections are recorded. Archive referenced master data and use void/refund/correction flows for financial documents instead of silently deleting issued history.

## Discounts and financial documents

Percentage and fixed-value discounts require a defined tax/rounding policy, permission limits, reason/approver, and audit entries. Validate amounts server-side. Report gross sales, discounts, tax, refunds and net sales separately. Prevent duplicate settlement and preserve independently verifiable payment attempts/results.

## Kitchen and floor management

- Kitchen-only role and station filters.
- Table/order identity, new quantities, modifiers and allergy/customer notes.
- Received/start/ready/served timestamps, live elapsed timers and configurable target minutes.
- Clear late-ticket indicators and readiness notifications to waiter/cashier.
- Tablet/large-screen layouts and supported KOT printer routing.
- Table map with capacity, assigned waiter and available/occupied/reserved/awaiting-clearance states.

## Expenses, purchases and reporting

Track groceries/raw materials, salaries, rent, electricity/EB, gas, packaging, maintenance, delivery commissions and other user-defined categories. Expense records include outlet, incurred/paid dates, category, amount, supplier/payee, mode, receipt/reference, notes, creator and approval state where applicable. Support recurring obligations, due/paid views, corrections and audit history.

Ingredient purchases also feed inventory receipts and supplier balances. Salary payments can be recorded as costs; a complete attendance/statutory payroll product is a separate possible module. Reporting must distinguish cash spent on purchases from food consumed as cost of goods sold, avoiding counting the same food cost twice.

Reports need today, shift, day/week/month and custom ranges; outlet, staff and sales-channel filters; hourly sales; order counts; gross/discounted/net sales; payments/refunds; expenses; purchases; stock/recipe consumption; kitchen preparation durations; and exports. Clearly distinguish sales, cash movement, gross margin and net profit. Do not label sales minus grocery purchases alone as complete profit.

## Offline local operations and cloud synchronization

```mermaid
flowchart TB
    subgraph Restaurant[Restaurant local network]
      Cashier[Installed Plateora Windows POS]
      Waiter[Waiter phone or tablet]
      Kitchen[Kitchen display]
      Outlet[Outlet service and local database]
      Cashier <--> Outlet
      Waiter <--> Outlet
      Kitchen <--> Outlet
    end
    Outlet <-->|Durable authenticated synchronization| Cloud[Plateora cloud API and database]
    Cloud <--> Admin[Restaurant owner and platform administration]
    Cloud <--> Billing[Subscription payment provider]
    Cloud <--> Delivery[Approved delivery integrations]
```

The local outlet service is the authority for active orders and tables. Waiter/KDS devices must retain their local connection to communicate during an internet outage. Loss of LAN or the outlet machine is a distinct failure from loss of internet.

Save business changes and their outbox events in one transaction. Synchronize unique scoped event IDs and per-record revisions; acknowledge only committed cloud writes; retry without duplicate effects. Download incremental configuration/orders using durable cursors. Preserve historical bill snapshots. Show pending/failed sync and last-received timestamps. Cloud reporting and cross-outlet stock can be stale while disconnected. A remote dashboard must not silently overwrite an active local order.

First activation, new cloud orders and real bank authorizations have their own connectivity requirements. Local licensed operation follows the explicit entitlement policy. Packaging Electron alone does not implement any of this synchronization behavior.

## Implementation order

1. Installable Windows foundation with automatic local-service lifecycle and protected data storage.
2. Proper restaurant/tenant onboarding, owner/staff accounts and role-specific workspaces.
3. Floor management, waiter/chef roles, timers, served acknowledgement and discount controls.
4. Expenses, purchases, dated reporting and scheduled menus.
5. Cloud identity/licensing and tested local/cloud synchronization.
6. Approved live provider adapters, reconciliation, printer/device checks and controlled restaurant rollout.

These stages organize dependent work; none is a claim that the full product can be completed or production-validated in one week.

## Verified reference products

Petpooja publicly documents Electron desktop, offline-capable editions, Captain/KDS, menu/table management, discounts and delivery aggregation. Edition, plan and add-ons determine availability. Its standard cloud/offline deployment and POS Local have different data ownership/storage behavior. Its documentation does not establish that all overhead costs and payroll run in the same restaurant POS account.

- [Petpooja desktop builds](https://blog.petpooja.com/industry-business-guides/petpooja-pos-types-lite-android-local-electron-comparison/)
- [Captain App](https://www.petpooja.com/poss/captain-ordering-app)
- [Kitchen display](https://www.petpooja.com/poss/kitchen-display-system)
- [Kitchen timing/workflow](https://blog.petpooja.com/glossary/kitchen-display-system/)
- [Billing, table management and discounts](https://www.petpooja.com/poss/restaurant-billing-software)
- [Menu management](https://www.petpooja.com/poss/restaurant-menu-management-software)
- [Online order integration](https://www.petpooja.com/poss/online-order-management-software)
- [Pricing](https://www.petpooja.com/poss/pricing)
- [Restaurant licensing/subscription terms](https://www.petpooja.com/terms-and-conditions)
- [Expense/P&L boundaries](https://blog.petpooja.com/finance-compliance/read-restaurant-profit-and-loss-from-pos/)
- [Expense audit logs](https://blog.petpooja.com/industry-business-guides/restaurants-lose-money-to-staff-theft/)
- [Separate payroll account/product](https://blog.petpooja.com/people-payroll/petpooja-payroll-is-now-attendo/)
- [TMBill products](https://www.tmbill.com/products/)
- [Restroworks POS](https://www.restroworks.com/restaurant-pos-system/)
- [Gofrugal restaurant cloud POS](https://www.gofrugal.com/cloud/restaurant-point-of-sale.html)
- [Gofrugal licensing alternatives](https://www.gofrugal.com/plans-pricing.html?business=16&dptype=cloud)
