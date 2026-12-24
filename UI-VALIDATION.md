# Plateora UI and workflow validation

## Coverage

The audit covered 21 restaurant workspace pages and seven administration pages. Settings sections, task views, and restaurant account sections brought the total to 48 distinct screen configurations.

The responsive audit ran 674 screen and viewport combinations, inspected 12,858 visible control and heading occurrences, and checked five dialogs at a short, narrow viewport. A component can appear in several checks. The counts describe the rendered instances inspected by the audit.

| Workspace | Pages covered |
| --- | --- |
| Restaurant service | Dashboard, Operations console, Point of sale, Floor & tables, Orders, Kitchen display, Online orders |
| Restaurant management | Menu management, Inventory, Cooking, Purchases, Finance, Reports & tax, Customers |
| People and administration | Team & attendance, My attendance, Tasks & issues, Staff Users, Head office, Settings, Features & licence |
| Platform administration | Overview, Restaurants, Licence management, Client billing, Devices & sync, Admin activity, Server backups |
| Restaurant account | Overview, Owner accounts, Licence & payments, Devices, Restaurant workspace, Data & export |

Chrome viewport widths were 320, 375, 425, 505, 619, 768, 1024, 1280, 1440, 1920, 2560, 3440, and 3840 CSS pixels. Chrome page zoom was verified at 80%, 90%, 100%, 110%, 125%, 150%, 175%, and 200%. Account sections received five additional viewport checks per section.

## Findings fixed

| Finding | Change and verification |
| --- | --- |
| Browser Back could leave Plateora after several in-app page changes | Restaurant workspace pages, settings sections, administrator pages, and restaurant account sections now create scoped browser history entries. Verified Back, Forward, reload, and returning to the restaurant list after opening multiple account tabs. |
| A narrow navigation drawer stayed over the restored page if it was open when the user pressed Back | Browser history navigation now closes the open drawer. Verified at 425 CSS pixels. |
| Changing dates in a restaurant account refetched device policy, registered devices, purchases, and activation details | Reporting-date changes now fetch the overview only. The browser test counts the supporting requests during a date change and requires zero. |
| Several rarely opened screens increased the initial transfer | Customers, Cooking, Tasks, administrator dashboard, and business reporting screens now load on demand with loading feedback. The initial JavaScript fell from about 966 kB to 809 kB minified, or 270 kB to 233 kB gzip. These figures are build sizes. |

## Validation results

| Area | Results |
| --- | --- |
| Navigation and interaction | Back and Forward restored selected pages. Reload kept the current page. The history test saved a menu item, navigated away and back, and confirmed the saved item remained visible. It also verified returning from an administrator's read-only restaurant workspace. |
| Layout, alignment, and typography | No page overflow, top-bar overflow, or checked controls extending outside their page container were flagged in the responsive matrix. The audit allowed scrolling inside wide table and list containers. Text and alignment checks covered rendered content in the test data. |
| Buttons, forms, menus, and dialogs | Browser tests exercised sign-in, password visibility, keyboard focus, narrow-screen toolbar overflow, menu item saving, purchase and staff forms, licensing, and finance expenses. Representative dialogs were opened, checked against the viewport, and closed through their buttons. |
| Dashboard and data grids | The viewport and zoom matrix covered the rendered dashboard cards, table headings, buttons, filters, and available empty states. Finance tests also exercised summary card spacing and closeout changes after a saved expense. |
| Date and time controls | Browser tests covered immediate application of date presets, custom ranges, invalid ranges, Escape dismissal, the account reporting request count, and date control placement in Orders and Finance. |
| Themes and keyboard | Search focus and input fitting passed in all seven themes at desktop and narrow POS widths. Tests exercised keyboard access to search controls and menu dismissal. |
| Live updates | Two signed-in sessions watched the last cooked portion. When one session submitted the order, the other showed Sold out without a reload and displayed a stock change message. The purchase receipt also updated inventory in another session in 592 ms on the local test setup. |
| Regression | All 298 tests in the standard application suite passed. Three older test expectations were updated to reflect the existing rule that staff task access requires an explicit grant. Separate Chrome flows passed for sign-in, current bill and kitchen, administrator service setup, licence plans, expense types, search, menu photos and GST, tickets and routines, six staff roles, purchases, inventory, cooking, finance closeout, customer rewards, receipts and tokens, and floor area management. |

## Remaining coverage

The responsive matrix and targeted flows cover the paths and test data listed above. Exhaustive coverage of every record state, long label, keyboard sequence, and external integration remains pending.

The older self-attendance and stock-purchase browser scripts stopped at a retired login shortcut. The master-control script stopped at an action that has moved into the account row menu. Newer browser flows covered attendance and staff access, the purchase-to-stock workflow, and account navigation. Finishing the remaining steps in those legacy scripts requires updated sign-in fixtures and selectors.

This pass used Chrome and local test accounts. Safari, Firefox, installed mobile and Windows builds, live payment-provider transactions, receipt printers, and physical attendance devices require separate verification in their respective environments.

## Evidence

- [Responsive audit results](.test-results/responsive-audit.json)
- [Application regression results](.test-results/ui-regression.log)
- [Browser navigation and live update test](tests/browser/workspace-history.mjs)
