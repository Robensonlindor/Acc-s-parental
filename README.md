<p align="center">
  <img src="assets/branding/parental-access-logo.png" alt="PARENTAL ACCESS (PA) Official Logo" width="128" />
</p>

<h1 align="center">DOWNLOAD PARENTAL ACCESS</h1>

<p align="center">
  <strong>PARENTAL ACCESS (<code>PA</code>)</strong> — Real-time Android parental control &amp; family safety platform featuring remote screen-time limits, app restrictions, secure QR device pairing, consented WebRTC live screen viewing, and instant alerts.
</p>

<!-- RELEASE_DOWNLOAD_START -->
<div align="center">

### COMING SOON – THE FIRST OFFICIAL APK RELEASE IS BEING PREPARED.

No official Android APK release has been published yet. Once the signed release build passes CI verification and is published on GitHub Releases, the direct **DOWNLOAD PARENTAL ACCESS APK** link will appear here automatically.

| Detail | Current Value |
| :--- | :--- |
| **Application Name** | **PARENTAL ACCESS** (`PA`) |
| **Target Version** | `v1.0.0` (Build `1`) |
| **APK File Size** | Pending first official release |
| **Release Date** | Pending first official release |
| **Release Status** | Preparing First Release |
| **Android Compatibility** | Android 8.0 Oreo (API 26) – Android 15 (API 35) |
| **Android Package ID** | `com.parentalcontrol.app` |

[View All Releases](#automatic-version-management) • [Installation Guide](#android-installation-guide) • [Source Code](./android)

</div>
<!-- RELEASE_DOWNLOAD_END -->

---

## Android Installation Guide

Follow these steps directly on your Android phone to install **PARENTAL ACCESS**:

1. **Open the official GitHub Release** using the release link above (or from **View All Releases**).
2. **Download the PARENTAL ACCESS APK** (`.apk` file) attached to the **Assets** section of that release.
3. **Wait for the download to finish** completely in your browser download bar.
4. **Open the downloaded APK** from your browser notification or your Android **Files** app (`Downloads` folder).
5. **Follow Android installation instructions**:
   > **Android Security Prompt:** If you are installing outside Google Play for the first time, Android will prompt you to allow **"Install unknown apps"** for your browser (e.g., Chrome) or file manager. Tap **Settings**, enable **Allow from this source**, navigate back, and tap **Install**.
6. **Review and grant only the required application permissions** when prompted inside **PARENTAL ACCESS** (`Notifications`, `Usage Access` for screen-time analytics, and optional `Device Admin` / explicitly consented `MediaProjection` for screen sharing).
7. **Open PARENTAL ACCESS and sign in** with your parent account, or pair a child device using your one-time 6-digit pairing link or QR code.

---

## Automatic Version Management

This repository tracks version numbers, build timestamps, release status, APK file sizes, SHA-256 checksums, and release history automatically via [`version.json`](./version.json), [`CHANGELOG.md`](./CHANGELOG.md), [`scripts/update-release-metadata.mjs`](./scripts/update-release-metadata.mjs), and [`.github/workflows/android-release.yml`](./.github/workflows/android-release.yml).

<!-- VERSION_HISTORY_START -->
| Property | Status |
| :--- | :--- |
| **Current Application Version** | `v1.0.0` (Android `versionCode 1`) |
| **Release Status** | Preparing — COMING SOON – THE FIRST OFFICIAL APK RELEASE IS BEING PREPARED. |
| **Latest Build Date** | Pending first CI release build |
| **Latest Release Date** | Pending first official release |
| **APK Size** | Pending first official release |

### Release History

> **No official GitHub Releases published yet.** Run the **Android Signed Release APK & AAB** workflow or push a semantic version tag (`v1.0.0`, `v1.0.1`, `v1.1.0`) to publish the first verified APK.

### Version Changelog

#### Prepared for `v1.0.0`
- Official PARENTAL ACCESS (PA) brand identity (#F97316 orange, #111111 deep black, #FFFFFF white) with adaptive Android launcher icon and splash screen.
- Real-time Cloud Firestore device telemetry, battery/network monitoring, app usage stats, and instant parent dashboard synchronization.
- Secure one-time 6-digit pairing links and QR code enrollment with explicit guardian approval.
- Screen time daily limits, bedtime/school schedules, per-app restrictions, and DevicePolicyManager remote lock.
- Consented WebRTC live screen sharing with persistent Android foreground service notification (MediaProjectionService).
- Firebase Cloud Messaging push alerts and automated Gmail API HTML security/activity email notifications.
<!-- VERSION_HISTORY_END -->

> See the complete changelog in [`CHANGELOG.md`](./CHANGELOG.md).

### Publishing an Official Release (Semantic Versioning)

Official releases follow Semantic Versioning (`v1.0.0`, `v1.0.1`, `v1.1.0`):

- **Option A — Tag Push:**
  ```bash
  git tag -a v1.0.0 -m "PARENTAL ACCESS v1.0.0"
  git push origin v1.0.0
  ```
- **Option B — Manual Workflow Dispatch:**
  Open **Actions → Android Signed Release APK & AAB → Run workflow**, enter the semantic version (e.g., `1.0.0`), enable **Authorize publishing an official GitHub Release**, and run.

Configure these optional repository secrets in **Settings → Secrets and variables → Actions** for signed Google Play / production APK builds:
- `ANDROID_KEYSTORE_BASE64` — Base64-encoded `.jks` / `.keystore` signing file
- `ANDROID_KEYSTORE_PASSWORD` — Keystore password
- `ANDROID_KEY_ALIAS` — Signing key alias
- `ANDROID_KEY_PASSWORD` — Signing key password
- `GOOGLE_SERVICES_JSON_BASE64` — Base64-encoded `google-services.json` (Firebase project `adept-volt-b01dl`)

---

## Official Brand Identity

- **Official Name:** `PARENTAL ACCESS`
- **Logo Initials:** `PA` (`assets/branding/parental-access-logo.png`, `assets/branding/parental-access-logo.svg`, `assets/branding/parental-access-icon.png`)
- **Brand Palette:** Primary Orange `#F97316` • Deep Black `#111111` • Pure White `#FFFFFF`

---

## Key Features

1. **Real-Time Parent Admin Dashboard** — Live Android device status (online/offline, battery, network, storage, sync health), interactive weekly screen-time charts, and Cloud Firestore `onSnapshot` + authenticated WebSocket (`wss://`) sync.
2. **Secure Device Pairing** — Expiring 10-minute pairing URLs, 6-digit one-time codes, QR code enrollment, and explicit parent approval before telemetry begins.
3. **Screen Time & App Restrictions** — Daily limits, Bedtime/School schedules, break reminders, per-app Allow/Limit/Block policies (`UsageStatsManager`), and remote lock (`DevicePolicyManager`).
4. **Consented Live Screen Viewing (WebRTC)** — Encrypted DTLS-SRTP streaming initiated only after explicit child-device consent with a visible foreground notification (`MediaProjectionService`).
5. **Unified 6-Section Settings & Gmail Alerts** — Account & profile avatar upload, authorized co-parents (`authorized_guardians`), FCM Web Push + alert sounds, 2FA TOTP & App Check security logs, theme & multilingual UI (`English`, `Français`, `Kreyòl Ayisyen`), and Gmail OAuth 2.0 HTML email alerts with delivery logs & retry.

---

## Technical Architecture

- **Web Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4 (`src/`)
- **Backend & Real-Time Signaling:** Node.js, Express, `ws` (`server.ts`, `src/server/`)
- **Firebase Platform:** Auth, Cloud Firestore (`ai-studio-parentalcontrols-091faf8b-bc65-467f-95cc-e4aea5387cd9`), Storage, FCM, App Check, Cloud Functions (`functions/`)
- **React Native Mobile:** 4-tab navigation & mobile parent screens (`mobile/`)
- **Native Android (Kotlin / Gradle):** `com.parentalcontrol.app` (`android/`, `minSdk 26`, `targetSdk 35`)

---

## Quick Start (Web & Backend)

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and fill in your runtime secrets (`JWT_SECRET`, `GEMINI_API_KEY`, etc.).
3. Start the development server on port `3000`:
   ```bash
   npm run dev
   ```
4. Run tests, TypeScript checks, and production build:
   ```bash
   npm test
   npm run lint
   npm run build
   ```

---

## Building the Android APK Locally

Place your Firebase `google-services.json` in `android/app/` (never commit private Firebase JSON or `.keystore` files to Git), then run:

```bash
cd android
./gradlew testDebugUnitTest lintDebug assembleDebug
```

For a signed release APK/AAB locally, provide `KEYSTORE_FILE`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, and `KEY_PASSWORD` environment variables and run `./gradlew assembleRelease bundleRelease`.

---

## License & Support

- **License:** MIT (`LICENSE`)
- **Support Email:** `playup566@gmail.com`
