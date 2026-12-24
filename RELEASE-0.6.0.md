# Plateora 0.6.0

Replaces the task workspace with clear instant tickets, automatic recurring routines and a shared calendar period picker. Adds acknowledgement, automatic or manager-reviewed closure, typed checklist answers, project ticket lists, ticket chat/proof/activity views, routine occurrence links and user/task/team progress.

The calendar is used on advanced dashboards, the Core dashboard, reports that share RangeControls and task filters. Core dashboard summaries now use the selected date range. Current open-order cards remain live snapshots.

Routines run every 30 seconds on the authoritative restaurant server and catch up on restart; duplicate occurrence identities, transactional writes, existing plan/role/tenant guards and sync publication are retained. Existing manual schedules are preserved and labelled. Server and hub must run compatible database schemas after this update.

Validation: 257 backend tests passed; the 12 affected ticket/workspace tests passed again after final scheduler guard changes. Browser verification passed 39 workspace checks and 29 ticket/calendar checks, covering employee-to-owner live updates and White, Current, Blue & White and Dark themes at 1440, 939 and 390 pixels. Existing Core/Growth/Scale browser checks also passed on rerun. Packaged resource, offline OCR, bundled backend and installer payload/hash checks passed. Installer verification did not install or change the live application. Interactive native installation, phone hardware and printers were not exercised.

See TICKETS-AND-STOCK-GUIDE.md for the user flow, operating limits and stock-tracking recommendation. Customer data and Core licence settings remain unchanged.
