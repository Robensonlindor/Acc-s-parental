# Production Deployment Checklist — Parental Control System

This guide covers all external console steps required to take **Parental Control System** live on Firebase, Google Cloud Run, and Google Play Android builds.

## 1. Firebase Console Configuration (`adept-volt-b01dl`)

1. **Authentication Providers**:
   - Open Firebase Console -> Project `adept-volt-b01dl` -> **Authentication -> Sign-in method**.
   - Ensure **Google** is enabled and authorized domains include your production domain / Cloud Run hostname.
   - If you want native Firebase **Email/Password** accounts (in addition to the built-in Express/SQLite email auth), enable **Email/Password**.
2. **Firebase App Check**:
   - Open **App Check -> Apps**.
   - Register the web app with **reCAPTCHA Enterprise** (or v3) and set `VITE_FIREBASE_RECAPTCHA_SITE_KEY` in `.env` (or `recaptchaSiteKey` in `firebase-applet-config.json`).
   - Register the Android app (`com.parentalcontrol`) with **Play Integrity**.
3. **Firebase Cloud Messaging (FCM)**:
   - Open **Project Settings -> Cloud Messaging -> Web configuration**.
   - Generate a Web Push certificate key pair and set `VITE_FIREBASE_VAPID_KEY` in `.env`.
   - For server-initiated FCM HTTP v1 pushes outside Cloud Functions, configure a Firebase Service Account JSON (`FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`) in runtime secrets (never commit secrets to git).
4. **Deploy Security Rules, Storage Rules & Cloud Functions**:
   ```bash
   firebase deploy --only firestore:rules,storage
   cd functions && npm install && npm run build && cd ..
   firebase deploy --only functions
   ```
   - Ensure `firebase.json` targets the named Firestore database `ai-studio-parentalcontrols-091faf8b-bc65-467f-95cc-e4aea5387cd9`.

## 2. Environment Variables (`.env` / Cloud Run Secrets)

Never place private credentials in `.env.example` or `VITE_*` variables. Set these in your deployment environment:

- `APP_URL`: Public HTTPS origin of the deployed console (used to generate pairing URLs).
- `PORT`: `3000` (or injected Cloud Run `PORT`).
- `VITE_FIREBASE_VAPID_KEY`: Public Web Push VAPID key.
- `VITE_FIREBASE_RECAPTCHA_SITE_KEY`: Public App Check reCAPTCHA site key.
- `VITE_FIREBASE_APPCHECK_PROVIDER`: `enterprise` (default) or `v3`.
- Optional Supabase PostgreSQL backend mode: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.

## 3. Cloud Run Quota Prerequisites

If deploying the Express + Vite production container to Cloud Run under project `adept-volt-b01dl`, ensure your billing/region quota is healthy:
- Verify `run.googleapis.com/max_regions` (`MaxRegionsPerProject`) is not exhausted in IAM & Admin -> Quotas. Remove unused regional services or request a quota increase before deploying.
- Production startup command:
  ```bash
  npm run build
  NODE_ENV=production npm start
  ```

## 4. Android Native & Google Play Build (`com.parentalcontrol`)

1. Download `google-services.json` from Firebase Console and place it in `mobile/android/app/google-services.json`.
2. Link the `android-native` Gradle module in `mobile/android/settings.gradle` and register `ParentalControlPackage()` in `MainApplication.kt`.
3. Generate an upload keystore and configure release signing in `mobile/android/app/build.gradle`.
4. Build the signed Android App Bundle in Android Studio or CLI:
   ```bash
   cd mobile/android && ./gradlew bundleRelease
   ```
5. **Runtime Android OS Permissions** (granted explicitly by guardian/child on the Android device):
   - **Usage Access** (`PACKAGE_USAGE_STATS`): *Settings -> Apps -> Special app access -> Usage access*.
   - **Notifications** (`POST_NOTIFICATIONS` on Android 13+): Prompted at runtime.
   - **MediaProjection Screen Capture**: Prompted visibly by Android OS on every screen-share request, displaying a persistent foreground notification (`MediaProjectionService`).
   - **Device Admin / Managed Device Owner**: Standard Device Admin allows `lockNow()`. App suspension (`setPackagesSuspended`) requires Device Owner / Profile Owner provisioning.
