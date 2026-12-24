# Plateora for Windows — 0.2

## Version 0.4.0 — username sign-in (10 December 2026)

Use `release/PLATEORA-Setup-0.4.0-x64.exe`. Update the central/master service first, then the customer desktop. Sign in using the username shown in the owner/staff account console. Contact email is a separate optional field. Existing passwords, restaurant records and employee identities are retained. New desktop staff usernames require central connectivity; existing offline sign-in and billing remain available under the existing licence policy. See [USERNAME-ACCOUNTS.md](USERNAME-ACCOUNTS.md).

## Version 0.3.4 — wordmark spacing (10 December 2026)

Use `release/PLATEORA-Setup-0.3.4-x64.exe` for the adjusted application wordmark spacing. Existing restaurant profiles and data are retained.

## Version 0.3.3 — branding alignment (10 December 2026)

Use `release/PLATEORA-Setup-0.3.3-x64.exe` for the aligned **M** + **ALAR** branding and the sidebar-header menu toggle. Existing records and accounts are retained. On desktop/tablet, the toggle stays inside the expanded sidebar or compact rail; on phones a workspace launcher opens the closed drawer.

## Version 0.3.2 — screen layout and Settings (10 December 2026)

Use `release/PLATEORA-Setup-0.3.2-x64.exe` for the sidebar toggle, window-contained scrolling and grouped Settings. Existing profiles and saved restaurant records are retained. See [SETTINGS-GUIDE.md](SETTINGS-GUIDE.md). The account-first sign-in, licence tiers and offline/sync policies remain as previously implemented.

## Version 0.3.1 — licence plan access (10 December 2026)

Use `release/PLATEORA-Setup-0.3.1-x64.exe`. Update the central/admin installation and customer desktop installations to enforce the same tier policy. The new version preserves restaurant profiles and local databases. Core, Growth and Scale are cumulative; only Scale permits extra outlets, head office and consolidated reports. See [PLAN-FEATURES.md](PLAN-FEATURES.md). Remote licence changes arrive on a hub's next successful sync; the existing offline lease policy is unchanged.

## Version 0.3.0 — account-first access (10 December 2026)

The current installer is **PLATEORA-Setup-0.3.0-x64.exe**. Fresh profiles open a normal owner email/password screen, check their assigned licence and offer activation or restore. Customers no longer enter server URLs, public keys or serial codes. An already-activated profile keeps its database/identity and normal local sign-in when upgraded. Offline sign-in continues on a valid configured computer; new/replacement-computer sign-in requires internet.

The provider builds the connection configuration, not the restaurant user. Run `scripts/configure-desktop.mjs` with the central HTTPS origin and then `scripts/validate-desktop.mjs` before packaging. Root application, backend, installer UI, versioned install folders and Windows registration take their version from `package.json`/the generated bundle manifest. Future supported releases can reuse the same permanent service/authority without reactivating customers.

The current 0.3.0 artifact uses the approved temporary test service and displays **Test workspace**. Update the installed master to this version before testing new customer account setup. The temporary gateway must also be running. The AWS production endpoint has not been deployed. See [ACCOUNT-FLOW.md](ACCOUNT-FLOW.md) for controlled replacement, recovery limits and master migration requirements. Historical 0.2 package details below remain useful for the installer/runtime baseline.

Updated 9 December 2026. The desktop shell starts a loopback-only Node service and opens the bundled React interface. Its pinned runtime inputs are Node 26.5.0 and Electron 45.5.0. A restaurant user does not need a separate Node installation or terminal.

## Setup and package status

The setup filename is `PLATEORA-Setup-0.2.0-x64.exe`. Its Windows wizard now follows **Welcome → Install options → Ready to install → Installing → Finish** with a white/blue interface and a visible step list. The first window opens before unpacking the embedded application.

New installations default to `%LOCALAPPDATA%\Programs\MALAR`; Browse can choose another local folder named Plateora outside protected/system/restaurant-data folders. Upgrades reuse the registered location. Start menu integration is included and the Desktop shortcut is optional. Review the location and choices before selecting Install. Setup checks its embedded SHA-256 manifest, copies a new version and reports real progress. Cancel during copying removes the incomplete version; cancellation is disabled briefly while shortcuts and registration are finalized. Errors appear inside setup with Retry and Back. Finish offers an optional **Launch Plateora when setup closes** checkbox; the install script no longer launches a second window or shows a duplicate completion message.

Installation is per Windows account, with no administrator elevation. Included install scripts run in a hidden Windows PowerShell process; their execution-policy option does not change the system's policy. The wizard includes a DPI-aware manifest and uses the Windows UI font.

The target is Windows 10/11 x64 with .NET Framework 4.8 and Windows PowerShell available. Close Plateora before updating or uninstalling. The application/setup are unsigned pilot artifacts; production signing and automatic updates are not configured.

The setup includes current accounts, attendance, billing/GST, payment, history, activation/sync and UI changes. Fresh desktop profiles require commercial hub activation; existing pilot profiles retain their records. See LICENSING-AND-SYNC.md. Native package-integrity verification passed with exit 0 and no installation performed. The bundled Node service also passed authentication, guarded payment, native OCR and static frontend checks using isolated test data. See the accompanying installer .sha256 file for the current generated artifact hash.

The install engine passed 14 checks against both a synthetic archive and the complete application archive in isolated temporary folders: install, versioned upgrade, shortcut-choice metadata, pre-cancel/mid-copy cancel, unsafe target rejection, checksum failure, uninstall and a separate data sentinel. These tests deliberately skip real Windows shortcut/registry changes and application launch. Native wizard preview verification passed navigation, retained choices, cancellation/back/finish and 13 rendered screenshots at two window sizes. Ordinary-user shortcut registration/launch and physical printer acceptance remain separate manual checks; these tests do not certify them.

The optional `desktop:nsis` target remains configured. Its 32-bit compiler could not execute in the restricted build environment. The custom setup is the 64-bit alternative, not an NSIS or IExpress installer.

## Data, receipt images and profile preferences

Desktop database/profile/logs live under `%APPDATA%\MALAR`; the database is `%APPDATA%\MALAR\malar.sqlite`. This is outside the installation directory and is preserved by uninstall. The browser/developer service uses `data/plateora.sqlite`. A fresh desktop profile uses restaurant hub activation and does not seed sample restaurants or copy/overwrite developer data. Existing activated/pilot profiles retain their records.

Original receipt images, OCR text, review history and linked financial/stock records are stored in the database. Treat its backup as restaurant data. Close the app before copying database files, or use SQLite's backup API for a consistent running backup. The master has encrypted server-backup controls when storage/keys are configured; restaurant JSON exports are data downloads rather than an automatic restore interface.

The first desktop launch selects and saves a local port in `desktop-port.json`. Reusing that origin preserves browser drafts and theme preferences in the desktop profile. An occupied saved port causes an error rather than attaching to an unknown service. A second app instance focuses the existing window; quitting stops its own child server.

The four local themes are White default, Current, Blue & White and Dark. Preference persistence is local to the profile/origin. Clearing the profile or using a different origin can reset preferences. Browser checks passed all four themes across 16 views at 1440px/390px, including saved selection and draft/reload persistence. This does not establish a normal packaged-desktop GUI/restart pass.

## Individual staff use

Owners create each person's login in User rights and can create linked attendance profiles for assigned outlets in the same save. For an existing employee, the owner explicitly chooses Login account in Team & attendance; matching names are never used as identity. Staff sign in separately, use My attendance for their own clock-in/out/breaks/leave and advance their assigned tasks. Owners/managers retain employee/team management and task verification. This does not connect independent devices; the service remains loopback-only.

Orders and paid receipts retain creator/collector name snapshots. Reports & tax → Staff activity gives authorized owners/managers monthly cashier ranks, attendance and recorded role actions, with CSV exports. Completed paid bills are credited to their creator using Asia/Kolkata settlement dates; collection is separate. Equal completed counts share a rank; unknown historical attribution and simulations cannot improve it. Attendance/action records do not measure idle time or every duty performed. Browser checks passed the new attendance and report screens in all four themes at desktop/mobile widths; packaged Windows GUI acceptance remains outstanding.

## Native Windows bill recognition

The backend invokes the included `receipt-ocr.ps1` through Windows PowerShell and uses Windows.Media.Ocr. An English OCR language resource must already be installed in Windows; the app does not install it automatically. The adapter selects available English recognition support and reports a useful error when it is missing.

The HTTP upload interface supports JPG, PNG and WEBP up to 8 MB and 20 megapixels, with the OCR engine's own dimension limit also enforced. Recognition runs locally and uses a temporary image file that is cleaned up after the attempt. Missing quantities trigger a local Tesseract.js child worker, bounded to 25 seconds, with bundled code, WebAssembly and English language data. No separate Tesseract/Python install, network download or external OCR API is required. `desktop:prepare` copies the pinned OCR dependency closure and language model into the packaged resources.

Recognition produces a review draft, not an approved purchase. Correct missing/uncertain quantities and units, verify tax and totals, and confirm the original image before receiving inventory or recording an expense. Native four-sample extraction and a browser image-import/history flow have passed; this does not establish arbitrary-layout, handwriting or multilingual accuracy.

## Printing, round-off and prepared orders

Receipt/KOT actions and File → Print/Ctrl+P invoke printing entry points. Bills display round-off separately from discount and tax, and the recorded payment must match the rounded total. Browser automation has checked print content/invocation; physical paper, drivers, unattended printing and station routing remain unverified.

Normal simulated online acceptance creates kitchen work. Whole-order Already packed acceptance records a reason and marks the POS/delivery order ready without a KOT, allowing handover and then delivered progression. It must be selected only when every item is already prepared and packed; it does not introduce a prepared-box inventory system or connect a live provider.

## Security and connectivity boundaries

The renderer uses context isolation, sandboxing and web security with no Node integration. Navigation stays on its own origin; new windows/webviews/permissions are denied. The preload exposes read-only app information with sender/frame/origin checks. API sessions, CSRF, outlet/module permissions and CSP remain enforced. Image-only blob URLs support local upload previews; original stored images require current authorization and are served private/no-store.

Local records and bundled assets do not require external internet while the local service and a valid offline licence lease are available. Primary hub activation, queued synchronization, central master accounts and signed offline leases are implemented. Deployment/domain and LAN-device configuration remain separate setup work; once a primary hub is registered, cloud operational records are read only. See [ACCOUNT-FLOW.md](ACCOUNT-FLOW.md) for current onboarding and sync limits. Live delivery providers, production merchant acceptance and the cloud-to-offline-hub payment bridge remain outstanding.

## Build and verify

```powershell
cd <Plateora project folder>
npm ci
npm run build
npm test
npm run desktop:dist
```

`desktop:prepare` prepares the exact Node runtime/license and checksum-verified Electron distribution on the project volume. `desktop:pack` creates the desktop directory. `desktop:dist` then compiles the custom 64-bit setup. Backend files, native OCR scripts and built frontend assets are packaged outside ASAR for the bundled Node service. Source data and restaurant databases are not package inputs.

For an existing desktop directory, `scripts/build-windows-setup.ps1` can rebuild setup. The setup supports:

```text
PLATEORA-Setup-0.2.0-x64.exe --verify-package --verification-output=C:\absolute\result.json
```

This checks archive integrity, required files and archive paths without performing installation. Record that result and the rebuilt artifact's hash; do not reuse a hash from an earlier source snapshot.

For UI-only development, `build-windows-setup.ps1 -WizardOnly` builds a small design-preview executable. `-ReusePayload` reuses the checksum-verified cached application archive and recompiles the wizard; use it only when application contents are unchanged. The wizard's native sources are `WindowsSetup.cs`, `WindowsSetupWindow.cs` and `WindowsSetup.manifest`. Path validation/install/uninstall live in the adjacent PowerShell scripts.

```text
PLATEORA-Setup-0.2.0-x64.exe --preview-wizard
PLATEORA-Setup-0.2.0-x64.exe --verify-wizard --verification-output=C:\absolute\wizard.json --preview-directory=C:\absolute\previews
```

Preview mode simulates progress and never installs or launches Plateora. Installer-engine checks are available through `tests/windows-setup.ps1`; `-RealPayload <absolute payload folder>` tests the complete archive in an isolated `PLATEORA-setup-test-*` temporary folder without modifying actual shortcuts or registration.

An isolated desktop smoke mode is available with `--smoke-test`, `--smoke-profile=<absolute test folder>` and `--smoke-output=<absolute result>`. It refuses the normal restaurant data directory. Restricted execution previously prevented Electron from reaching a normal GUI smoke run, so successful desktop GUI/install/restart acceptance is not claimed. No sandbox-disabling workaround is shipped.

Do not include private uploaded bill images, raw OCR outputs, runtime databases/WAL files, logs, credentials or smoke profiles in source exports. See [VERIFICATION.md](VERIFICATION.md) for the latest recorded checks.
