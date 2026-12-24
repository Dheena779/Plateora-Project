# Plateora POS first runnable milestone

The user confirmed `E:\Plateora` as the active project on 30 November 2026. The expanded desktop SaaS target and full operational requirements are recorded in `PRODUCT-SPEC.md`. The sections below document the completed v0.1 foundation; they are not the completion criteria for the expanded product.

Build a working local web application with an original warm, restrained restaurant POS interface. User guides functional requirements; AI implements. No public deployment is authorized or needed for this milestone.

## Scope

- React/Vite frontend; Node HTTP API and SQLite storage.
- Seeded owner and outlet-restricted cashier accounts, hashed passwords, server sessions, CSRF protection and outlet authorization.
- Two outlets, real persisted menus, tables, dine-in/takeaway orders, kitchen preparation statuses, manual payment recording and sales reporting.
- Owner menu management, manually managed subscription status and clearly labelled simulated delivery orders.
- Local browser drafts survive reload; no claim of cloud sync, live aggregator integration or bank payment processing.
- Test financial calculations, duplicate request handling, access boundaries and full order flow; inspect browser layout and interactions.

## Structure

- server/: schema, seeding, business rules, API and HTTP server.
- src/: React UI and styles.
- tests/: meaningful API/domain tests.
- data/: ignored local SQLite runtime data.
- README.md: launch instructions, credentials and limitations.

## Completion

Install locked dependencies, build successfully, pass meaningful tests, launch on loopback, verify login/order/KOT/payment/report flow and leave a runnable local preview. Document remaining production work honestly.
