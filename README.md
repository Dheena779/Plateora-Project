# Plateora

Android/iOS mobile companion work is in `mobile/`. Read [MOBILE.md](MOBILE.md) for connection setup, build commands and the offline/signing limits.

Updated 10 December 2026. Fresh installations now use **Sign in → Check licence → Activate or restore → Restaurant**. Customers enter only owner email/password; provider connection/key configuration is bundled. Existing local profiles keep their data and activation during supported updates. See [ACCOUNT-FLOW.md](ACCOUNT-FLOW.md) for owner recovery and [LICENSING-AND-SYNC.md](LICENSING-AND-SYNC.md) for provider build configuration and compatibility.

Update the installed central/master application before new clients. The current build uses the approved temporary Infinix test service and is labelled **Test workspace**. AWS production deployment is not complete. Only successfully synchronized data can be restored after hardware loss. Historical 0.2 notes below remain the implementation baseline.


# Plateora restaurant operations — 0.2

Updated 5 December 2026. Plateora has separate master-administrator and restaurant-owner workspaces, with billing, kitchen tickets, tables, stock, purchasing, finance, reports, staff accounts and attendance. It uses React/Vite, a Node HTTP API, SQLite and an Electron desktop shell with bundled Node.

Plateora includes the restaurant workspace, operator-managed tenants/licences, primary-hub offline activation, snapshot/delta synchronization and an Android connected-companion pilot. AWS deployment and general multi-device, bidirectional operational synchronization remain outstanding. The iOS project is not yet compiled. See [CENTRAL-CLOUD-FLOW.md](CENTRAL-CLOUD-FLOW.md) for the shared account/data design and implementation gaps. See LICENSING-AND-SYNC.md and SERVER-SETUP.md before commercial onboarding. [Feature status](FEATURES.md) and [verification](VERIFICATION.md) distinguish implemented behavior from remaining work.

## Run the source application

From the Plateora project directory, build and start the local web workspace:

```powershell
npm ci
npm run build
& '.\Open Plateora Web.cmd'
```

For web-first review, keep the installed Plateora desktop service running. In the source folder, run `npm run build` and then `npm run web:review`, and open `http://127.0.0.1:4174`. This serves the current web build and uses the installed service for accounts and data. Rebuild and refresh this address to review changes before packaging the desktop or mobile app.

Open [Plateora on port 4178](http://127.0.0.1:4178/) to use this project's existing `data/plateora.sqlite` database. The launcher requires an existing application-owner account. To open an installed desktop or hosted workspace, use `npm start`. With an explicit `DB_PATH`, that command starts the configured data server. The project requires Node 24+ with `node:sqlite`.

There is no public restaurant signup and no demo-login shortcut. The application owner signs in as **master administrator**, creates each restaurant and initial owner, records software payment and issues its licence. The restaurant owner changes the initial password and creates employees in **User rights**. Default server startup does not seed sample restaurants. Tests create their own isolated fixtures; an explicit development `MALAR_SEED=1` opt-in is separate from normal startup.

See [ACCOUNT-FLOW.md](ACCOUNT-FLOW.md) for onboarding, restaurant configuration, downloads and current cloud/offline limits. Credentials are stored as password hashes, not embedded in the application source.

## Windows application

See [DESKTOP.md](DESKTOP.md) for setup, data locations, native OCR prerequisites and build instructions. The desktop shell starts its own loopback service without requiring the restaurant user to install Node or open a terminal. The current installer has been rebuilt and passed package integrity checks; normal Windows GUI installation and hardware acceptance remain outstanding.

## Restaurant workflow

1. Create a dine-in, takeaway or delivery order. Confirming items saves the order and a kitchen ticket. Later items create a separate KOT batch containing only those additions.
2. Kitchen staff advance tickets through preparing, ready and served. Preparation and payment have independent states.
3. Authorized staff apply percentage/fixed discounts and, when required, round the final payable. Settlement manually records cash/card/UPI or split payments. It does not verify a bank transaction.
4. Floor & tables manages areas, maintenance, reservations and eligible open-order moves/merges.
5. Purchasing receives stock and maintains supplier payables. Recipes consume ingredients once on settlement; insufficient stock rejects settlement atomically.
6. Finance records expenses and customer invoices/receipts. Reports summarize stored transactions and recorded costs.
7. Each staff member signs in with an individual account and uses My attendance for their own clock-in, breaks, clock-out and leave. Owners/managers manage employees and verify assigned work. Reports & tax → Staff activity shows monthly cashier rankings and recorded activity by role.

### Individual staff accounts and work records

The owner opens **User rights → Create staff login**, supplies a unique email/password, chooses the role and assigned outlets, and leaves **Create attendance profiles** selected. This creates a separate employee profile linked to that login in each missing assigned outlet. Supported roles are owner, manager, cashier, waiter, chef and general staff. The general staff role starts with attendance and assigned-task access; the owner can review module permissions.

Existing users are not matched to employees by name. For an existing employee, the owner opens **Team & attendance → Employees**, edits the employee and chooses **Login account**. Alternatively, **Set up attendance** in User rights creates missing profiles. It preserves existing links and history. An unlinked or inactive profile cannot clock in. Staff use **My attendance** for their own time and leave; a historical date selection does not backdate a clock action. An open overnight shift must be closed before another is started. Owners/managers retain team administration; staff cannot create employees, clock another employee or approve leave.

Tasks are assigned by an owner/manager to a linked employee. That employee can see their own assignments, start them and mark them complete. A supervisor verifies completion. Staff cannot edit task details, reassign work or update another employee's task.

Orders, details and receipts show the saved **Taken by** name. A paid receipt also shows **Payment recorded by**; another cashier collecting payment does not replace the creator. Names and roles are saved at the action and survive later account edits. Unknown historical creator/collector information is shown as not recorded rather than guessed.

Owners and managers with report access open **Reports & tax → Staff activity**. The first visit defaults to the current month through today; Report month selects a past complete month or the current month to date. Dates follow Asia/Kolkata. Cashiers rank by completed paid orders credited to the cashier who created the bill, using settlement dates. Equal completed counts share a rank; zero completed orders are unranked. Net order sales and payment collection are separate credits. Open/cancelled bills do not earn completed-order credit; merged source bills are separate and the final paid target bill earns its creator's credit. Unknown historical attribution and simulations do not improve the ranking.

The same report shows recorded attendance, orders, kitchen transitions, completed tasks, payment actions and last recorded activity. Attendance excludes recorded breaks, clips to the chosen dates and counts overlapping outlet intervals once; historical break totals are prorated when needed. These records help review recorded work but do not measure idle time or every duty performed. Separate CSV exports are available for cashiers and staff activity. Individual accounts still use the local service; independent waiter phones or kitchen devices are not connected by this feature.

### Purchases and Inventory

**Purchases & suppliers** has Purchase orders, Purchase history, Suppliers, Bill images, and Payments & balances. Its summaries count received bills, amounts recorded as paid, outstanding supplier balances and orders awaiting receipt. Purchase CSV imports use existing materials/suppliers and show an editable review before creating an order; stock is added separately with **Receive stock**. Unreceived orders are excluded from supplier dues.

**Inventory** has Stock overview, Low stock, Recipes, Stock ledger and Closing stock. Add materials, import material/opening-stock CSV files, and record wastage or adjustments here. Incoming supplier purchases belong in Purchases. Recipe consumption is recorded once on food-bill settlement. Inventory-only staff receive the menu names needed to map recipes without gaining Menu management or supplier-balance access.

Purchase CSV columns are `material` (or `material_id`), `unit`, `quantity`, and `unit_cost` in rupees; optional columns are `tax_percent`, `supplier`/`supplier_id`, `reference`, and `due_date` in YYYY-MM-DD format. One file represents one order, up to 100 lines/1 MB. Unit aliases are accepted, but quantities are never converted between kg/g or L/ml. The downloadable template is separate from the Inventory opening-stock template. Supplier payments shown here are amounts recorded on receipt; subsequent supplier-payment entry remains unimplemented.

### Final-payable round-off

Nearest-rupee mode changes `₹206.95` to `₹207.00` with a separate `+₹0.05` adjustment. It can also round down. The adjustment follows discount and tax calculations; it does not change their stored values. Receipts and collected totals include it, while net sales and tax remain separate.

Nearest mode recalculates when the bill amount changes. The API also supports a reasoned manual target within ₹10 of the unrounded total. A manual target is cleared when the calculated bill amount changes. Paid bills cannot be rounded again. Split payment amounts must equal the rounded payable exactly.

### Read a purchase or expense bill image

Use bill-image import to upload a JPG, PNG or WEBP, then review its extracted supplier, reference, actual purchase date, quantities, units, line amounts, tax and total. Supported uploads are at most 8 MB and 20 megapixels, subject to the native OCR engine's additional dimension limits.

Recognition uses local Windows English OCR, with a bundled offline Tesseract.js pass for missing quantities/units. The host must already have an English Windows OCR language resource installed. OCR code, WebAssembly and English model files are packaged locally; receipt images are not uploaded and recognition downloads nothing. Other languages, handwriting and arbitrary receipt layouts are not validated.

Unit is a dropdown. Recognized bill notation such as `kg`, `L`, `ml` and `gm` remains visible and is saved with the reviewed record. Stock units remain canonical, and changing a unit never converts a quantity automatically. **Read image again** rereads the saved original for an unreceived draft and replaces its review fields; received records cannot be reread into stock.

Missing quantities or units require correction; the application does not silently replace them with a quantity of one. Review warnings and the original image, reconcile any total difference or round-off with a reason, and explicitly confirm review before receiving:

- **Inventory mode:** creates a supplier/material as needed, a received purchase order, stock movements and a payable in one transaction. Inventory and purchasing write rights are required.
- **Expense mode:** records an expense and its payment balance without adding raw-material stock. Expense write rights are required.

The reviewed pre-tax line amount is authoritative; unit cost is derived from it and the confirmed quantity. The actual purchase date is retained separately from the import time. Exact-image and entered bill-identity checks help prevent repeat imports. They are not a guarantee of detecting every differently photographed or differently entered duplicate.

**Purchase bills** retains review drafts, original images and linked received records. Original images require current outlet/module authorization and are served with private, no-store caching. OCR results and original images are restaurant data stored in the local database.

### Online-order simulation

Swiggy, Zomato and website orders are explicitly simulated:

- **Accept to Kitchen:** creates one POS order and KOT, then requires preparation before ready, handover and delivered progression.
- **Already packed · accept as ready:** use only when every item in the order is already prepared and packed. This records the confirmation reason, creates one ready POS order and no KOT, and permits delivery handover followed by delivered status.

Prepared fulfillment cannot later be changed to a different mode. Additional items and mixed merges are rejected for that prepared order. An ordinary POS request cannot forge this bypass. Customer item/quantity/price/tax snapshots are retained during acceptance. No separate box-stock or prepared-batch inventory system is implied.

### Appearance

The Theme selector offers **White** (default), **Current**, **Blue & White** and **Dark**. The choice is saved locally for the browser/desktop profile and reused on reload. It is not an account preference synchronized through a cloud service. If local storage is unavailable, the selected appearance can apply only for the current session.

## Data and offline limits

The local web launcher uses `data/plateora.sqlite`. New desktop profiles use `%APPDATA%\Plateora\plateora.sqlite`. Existing desktop installs continue to use the database saved in their original profile.

Back up before an upgrade. Close Plateora before copying database files, or use SQLite's backup API for a consistent running backup. A built-in production backup/restore workflow is not implemented.

Local records, bundled assets and supported native OCR do not require external internet while their local services and Windows resources are available. A browser draft can survive a local-service outage, but an order cannot be confirmed until that service returns. The loopback-only application does not connect independent waiter phones, kitchen tablets or remote outlets.

## Build and check

```powershell
npm run build
npm test
npm run desktop:pack
```

`desktop:dist` builds the custom 64-bit Windows setup; `desktop:nsis` retains the optional NSIS target. See [DESKTOP.md](DESKTOP.md) for the restricted-environment packaging and GUI-validation limits. Completed regression, browser, bundled-runtime and installer-integrity checks are recorded in [VERIFICATION.md](VERIFICATION.md).

Source is under `src/`, `server/`, `tests/`, `electron/` and `scripts/`. Distributable source must exclude runtime databases/WAL files, private uploaded bill images, raw OCR captures, logs, credentials and scratch/verification profiles. Copying source does not back up restaurant data.
