# Username accounts — Plateora 0.4.0

Sign in using **Username** and **Password**. Contact email is stored separately and is optional. Changing contact email does not change the login name.

## Creating accounts

1. The application master administrator creates the restaurant from **Create restaurant account**, entering its owner username, initial password and optional contact email.
2. The owner signs in using that username and password. The first-login password change and licence checks still apply.
3. The owner, or an authorized manager, creates individual employee logins in **User rights**, selecting their role, outlet assignments and attendance profile. Managers retain their existing restrictions.
4. Staff use their own username and password. Existing role permissions, employee links, attendance and order attribution remain attached to the same user ID.

Usernames are unique across Plateora because sign-in has no restaurant selector. Use a restaurant prefix for staff, for example `star.prasanth` or `billal.cashier1`. Names are case insensitive, stored lowercase, and contain 3–64 letters, numbers, dots, underscores or hyphens, starting with a letter or number. Separate accounts may share one contact email.

## Existing accounts and upgrades

Upgrade the **central/master server first**, then customer desktops. Both should use 0.4.0 for username sign-in. The installer does not update a separately running server automatically.

On first database upgrade, Plateora creates a SQLite backup under the database's `backups` folder (`u25-*.sqlite`) before migrating usernames. Existing users keep their IDs, password hashes, contacts, roles and employee links. Usernames are derived from the part of their former email before `@`; duplicates receive an ID suffix. The master account `plateora779@gmail.com` normally becomes `plateora779`. Check the actual name in the master owner-account console or User rights rather than guessing a suffixed name.

The normal interface accepts usernames, not email addresses, as the login identifier. The API temporarily retains unambiguous legacy email sign-in for older clients during a central-first rollout. A shared contact email never chooses a restaurant implicitly.

## Desktop, offline use and restore

New/replacement computers use the owner's username and password to find their restaurant and validate its licence. First activation and restoring synced data require internet. Existing configured computers continue to use their local user accounts offline under the existing licence policy. This release does not alter that policy.

Creating a new staff username or renaming one on a desktop requires a connection to the central server to reserve it globally. Losing the connection does not create a partial local account; an actionable message asks the owner to reconnect. Existing staff can still sign in and bill offline. Account changes and business data synchronize using the existing signed device connection; replacing a primary computer retains the existing explicit confirmation step.

Restores include data successfully synchronized before the old computer became unavailable. Unsynchronized changes cannot be recovered from the central backup.
