# Plateora licence plans — 0.3.1

| Feature | Core | Growth | Scale |
| --- | --- | --- | --- |
| POS, dine-in, takeaway and manual delivery billing | Yes | Yes | Yes |
| Menu, tables, separate table bills, kitchen and counter collection | Yes | Yes | Yes |
| Discounts, round-off, GST configuration and basic sales/GST reports | Yes | Yes | Yes |
| Individual staff login accounts, roles and password changes | Yes | Yes | Yes |
| Payment settings, bill history controls and owner JSON data export | Yes | Yes | Yes |
| Inventory, recipes, purchases and image/CSV purchase imports | — | Yes | Yes |
| Expenses, invoices, attendance and tasks | — | Yes | Yes |
| Detailed business analytics and staff performance reports | — | Yes | Yes |
| Online-order inbox and configured delivery integration tools | — | Yes | Yes |
| Multiple outlets, head office and consolidated reports | — | — | Yes |

The master administrator assigns the plan when creating or renewing a restaurant licence. A restaurant owner cannot change a licensed plan through the POS. Employee roles and custom permissions further restrict access within the selected plan. Granting a permission does not unlock a feature excluded by that plan.

The interface hides unavailable modules and disables their permission controls. The server independently rejects their API requests, including bill-image imports, extra-outlet creation, head-office publishing and consolidated reporting. Core has its own basic reports screen and retains date-range GST tracking. The plan description appears in the master licence form and the restaurant owner's Settings.

Core and Growth use the business's first-created outlet. On downgrade, additional outlet access is suspended and management records remain saved. Upgrading restores access to those records. Existing staff assignments are retained; an employee assigned only to an unavailable outlet needs the owner to assign an available outlet. The owner can still download all of their business's records in JSON. Master administrator monitoring, scoped audited support and backup access remain available across plans.

On an online local server, changed entitlements are evaluated on each request and the interface refreshes them. Desktop hubs receive authority changes during the existing signed sync process. A disconnected computer cannot learn about a remote plan change until it reconnects; its existing offline licence lease rules still apply. This release does not change the offline lease duration or licence expiry rules.

Plans do not turn unfinished integrations into live services: Swiggy/Zomato remain simulations, real payment acceptance requires merchant configuration, and statutory GST filing is not implemented. Legacy local pilot profiles retain their previous unrestricted features for compatibility; the tier rules apply to master-provisioned licensed restaurants.

Validation: `tests/v21-plan-access.test.mjs` checks direct API access, role/tenant boundaries, cumulative tiers, upgrades/downgrades, record preservation, master support and signed desktop sync. `tests/browser/plan-access.mjs` checks all tier menus, reports, staff controls, Settings, live downgrade and four themes at two viewport sizes.
