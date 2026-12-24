# Plateora 0.5.1 — Owner feature visibility and dashboard correction

Fixed a genuine Core-plan routing bug: Dashboard and Reports & tax previously rendered the same `CoreReports` component. Core now opens a dedicated daily restaurant dashboard with saved sales, order counts, open bills, seven-day trend and service shortcuts. Reports & tax opens GST tracking by default. Growth and Scale retain their detailed dashboard and local assistant; their reports page is separately titled Reports & tax and also opens GST tracking by default.

Restaurant owners now see the complete navigation, with a lock on modules outside their current plan. Opening a locked module explains the required plan without loading its protected API. A new Features & licence page lists 18 built module groups with included/required-plan labels and a direct route to licence settings. Employee menus continue to follow their role permissions. Plan enforcement and restaurant isolation remain server-side.

The installed application was confirmed as 0.5.0. The signed-in Dheena Cafe owner is assigned Core with validity through 2026-12-10. On 2026-12-11 that licence is expired even though its stored configured status is active; expiry independently blocks business writes. The user explicitly chose **Keep Core; I’ll manage its licence in master admin**. No restaurant licence, expiry, account, password or business record was changed.

To renew an existing plan: sign in to master admin, open Restaurants, choose the restaurant console, then Licence & payments / Manage licence. Save the intended plan, active status and validity date. Matching offline desktops receive the licence through their normal signed synchronization flow when connected.

## Verification

- Production frontend build passed.
- Six backend licence/role/tenant regression tests passed, including downgrade and signed offline tier updates.
- Browser tests passed for all three owner plans: dashboard vs reports separation, visible/locked modules, the 18-group feature catalogue, staff controls, backend denial of excluded modules and live downgrade behavior.
- Four themes were checked on desktop/tablet settings; dashboard, reports and feature access were checked at 390 and 939 CSS pixels for each plan.
- The existing workspace browser suite passed 39 workflow/layout checks with no page errors.
- Staged package verified 69 application/resource files and 235 bundled OCR files; four new workspace/report endpoints passed a smoke test using the bundled runtime.

UI evidence: `.test-results/v21-browser`. Workspace evidence: `.test-results/v28-workspace`. Package evidence: `.test-results/v29-owner-access`.

## Installation

Install `release/PLATEORA-Setup-0.5.1-x64.exe` to receive the correction in the installed desktop application. Building source does not replace files in the currently installed 0.5.0 application. Web and connected mobile clients receive the UI from the updated server they use. This remains the configured test-channel distribution; this patch does not deploy AWS or complete all planned reference-product features.

The Restaurant OS reference review from the previous turn did not port that project's complete interface or cooking-stock implementation. The existing Plateora modules are retained; this patch fixes their visibility and the duplicated Core dashboard and introduces a clearer daily overview. Full reference parity is not claimed.
