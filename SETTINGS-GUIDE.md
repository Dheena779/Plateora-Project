# Screen layout and Settings — Plateora 0.3.2

Version 0.3.3 moves the three-line toggle into the sidebar header, replacing the X. The compact rail retains both the logo and toggle. A phone workspace launcher remains available while the drawer is closed. Installer: `release/PLATEORA-Setup-0.3.3-x64.exe`.

Use the three-line menu button at the top left to switch between the expanded sidebar and a slim fixed rail showing the logo and navigation icons. The icons remain clickable and show their page names on hover. Desktop remembers the collapsed preference. On tablets the expanded menu overlays the icon rail; on phones the menu uses a drawer to preserve space. Choosing a page, clicking outside the drawer or pressing Escape closes the expanded drawer. Both the restaurant workspace and master console support this behaviour.

The application stays within the window. Restaurant header/footer controls remain visible, the master header stays pinned, long pages scroll inside the content area, and the POS cart keeps its own scrolling and checkout controls. Wide record tables use their own scroll area instead of widening the application.

Settings displays one category at a time. Desktop uses a category list, while narrower screens use a Settings section dropdown. Categories depend on your role and licence:

| Category | What it contains |
| --- | --- |
| Restaurant | Business name, receipt outlet name, contact details and address |
| Service & GST | Kitchen/counter routing and tax configuration |
| Payments | UPI ID, uploaded QR and configured payment preferences |
| Bill controls | Invoice edit, cancellation, correction and void permissions |
| Licence & outlets | Plan, expiry, included features and Scale outlet creation |
| Backups & data | Desktop cloud sync status, sync action and owner data downloads |
| Account & security | Signed-in account details and Change password |
| Delivery tools | Existing connection/test tools when included in the plan |

Switching Settings categories keeps unsaved form values during that Settings visit. Changing outlet or leaving the Settings workspace opens a fresh form context. Saved data, account permissions, licence rules and the existing offline/sync policy are preserved.

The local source code is in `E:\Plateora`. The Windows installer is `release/PLATEORA-Setup-0.3.2-x64.exe`. Existing desktop installations need this version to receive the layout changes.

## Uploaded restaurant QR

Open Settings → Payments → Choose QR image, select a PNG/JPG/WebP image, then Save payment settings. Selecting an image enables manual UPI; the owner can explicitly disable it again. At bill settlement choose UPI: the saved restaurant image is selected first. If a UPI ID is also configured, the Bill-specific QR button remains available. An uploaded QR can also be used without entering a UPI ID.

The application loads saved QR images using authenticated requests, including scoped master support access. Image replacements are refreshed, loading failures have a retry action, and a disabled saved QR is identified clearly. Customers must enter the displayed bill amount when a static QR does not contain it. Cashiers still confirm that funds were received; showing or scanning an image does not confirm a payment.
