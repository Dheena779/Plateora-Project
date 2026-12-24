# Plateora workspace upgrade

The dashboard answers how the restaurant is performing. Operations opens the work that needs attention. Tasks records who must do it, what completion requires, and who verified it. All visible copy and branding belong to Plateora.

## Design contract

- Hierarchy: compact title and date/outlet controls, six primary totals, sales and payment panels, then channels, costs, items and outlet detail. No decorative invented transactions, targets or connections.
- The default white theme uses restrained blue accents, clear typography and semantic surfaces. Current, Blue & White and Dark use the same components and theme tokens. Charts always have labels and a data alternative.
- At narrow widths cards stack, controls wrap, dialogs fit the viewport, and wide tables scroll inside their own container. The document must not scroll sideways. Keyboard focus, loading, retry, empty and permission states are explicit.
- Plateora Assist is a local business question engine. It requires no external AI account, sends no restaurant data to an AI provider and accepts only supported reporting intents. Unsupported questions return guidance. It cannot change records.
- Tasks: supervisors create projects/templates/tasks and verify/reopen work. Linked employees see and update their own assignments, checklist, comments and photo proof. Required steps and proof must be satisfied before completion. Comments and proof retain attribution.
- Operations shortcuts must open real pages. Cash sessions use recorded cash receipts and explicit top-ups/withdrawals; they do not pretend that every expense was paid from the drawer.

## Metric contract

Money is integer paise, displayed in INR. Business days use Asia/Kolkata. Paid closed POS orders are dated by payment time. Local credits reduce billed revenue and recorded tax on their issue date, without implying a bank refund or stock reversal. Demo orders, where included by existing analytics, remain identified by the reporting scope.

Net sales exclude recorded sales tax. Recorded operating result = net sales minus recorded recipe cost minus recorded expenses plus net round-off. It is an estimate when historical ingredient costs are incomplete, and excludes unrecorded costs. Purchases are inventory investment, not automatically food cost. Customer names are not stable identities; retention and unique customer counts are unavailable until a reliable customer identifier exists.

Acceptance includes deterministic query periods, tenant and role isolation, licence gates, financial arithmetic and credit handling, task completion requirements, idempotent writes, responsive layouts and all four themes. This upgrade does not claim AWS deployment or general multi-device offline conflict resolution.
