# Plateora — one central account system and shared restaurant data

Status: target architecture and implementation sequence, 11 December 2026. This document does **not** claim that AWS deployment or general multi-device, bidirectional offline synchronization has been completed.

## The required behaviour

One restaurant owner account, one employee identity and one restaurant data set must work across Windows, web, Android and iOS. Installing another application must not create another master account database.

- A master administrator creates a restaurant once. Its owner can use the same username/password on every supported platform.
- An owner creates a chef, cashier, waiter or manager once. That employee retains the same account, role, employee link, attendance and order attribution on every device.
- A mobile clock-in saved online appears on the connected desktop. A desktop order appears in the permitted kitchen view. Payments, tables, menu edits, purchases and reports follow the same model.
- A device that is offline cannot receive live changes. Its local work is pending until acknowledged by the central server. Reconnection must exchange changes in both directions without duplicating or silently overwriting records.

## What caused the screenshots

The installed desktop uses `%APPDATA%/MALAR/malar.sqlite` and its saved local service port. The development web server used `data/plateora.sqlite`. These are independent master databases. The browser's Ram Cafe belongs to the development profile; the desktop screenshot's other restaurants belong to the installed profile. Equal master usernames do not make these databases the same account authority.

The new local web entry (`npm start`, `Open Plateora Web.cmd`) resolves the installed desktop service instead of creating another database. `MALAR_WEB_ORIGIN` can select a hosted HTTPS workspace. An unavailable server shows a connection error instead of falling back to another account store. An explicitly separate development server is available through `npm run dev:server`, on port 4273 by default. Both existing data files are retained; their restaurant records have **not** been merged.

This fixes the local entry point. It does not turn a computer's loopback service into an internet-accessible central server.

## Shared-cloud design

```mermaid
flowchart TD
  M[Application master admin] --> API[Plateora HTTPS API on AWS]
  W[Web browser] --> API
  A[Android app] --> API
  I[iOS app] --> API
  D[Windows app online] --> API
  API --> DB[Central account and restaurant database]
  API --> Files[Private uploads and backups]
  API --> Events[Tenant-scoped committed-change stream]
  Events --> W
  Events --> A
  Events --> I
  Events --> D
  D <--> L[Local offline database and pending commands]
  L --> R[Reconnect: upload commands and receive cloud changes]
  R --> API
```

**Central authority:** users, usernames/password hashes, role and outlet assignments, licences, device status, accepted operational records and audit history. A local database is an offline replica, not an independent restaurant account registry.

**Tenant isolation:** the server derives restaurant scope from the authenticated account/device. Every record access and event subscription enforces business/outlet permissions. Knowing another restaurant ID or changing a dropdown never grants access. Master support access remains privileged and audited.

**One configured service origin:** the web URL, desktop central connection and mobile build configuration point to the same AWS deployment. Remote users do not enter a developer computer's `127.0.0.1`. Development/demo profiles are clearly separated from production.

## Account and licence flow

1. The application master creates the restaurant, owner username, optional contact email and initial password in the AWS master console.
2. The master records the software purchase and activates the restaurant's plan/validity centrally.
3. The owner installs or opens any client and signs in against that central identity. The central first-password-change flag applies once per account, not once per installation.
4. The owner creates individual employee accounts with their own usernames, roles and outlet assignments. Employee/attendance links keep stable IDs.
5. Further online sign-ins use that same account. A mobile/browser login must not register itself as a replacement primary desktop or revoke another working device.
6. Password resets, role changes, account suspension and licence changes are centrally versioned. Online sessions are invalidated/refreshed appropriately. Offline revocation cannot be instantaneous; its limits follow a clearly displayed, owner-approved offline policy.

Initial enrolment/new-device restore requires connectivity. Existing cached offline sign-in and licence behaviour must be specified separately from online access. This design does not silently change the existing offline lease duration.

## Exact online clock-in example

1. Prasanth signs into Android using his centrally created username.
2. His clock-in sends an authenticated command with a unique command ID. The server derives his restaurant and employee link from his account.
3. In one transaction, the server validates the action, saves attendance and records a committed change. Only then does it acknowledge success.
4. A tenant-scoped event tells subscribed clients that attendance changed. Those clients fetch the permitted updated record.
5. A connected Windows app updates its local replica and emits its normal UI refresh event. Prasanth is already clocked in when he opens the desktop. Retrying the same command does not produce another attendance row.

Client subscriptions must catch up after reconnect, sleep or a closed app. Sending a live notification alone is insufficient: the client also needs a durable change cursor to retrieve missed records.

## Offline operation and conflict handling

Use an operation outbox and an ordered cloud change log. Each write carries a stable command ID, device identity, authenticated actor, entity ID and expected revision where applicable. Apply the operation and its change-log entry atomically. Retain local work until the server acknowledges its command ID; store the cursor only after incoming updates are committed locally.

| Data | Reconciliation rule |
|---|---|
| Attendance | One valid open attendance state per employee. Duplicate/repeated actions return the accepted state; contradictory offline actions are flagged for review. Never erase working hours silently. |
| Orders/tables/kitchen | Use entity revisions and valid state transitions. Append new items as new operations. Review stale edits rather than replacing a complete order snapshot. |
| Paid bills/GST | Preserve issued amounts, tax configuration and actor history. Use controlled corrections/voids/credits. Reserve an invoice-number strategy for offline devices/outlets. |
| Payments | Exactly-once recording. Gateway payments require verified provider evidence; a displayed QR alone is not payment confirmation. |
| Stock/purchases/expenses | Append uniquely identified ledger movements and receipts once. Prevent a retried bill import from receiving stock twice. |
| Menu/prices/roles/settings | Version centrally; validate conflicting edits. Preserve the configuration snapshot used by an already issued bill. |
| Images/documents | Upload private objects and synchronize their metadata without placing oversized images inside every change batch. |

Offline devices cannot know immediately about a mobile clock-in or account revocation accepted elsewhere. Show **Offline**, **Pending changes**, **Last synchronized** and a clear conflict/error state. Do not label unacknowledged records as cloud-backed-up. New-device recovery can restore only records successfully received by the server; unsynchronized records on a failed computer are not magically recoverable.

For an outlet without internet, staff can continue through a designated local hub while on its Wi-Fi. Prevent competing offline invoice number allocation across independent devices. Keep this LAN mode distinct from the online AWS path and test convergence before enabling both for a tenant.

## Current code gaps — required before claiming the complete flow

- `server/cloud-sync.mjs` currently rejects ordinary cloud writes for a restaurant with an active primary desktop hub. That blocks the general mobile-to-cloud clock-in scenario.
- `server/hub-replica.mjs` currently uploads tenant deltas and receives licence/account-authority updates. It does not consume a general durable feed of cloud-originated attendance/orders/menu changes.
- Existing device snapshots, primary-writer protection and immutable-history guards cannot simply be removed. Doing so would allow old desktop state to overwrite or conflict with mobile data.
- The default desktop UI still uses a local backend. Its online writes/reads need the shared cloud protocol and a reliable inbound update path, while retaining a tested offline fallback.
- The Android APK is a connected companion. Independent disconnected phone billing is not implemented. The iOS project has not had its first Xcode/device build.
- AWS has not been deployed/configured by this work. The existing temporary activation tunnel is restricted to activation/sync APIs and cannot serve the complete web workspace.

Introduce a versioned shared-command protocol behind a tenant migration gate. Preserve the existing primary-hub protocol for tenants not yet upgraded. Older clients must not be allowed to upload an outdated full snapshot over records belonging to the new multi-device protocol.

## AWS recommendation and deployment order

**Controlled pilot with current storage:** one EC2 application instance, HTTPS reverse proxy, and the existing SQLite database on a persistent EBS-backed Docker volume. All online clients use that one application service. Do not place a live SQLite file on S3/EFS, share it directly with devices, or start several independent writable app instances over it. Maintain encrypted off-instance backups and prove restoration.

**Production growth target:** migrate the storage layer to Amazon RDS PostgreSQL before horizontal application scaling. RDS is not a configuration switch for the current synchronous SQLite/PRAGMA-based backend; queries, transactions, migrations and isolation tests need adaptation. Store private uploads/backups separately with appropriate access controls and retention. RDS provides managed backup facilities, but restoration must still be tested.

1. Back up both current master profiles consistently, including their WAL state via SQLite's backup mechanism. Audit restaurant IDs, usernames, outlet codes, licences and financial history before consolidation. Preserve the active licence authority/signing keys so existing clients are not invalidated.
2. Select the AWS deployment, persistent storage, HTTPS hostname and backup storage. Deploy the server application and built web assets, not the Windows EXE. Do not expose the database directly to clients.
3. Restore the consolidated central data, verify all restaurant/employee logins and configure `MALAR_PUBLIC_ORIGIN`. Reconfigure/rebuild desktop and mobile clients against that same service origin.
4. Implement and test shared-command upload, idempotency, inbound cloud updates, per-tenant cursors, session invalidation and conflict handling. Do not merely disable the old primary-writer guard.
5. Validate the following matrix before switching real restaurants. Then enable the new protocol for a controlled pilot and observe reconciliation/backup health.
6. Migrate to RDS and scale the service only after the storage adapter and concurrency tests are ready. Complete real Android/iPhone hardware tests and release signing separately.

| Acceptance test | Required outcome |
|---|---|
| Master creates restaurant in web | Its owner can sign into Windows, Android and the iOS build with the same credentials. |
| Owner creates employee on desktop | The employee can sign in on mobile with the same role and attendance link. |
| Mobile clock-in, desktop open | Desktop shows the accepted attendance without another clock-in. |
| Desktop order, kitchen on another device | The correct ticket/table/group appears and ready/served changes propagate back. |
| Mobile edit while desktop offline | Desktop receives it after reconnect without losing its queued orders. |
| Duplicate request or dropped response | One business operation is applied; retries recover its accepted result. |
| Password/role/licence changed | Online access updates across clients; offline restrictions follow the stated policy. |
| System replaced | Accepted cloud records restore to the replacement device; unsynced old records remain identifiable. |
| Restaurant A attacks B's identifiers/feed | No cross-restaurant access or event disclosure. |
| Backup restored in clean environment | Accounts, licences, bills, attendance and their timelines reconcile correctly. |

References: [SQLite WAL limitations](https://www.sqlite.org/wal.html), [Amazon RDS backups](https://docs.aws.amazon.com/us_en/AmazonRDS/latest/UserGuide/USER_WorkingWithAutomatedBackups.html), [AWS EC2 backup restoration](https://docs.aws.amazon.com/aws-backup/latest/devguide/restoring-ec2.html).
