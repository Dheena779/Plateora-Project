# Plateora mobile pilot — Android and iOS

The mobile project is in `mobile/`. It reuses the existing restaurant workspace through a native Android WebView or iOS WKWebView. It keeps username/password authentication, licence checks, role permissions, tenant isolation and live restaurant updates on the server.

## What this build does

- Bundled Plateora connection screen, saved workspace address, native back/refresh controls and reconnect screen.
- Existing restaurant screens, ordering, kitchen, staff attendance and management according to the signed-in account's permissions.
- Image/file selection for purchase bill uploads, native printing and sharing of supported JSON/CSV/PDF exports up to 12 MB. These native actions still need testing on real phones.
- Existing HttpOnly website sessions remain in the platform's WebView cookie store. The mobile preferences store the workspace address only; no usernames, passwords, licence authority keys, database or customer records are bundled.
- Android supports API 24+ (Android 7+) with an up-to-date Android System WebView. iOS project deployment target is iOS 15+. Android test APK uses a debug certificate and is for pilot testing, not Play Store distribution.

## Pilot verification limits

The Android APK has been compiled and its v2 signature verified. Native origin-policy tests and mobile browser journeys pass. The emulator cannot run on this host because hardware acceleration is unavailable, so a real Android device test is still required. Android lint analysis completed with zero definite errors. Final Android lint report generation is blocked by the managed host's filesystem write-permission probe; lint is not marked as passed. Retain these limits when sharing this pilot with testers. The source build command keeps lint enabled for a normal developer machine.

## Connection and offline behaviour

Open the APK, enter your Plateora **workspace address**, and then sign in with your own **username and password**. After a production address is configured at build time, the address is fixed and users only open the workspace and sign in.

Use a reachable HTTPS workspace, or a private IPv4 HTTP hub address on the same Wi-Fi in this pilot. `127.0.0.1` on a phone means that phone, not the restaurant computer. The old restricted desktop activation tunnel exposes activation/sync APIs only and cannot serve this mobile workspace.

This is a **connected companion**, not an independent offline billing terminal. It requires the hosted workspace or restaurant hub to be reachable. It does not queue disconnected phone bills or replay writes automatically. If a connection fails while saving, reconnect and inspect Orders before repeating the action. When the phone can still reach the restaurant's local hub over Wi-Fi, the hub's existing offline operation/cloud sync can continue even without internet.

If the restaurant already has a registered primary desktop hub, make orders through that hub's workspace. The central cloud console retains its existing restriction against a second business writer. This release does not bypass device, licence or primary-hub rules.

## Testing a local hub

The server continues to accept loopback only by default. A private-network address must be explicitly configured:

```powershell
# Close the existing service for this profile first. Use the correct profile DB.
$env:HOST='0.0.0.0'
$env:PORT='4173'
$env:MALAR_LAN_ORIGIN='http://192.168.1.20:4173'
$env:DB_PATH='data/plateora.sqlite'
node server/index.mjs
```

Replace the IP with the restaurant computer's current private IPv4 address. Connect the phone to the same network and enter that origin in the pilot app. The Windows private-network firewall must permit this port. This is an explicit testing configuration, not an automatic change to the installed Windows application's loopback-only service. Use HTTPS for production. The source profile at `data` is separate from the installed desktop's AppData profile; point the service at the intended restaurant hub's database and signing configuration rather than creating another copy of its data. Never run two primary services against one profile simultaneously.

Only the exact configured LAN host/origin is accepted; other LAN hosts and cross-site mutation origins are rejected. `MALAR_LAN_ORIGIN` cannot be an internet domain, public IP, wildcard or URL with a path or credentials. Removing the variable disables LAN access.

## Build Android

Requirements: Node 24+, JDK 21, Android SDK platform/build tools 36, and the checked-in Gradle wrapper. Dependencies are pinned to Capacitor 8.6.3. Use an existing SDK or install the official tools.

```powershell
npm ci --prefix mobile
$env:JAVA_HOME='C:\path\to\jdk-21'
$env:ANDROID_HOME='C:\path\to\Android\Sdk'
npm run android:build --prefix mobile
```

Output: `mobile/build/PLATEORA-Android-0.4.0-pilot.apk`. The build runs native username-origin policy unit tests, lint and APK compilation. Install it on an Android test phone and complete real device QA before client deployment. The pilot accepts explicit private-network HTTP; production must use HTTPS.

To pin a production workspace, set `MALAR_MOBILE_CHANNEL=production` and `MALAR_MOBILE_SERVER_URL=https://your-workspace.example` before building. The production web build fails without that address. Release APK/AAB signing requires a separately protected Android upload key; the pilot debug certificate is not the release key. Preserve the release key for future application updates.

## iOS project and IPA

The project at `mobile/ios/App/App.xcodeproj` contains the native workspace controller, session handling, connection policy, document actions, privacy manifest and Plateora branding. It has **not been compiled or tested with Xcode on this Windows machine**. No installable IPA is claimed or generated here.

A real iOS build requires macOS/Xcode (a physical Mac or Mac build service), an Apple Developer signing team, appropriate provisioning and an iPhone test. An iPhone alone cannot compile/sign this project. No paid cloud build service or developer account is created by this task.

On the Mac:

```bash
npm ci --prefix mobile
cd mobile
export APPLE_TEAM_ID=YOUR_TEAM_ID
export MALAR_MOBILE_CHANNEL=production
export MALAR_MOBILE_SERVER_URL=https://your-workspace.example
# Configure automatic signing for your team in Xcode before exporting.
bash scripts/build-ios.sh
```

The script refuses to run on Windows. It archives with Xcode and exports a genuinely signed IPA to `mobile/build/ios/ipa/`. The default export method is `debugging`, which requires an appropriate registered-device profile. Set `MALAR_IOS_EXPORT_METHOD=app-store-connect` for the App Store/TestFlight route after configuring the Apple account. Final privacy disclosures, signing, native device testing and store submission remain outstanding.

Official references: [Capacitor environment requirements](https://capacitorjs.com/docs/v8/getting-started/environment-setup), [Android WebView](https://developer.android.com/develop/ui/views/layout/webapps/webview), [Apple device distribution](https://developer.apple.com/documentation/xcode/distributing-apps-to-your-development-devices).
