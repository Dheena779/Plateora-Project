# Plateora licensing, sync and recovery — 10 December 2026

For the shared AWS account/data flow across desktop, web and mobile, read [CENTRAL-CLOUD-FLOW.md](CENTRAL-CLOUD-FLOW.md). The current primary-hub upload protocol is not yet a general multi-device operational sync protocol. Hosting this server alone does not complete mobile-to-cloud-to-offline-desktop synchronization.

## Account-first desktop access in 0.3.0

The standard customer signs in with owner credentials. A provider-configured HTTPS origin and pinned public authority are bundled in `server/desktop-service.json`; no technical fields or serial redemption are shown to the customer. The master assigns the restaurant licence and manages computer/offline allowances from the customer Devices section. New account registrations use an internal account grant and do not create a fictitious software-payment record. Actual software purchases remain separately recorded by the operator.

Authenticated first-password rotation precedes activation. The server checks the current owner state again inside registration/password transactions, so an administrator reset during an in-flight request cannot be bypassed by stale authentication. Activation is tenant-bound and signed by a protected device key. The successful device import starts a local authenticated owner session. Existing per-account role controls remain unchanged.

Recovery requires a new local profile, valid owner credentials and an active licence. It shows last-sync information and requires explicit confirmation before atomically revoking a prior primary and registering its replacement. Retry uses the same persisted identity, including after a lost activation/bootstrap response. A second recovery attempt with stale selected-device information fails rather than silently replacing a different newly registered computer. Recovery restores central records only; unsynchronized records and manual refunds cannot be invented. Offline revocation remains bounded by the outstanding signed lease.

Provider release steps: `node scripts/configure-desktop.mjs --server-url=https://your-service --channel=production`, then the normal desktop build. An offline build may read an already-trusted public PEM using `--authority-file=<public.pem>`. Private signing keys must never enter the installer. `scripts/validate-desktop.mjs` rejects missing configuration and temporary tunnel/loopback production destinations. Use `--channel=test` only for temporary testing. Update central code before new clients; old manual APIs below remain compatible.

## Legacy purchase and serial activation (0.2 clients)

The application operator creates a restaurant business, initial owner and active licence expiry. After receiving cash/GPay/bank payment, open **Customer monitoring & activation**, record amount/method/reference and generate its activation code. Codes look like `PLATEORA-XXXX-XXXX-XXXX-XXXX-XXXX`: twenty random base32 characters (100 bits of randomness). Only the SHA-256 hash is stored, and the plaintext code is shown once. Each code belongs to one business and has a device limit and offline-day allowance.

The purchaser installs Plateora on a fresh Windows profile, enters the server origin, licence authority public key, owner credentials and serial code, and changes the initial password. The hub verifies the server public key before submitting credentials. Its Ed25519 device identity proves possession of a private key. The server returns a signed certificate bound to business/device/key, issue time, plan and offline expiry. Windows protects the device private key using DPAPI for the current Windows account. A non-Windows hub requires `MALAR_HUB_KEY_SECRET` containing a private 32-byte base64 key.

Interrupted activation retries reuse the protected identity. Existing pilot/customer databases are never overwritten by activation. Existing desktop profiles remain pilots; arrange a separate commercial profile and explicit migration before transferring pilot data. Terminal seat registration exists in the API, but automatic mobile enrollment and native mobile packages are not implemented.

## Offline authority and cloud sync

One active primary hub per business owns business writes. Cashier, waiter and kitchen accounts share that server. Cloud browser sessions show replicated records; business changes happen on the hub. Platform licence/purchase/device operations remain central. Operator support is audited, reasoned, scoped to one business, bound to the original operator session and expires after fifteen minutes. It cannot bypass cloud write restrictions for hub-owned businesses.

Before uploading, the hub persists a frozen batch ID, expected cloud version, changed rows and the sent checkpoint. Requests sign the timestamp, nonce, route and payload hash. The server validates device/tenant/replay protection, foreign references and paid-history immutability, then atomically imports the rows and stores a durable batch receipt. Lost acknowledgements retry the same batch without duplicating sales/stock. Changes made during the upload remain for the next batch.

Successful sync renews the offline certificate while the business licence is active. Default offline validity is seven days, configurable one to thirty, bounded by licence expiry. Suspension takes effect when the device contacts the server or its lease expires. Offline revocation cannot be instantaneous. Backward-clock checks detect ordinary clock changes; this is not tamper-proof DRM against a computer administrator.

Current transport limits are 30 MB changed rows and 48 MB initial response, with in-memory snapshot assembly. Large image backlogs or cloud version conflicts retain local data and need operator reconciliation. Never erase pending batches or reset version counters to bypass a conflict. Sync and back up before planned device transfers; a revoked offline hub can still contain newer unsynchronized records.

To start a fresh commercial hub from source, set `MALAR_HUB_MODE=1` and `DB_PATH` to a NEW database, then run `npm start`. Do not point activation at an existing pilot database. New desktop installations select hub mode automatically. Initial setup is available only from the local computer.

## Tablets and local networking

Use a trusted HTTPS hostname/reverse proxy, exact `MALAR_PUBLIC_ORIGIN`, server binding and firewall rules to expose the primary server on the restaurant network. The packaged desktop service binds loopback by default. LAN discovery, automatic certificates and Android/iOS installers are not supplied. Network clients need to reach the hub to finalize sales; independent disconnected devices do not merge competing paid bills.

Manual UPI requires a human merchant-payment confirmation. Hosted Cashfree verification exists, but there is no central-webhook-to-offline-hub payment bridge or outbound remote-support tunnel. Do not enable competing cloud billing for a hub restaurant as a workaround.

## Backups and restore

`MALAR_BACKUP_DIR` and `MALAR_BACKUP_KEY_FILE` enable a backup check every minute and a consistent SQLite snapshot at most daily. `MALAR_BACKUP_RETENTION` defaults to thirty files. The operator can also select **Create backup now**. Backups use SQLite's backup API, integrity/foreign-key checks and AES-256-GCM authentication/encryption. They contain all central tenants and are not downloadable by restaurant accounts.

Disk backups require separately configured off-site storage. Preserve signing and encryption keys separately. To restore into a NEW output file:

```text
node scripts/restore-backup.mjs backup.plateorabackup backup.key NEW-restored.sqlite
```

Wrong keys/tampering fail authentication; existing output files are never overwritten. Before replacing production: stop the service, preserve current data/keys, validate the restored database/tenant totals, invalidate restored sessions and reconcile device batches newer than the restored cloud version. Cloud restore is not an automatic multi-master merge.
