# Plateora account and restaurant setup flow

Updated 10 December 2026 for Plateora 0.3.0. The application owner and restaurant owners are different roles.

## Desktop sign-in and recovery — version 0.3.0

The customer flow is **Install → Sign in → Check licence → Activate or restore → Restaurant workspace**. The provider configures the central HTTPS origin and public licence authority once in the release. Customers enter only their email/password; there are no server-address, public-key or serial-number fields. All restaurants use the same configured installer; customer accounts and databases are not bundled inside it.

New owners choose a personal password after successful sign-in, view their restaurant's assigned licence, then select **Activate PLATEORA**. A paid/active licence assigned by the master authorizes registration directly; a separately redeemed serial is unnecessary. Suspended/expired accounts can sign in to view their status and refresh after the master renews them. Fresh billing computers must be set up by an owner; staff can sign in normally once their restaurant computer is configured.

A returning owner on a fresh/replacement computer signs in with the same account and selects **Restore my restaurant**. The app downloads only that business's central records. If another primary computer is registered, the owner must explicitly confirm its replacement. Its future server access is revoked atomically with the new registration; an already-disconnected old computer can retain offline permission until expiry and must not resume billing. Records that never synchronized cannot be recovered from the central server. The owner sees the last synchronization time before confirming.

Interrupted setup reuses its protected device identity and can resume without consuming a duplicate registration. A lost registration/bootstrap reply does not overwrite local records or import another restaurant. Setup sign-in tokens expire after ten minutes and are held in memory; passwords are not saved in browser storage. A finished restore creates the local authenticated session so the customer does not need to sign in a second time.

Weekly supported-version upgrades keep the same account, local profile, device identity, licence and restaurant data. The installed filename/version/registration now follow `package.json`. An unsupported desktop protocol receives an update-required response instead of an inconsistent import. Existing 0.2 activated profiles remain usable after upgrading; legacy activation APIs remain for older clients.

Update the **central/master application first**, then distribute the 0.3.0 customer installer. The current release is marked **Test workspace** and configured for the approved temporary Infinix test service; the permanent AWS endpoint must be configured by the provider before production distribution. The current temporary gateway is limited to the selected test owner. Keep the admin service running during the test. A server migration must preserve the central database and signing authority and explicitly transition registered hubs to the permanent origin.

## Application owner / master administrator

The configured master account signs in at the normal Plateora login and automatically opens **Master admin dashboard**. It has no restaurant POS or shared sample outlets. The master creates restaurant businesses, initial owner credentials, licence plan/status/expiry and activation codes after receiving software payment. No customer self-signup endpoint exists.

The master now has dedicated navigation: **Overview, Restaurants, Licences & activation, Devices & sync, Admin activity, Server backups**. Overview shows licence counts/30-day renewals, restaurant sales/tax and software purchase revenue separately, with an India-date reporting period and downloadable summary. Search restaurant names, owner emails or outlets and filter licence status. Open a customer's console for Overview, Owner accounts, Licence & payments, Devices, Restaurant workspace, or Data & export.

### Forgotten restaurant-owner password

1. Sign in as the **master administrator**. Open **Restaurants**, find the customer, and click **Reset owner password**. The same reset form is under **Open console → Owner accounts**.
2. Choose the correct owner, enter a replacement password twice and a reset reason. The owner's current password is **not required**. Save the reset and share the replacement password securely yourself; Plateora does not send credentials automatically.
3. The owner's existing sessions are revoked. The owner signs in with the replacement password, then uses it as the current password on the required first-login change screen to choose their own password. Other customers and the master login are unchanged. A disabled owner stays disabled until explicitly re-enabled.
4. A registered offline hub receives the reset through account-authority synchronization after reconnecting. A disconnected device cannot receive a reset instantly. The reset is audited without its password value.

**My admin password** in the master header changes the signed-in master account itself and still asks for that administrator's current password. It is distinct from resetting a customer's owner password.

Production must use one chosen hosted central server/database. The development source database and installed-desktop database are separate local stores; resetting both does not turn them into synchronized central servers. Choose/migrate the master authority to the deployed server before onboarding paying clients, and use that server's URL/public key for activation. Do not create the same customer independently in both local master profiles.

In **Customer monitoring & activation → select restaurant**, the master can:

- View synchronized sales, credits, tax and dates, devices, purchases and last synchronization time.
- Open the scoped restaurant workspace to inspect menu, management, orders, reports and other owner-visible pages.
- Download that restaurant's business records in JSON, without password hashes, sessions, device keys or activation secrets.
- Edit restaurant business/owner details, enable/disable an owner, reset its password and manage licence/device status.
- Delete the confirmed restaurant and its server records, after a local recovery backup for file-backed databases. Deletion does not affect another restaurant or the master account. Customer devices can retain offline copies.

Password resets set a mandatory change on next owner sign-in. For an activated primary hub, central owner-account changes are delivered through versioned account updates during synchronization; stale hub uploads cannot overwrite an unacknowledged central reset.

## New restaurant owner

1. Receive the owner email/initial password and the configured installer from the application owner. Server details and licence authority are supplied inside the release.
2. Install and sign in. Choose a personal password when required, then activate the computer or restore the latest synced restaurant. Website users sign in with the provided owner credentials and change the initial password. Serial codes apply only to older manual-activation clients.
3. Open **Settings → Restaurant details & data**. Enter restaurant display/contact details, the selected outlet name printed on bills, address, phone, email and website. Save.
4. In **Settings**, configure inclusive/exclusive tax, CGST/SGST, GSTIN, tax enablement, takeaway kitchen/counter service, UPI/payment settings and bill-history policy.
5. Add categories/dishes/prices in **Menu management**, tables in **Floor & tables**, stock/suppliers in **Inventory/Purchases**, and expenses in **Finance**.
6. In **User rights**, create separate managers, cashiers, waiters, chefs and general staff with assigned outlets and permissions. Each employee signs in individually and uses **My attendance**. Authorized managers create operational staff, not new customer businesses.
7. Change your own password in **Settings → Account & security → Change password**. This personal section is available to every restaurant employee without granting access to restaurant settings. The initial password must still be changed before entering the workspace. For a forgotten owner password, contact the master administrator. Restaurant owners reset/manage employee accounts through User rights. Automatic email password recovery is not implemented.

## Prepared dishes and shared tables

In **Menu management → Add item / Edit item → Preparation mode**, choose Kitchen preparation, Counter / ready to serve, or **Both**. Both sends dine-in lines to kitchen for plating/service, and treats takeaway/delivery lines as ready to serve. A takeaway containing only ready lines, including a Both dish, uses counter collection with a customer receipt and collection token after payment. In mixed orders, only kitchen lines create kitchen tickets. Explicit counter takeaway can still bypass the kitchen for the whole order. Saved lines keep their preparation snapshot when the menu changes.

Selecting an occupied table in POS opens a bill chooser. Select an existing bill to add items for that group, or choose **New separate bill** for different customers at the same table. Enter an optional customer/group name before saving; it appears on kitchen tickets and printed bills. Floor & tables → View bills provides the same choice. Each bill has independent items, tickets, discounts and settlement. Closing one bill leaves the table occupied while another bill is open; it becomes free after every open bill closes. This is group billing at one physical table, not individual seat allocation.

The owner can download its own complete scoped business records from **Settings → Restaurant details & data → Download restaurant data**, optionally including stored bill/QR images. Financial/tax/staff reports also provide CSV/print where supported. The JSON export preserves record dates and is a data download, not an automatic database restore or statutory filing.

## Live operation, internet loss and current limits

Connected restaurant screens receive authenticated change notifications; reports and operational lists refresh without a manual reload. The primary hub attempts cloud sync after successful changes, with a five-second background retry. The master receives updates after the server commits an upload, and original sale/purchase/activity timestamps are retained separately from the synchronization timestamp.

One primary hub per business is the business writer. Staff devices must reach that server; restaurant Wi-Fi/LAN can remain usable when the internet link fails. The hub continues billing from local SQLite within its signed offline licence. Pending uploads survive failure/retry and resume when central connectivity returns. During an outage the remote master shows the last received data, not unseen offline transactions.

**Operational edits to a primary-hub restaurant must currently use that hub. Its replicated cloud workspace is read only. A secure remote operational command/connection bridge is not implemented.** Master licence/account changes work centrally, and supported owner-account changes are synchronized down; this is not yet unrestricted remote editing of every live menu/order/stock action.

The packaged desktop binds loopback by default. Trusted HTTPS/LAN binding, certificates/routing and the central server/domain still require deployment configuration. Browser layouts support phones/tablets, but native Android/iOS installers and independently disconnected mobile billing are not included. Live Swiggy/Zomato approvals and the central-Cashfree-to-offline-hub payment bridge also remain outstanding.

## Clean starting state

At the user's request, the source and installed-desktop restaurant databases were reset to one configured master administrator and zero restaurant businesses/outlets/orders/staff. Consistent recovery copies were preserved under each database directory's `backups/before-master-reset` folder. The configured password is not written into this document, source code or exported installer.
