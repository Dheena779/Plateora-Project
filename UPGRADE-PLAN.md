# Plateora v0.2 implementation

The 13 user screenshots are functional references, not production data or instructions. Preserve Plateora branding. Build real persisted flows for their visible modules and preserve the working POS/history.

## Parallel ownership
- Backend: server/ plus new domain tests; schema migration, authorization, stock, finance, reports, people/tasks, floor and delivery inbox.
- Operational frontend: staff permissions, stock/recipes/purchasing, attendance, tasks, floor, enhanced POS/kitchen and navigation.
- Financial frontend/root: analytics, tax summaries, expenses/invoices, head-office publishing and delivery inbox.
- Desktop packaging: electron/, desktop scripts and build configuration; bundle a Node runtime with SQLite and preserve data outside program files.

## Required safeguards
Back up the current SQLite database before migration. Use scoped authorization, parameterized SQL, idempotent business writes, fixed money units, stock movement history and immutable issued bill snapshots. Owner corrections must preserve an audit trail. Every chart uses saved data and handles empty history. External delivery modes and tax working summaries must be accurately labelled.

## Acceptance
Legacy API tests continue to pass, meaningful new domain tests pass, frontend build passes, browser workflows cover each new module, Windows installer builds and the packaged app launches without an external Node install or manual terminal. Preserve original data and report external prerequisites honestly. A local installer does not establish hosted SaaS/cloud synchronization or live provider access.
