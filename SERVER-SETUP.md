# Plateora central server setup

For the shared AWS account/data flow across desktop, web and mobile, read [CENTRAL-CLOUD-FLOW.md](CENTRAL-CLOUD-FLOW.md). The current primary-hub upload protocol is not yet a general multi-device operational sync protocol. Hosting this server alone does not complete mobile-to-cloud-to-offline-desktop synchronization.

Prepared 4 December 2026. These files prepare a server deployment; no server, domain, TLS certificate or live merchant account has been provisioned or tested here.

## Remote activation troubleshooting — 9 December 2026

`127.0.0.1`, `localhost` and `::1` point to the computer on which they are entered. A client at a different location cannot use the admin desktop's localhost URL. Internet access alone does not change that routing. An active licence and correct code still need a reachable central server.

Use an owned HTTPS hostname for the central server, configure its DNS/TLS and set `MALAR_PUBLIC_ORIGIN` to that exact origin. The admin customer console now obtains the configured activation origin from the server and does not present the desktop's localhost URL as a customer handover address. The hub displays a specific local-address warning and distinguishes connectivity failure from licence rejection. Changing these messages does not create hosting or open a network route.

For an existing local master with already-issued accounts/codes, choose that profile as the migration source. Preserve a consistent SQLite backup and the same `license-authority/private.pem`, `public.pem` and `backup.key`. Restore them securely into the hosted data volume with the app's file ownership before starting it. Do not generate new signing keys over an existing authority, omit the existing licence tables, or start an independent empty master and expect old activation codes to work. Keep the original profile as a recovery copy and use the hosted master as the authority after verifying the migration. Private keys/database backups must not go into the source export or container image.

After deployment, verify the customer can reach the HTTPS origin, then retry the existing installer with that URL and its matching owner/code/public key. Reinstallation is unnecessary for the connectivity correction. The default container flow below is for a **fresh** authority; when migrating, restore the existing authority instead of running the key-generation/bootstrap steps.

The Docker build stage now copies `server/` before compiling the frontend because shared preparation/address helpers are imported from it. Docker is unavailable in this Windows workspace, so an actual Linux image build/TLS/remote-client activation must be checked on the selected host.

### Temporary cross-computer test without a domain

A development-only HTTPS tunnel can reach the existing local master while its computer and Plateora remain running. `scripts/test-activation-gateway.mjs` provides a loopback gateway limited to one selected owner email: it permits licence public-key retrieval, that owner's sign-in/password change/device activation and signed bootstrap/sync. Web, master-console and unrelated-owner sign-in routes are blocked. Only sessions issued through this gateway can call its owner password/activation routes. It logs route/status/time, not passwords, activation codes, cookies or request bodies.

Use a separately downloaded/checksum-verified tunnel helper to expose the gateway, not the entire admin service. This is a temporary test transport, not an AWS deployment or production central address. A random tunnel hostname can change when restarted; a test hub activated against it will need an explicit server transition when moving to a permanent origin. Synchronize its test data before that transition. Quick Tunnels do not support SSE, so use this restricted native activation/signed-sync path rather than the hosted admin web UI.

The current test targets the already-running local admin profile that issued the customer's code. It does not copy the account to the separate source/development database and does not change the owner's password itself. The final first activation is performed by the customer on their computer.

## Account model

The application operator signs in to a separate console and creates a licensed restaurant business with its initial owner. The owner changes the initial password, then creates co-owners, managers, chefs, waiters, cashiers and general staff inside that business. Authorized managers can create operational staff within their assigned outlets and permission limits. Only the operator creates restaurant businesses or changes their licences. Outlet switching stays within the signed-in business.

Owner and staff passwords are stored as salted scrypt hashes. Password changes require the current password and revoke all sessions for that account. There is no public restaurant signup endpoint. Operator bootstrap requires explicit server environment variables and never promotes a demo restaurant owner.

## Deploy after obtaining a server and domain

1. Install Docker Engine with Compose on the server. Point a domain to its public address and allow ports 80/443. The application port is internal to the Compose network.
2. Copy this source project to the server, excluding all development databases, receipt images, logs, caches and local secrets. Copy `deploy/server.env.example` to `deploy/.env` and set `MALAR_DOMAIN`, `MALAR_PLATFORM_EMAIL` and a unique initial `MALAR_PLATFORM_PASSWORD` of at least 12 characters. Restrict the environment file to the operator account.
3. From `deploy`, build the image, initialize private signing/encryption keys in the named data volume ONCE, then start the services:

   ```sh
   docker compose --env-file .env build
   docker compose --env-file .env run --rm --no-deps app node scripts/license-keys.mjs /var/lib/malar/license-authority
   docker compose --env-file .env up -d
   ```

   Do not repeat key generation on upgrades. It refuses to overwrite existing keys. Preserve private.pem and backup.key separately from database backups. Caddy requests HTTPS certificates for the configured domain. Sign in to `https://your-domain` using the operator credentials.
4. Remove both platform bootstrap variables from the environment file and run the same Compose command again. The database retains the existing operator and its password hash. Do not put live keys or environment files into source control.
5. Create a restaurant account with an active plan and a valid-through date, then hand its initial credentials to the purchaser through your chosen secure channel. The owner must set a new password before making restaurant changes. New tenants start without sample dishes or orders.

The named `malar_data` volume stores the central SQLite database, private keys and encrypted backup files. The deployment disables sample seeding and enables daily encrypted backups with thirty-file retention. The operator can trigger a backup from its console. Configure off-site copying and rehearse restore on the chosen host; same-disk copies cannot protect against losing the server. Do not delete the volume during upgrades. See LICENSING-AND-SYNC.md for restore/reconciliation instructions.

Caddy redirects HTTP to HTTPS and terminates TLS for the public domain. The app's Compose-only HTTPS check trusts Caddy's forwarded protocol and client address on the private Compose network. Keep the app port unpublished and keep untrusted services off that network. The container's loopback health check is still available. Browser downloads include the compiled interface. API handlers, credentials and the database stay on the server.

## Cashfree and manual UPI

Restaurant settings support a UPI ID/payee name and an optional private QR image. Bill-specific UPI QR codes contain the saved amount and reference. A static image cannot confirm payment; the cashier must confirm receipt in the merchant/bank application before recording a manual payment.

For verified Cashfree UPI, add merchant credentials to the server-only `MALAR_CASHFREE_ACCOUNTS` JSON, scoped to the exact business/outlet and environment. Do not enter secrets in the browser. Configure the merchant/domain with Cashfree, then enable live mode in the restaurant payment settings. Generated checkout links and signed webhook callbacks use `MALAR_PUBLIC_ORIGIN`, set by Compose to the configured HTTPS domain. Checkout runs on the customer's phone/browser, separate from the POS renderer.

The server verifies its saved order and one successful captured UPI payment with matching INR amount and provider identifiers. A scan, screenshot or browser return flag never proves payment. Duplicate notifications cannot settle or consume stock twice. Active payment intents lock conflicting bill edits and manual settlement until verified or safely cancelled. Existing verified funds can still be reconciled after a later licence expiry.

Sandbox Cashfree accepts explicitly simulated test orders only. Real POS sales require live mode; simulation cannot be silently promoted into real sales. Live merchant/domain approval, real bank settlement and hardware print acceptance are still required. Printing after confirmed payment runs while the cashier application is open; a closed application does not operate a background printer.

## Licence and deployment boundaries

New restaurant licences are enforced on the server: suspended/expired accounts can read authorized records and change passwords but cannot start new business writes. They can finish an existing own attendance clock-out/break-end and reconcile an existing provider payment. Restaurant users cannot renew licences themselves. Existing demo data is explicitly marked as a legacy local pilot, not a paid activation.

Signed device activation and primary-hub synchronization are implemented. After receiving software payment, the operator generates the customer's activation code and shares the server origin/public key. Fresh Windows profiles activate and download only their business, then bill locally and queue signed changes for cloud upload. One primary writer per business prevents competing cloud writes. Existing pilot profiles are preserved, not automatically converted. LAN clients need configured HTTPS/server access, and native mobile installers are not included. Current transfer-size/reconciliation limits and offline-lease behavior are documented in LICENSING-AND-SYNC.md. Hosted-browser sessions alone do not become independent offline billing devices.

The Cashfree integration described above runs on the hosted service. A restaurant using an offline primary hub currently uses manual UPI confirmation; central payment callbacks are not bridged into that hub. Complete that bridge and merchant acceptance before advertising automatic verified UPI on offline installations.

The included receipt recognizer uses Windows English OCR with a local quantity-recovery worker. The Linux container can host accounts, licences, billing, reports and payment integration; the native Windows receipt-image recognition path requires a Windows host or a separately configured recognition adapter. No Linux OCR certification is implied by these deployment files.

Docker images and Compose/TLS deployment have not been executed in this Windows workspace. Review the deployment on the selected server, test tenant isolation and backups, then complete merchant and restaurant acceptance before client rollout.
