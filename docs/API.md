# Parental Control System — API & WebSocket Documentation

All authenticated parent endpoints require `Authorization: Bearer <session_token>`.
Child device endpoints require `Authorization: Bearer <device_token>`.

## 1. Authentication & Security

- `POST /api/auth/register` — Register a new `parent_admin` account (`email`, `password`, `fullName`, `familyName`, `seedSampleFamily`).
- `POST /api/auth/login` — Authenticate parent credentials. Returns `{ token, requires2fa, user }`. If `requires2fa: true`, `token` is scoped exclusively to `POST /api/auth/verify-2fa`.
- `POST /api/auth/verify-2fa` — Complete RFC 6238 6-digit TOTP challenge (`{ code }`).
- `POST /api/auth/forgot-password` — Issue a 15-minute password reset token.
- `POST /api/auth/reset-password` — Complete password reset and revoke all existing sessions.
- `POST /api/auth/logout` — Revoke current Bearer session.
- `GET /api/auth/me` — Retrieve authenticated guardian profile.

### Two-Factor Auth, Sessions & Audit Logs

- `POST /api/security/2fa/setup` — Generate TOTP secret & QR data URL.
- `POST /api/security/2fa/enable` — Verify 6-digit TOTP code and activate 2FA.
- `POST /api/security/2fa/disable` — Verify password and disable 2FA.
- `GET /api/security/sessions` — List active & revoked admin/device sessions.
- `DELETE /api/security/sessions/:id` — Revoke a specific session token.
- `GET /api/security/audit-logs` — Retrieve security audit log entries.

## 2. Secure Device Pairing

- `POST /api/pairing/requests` — Generate a 10-minute expiring pairing URL, QR code, and 6-digit one-time code.
- `GET /api/pairing/requests` — List pairing requests for the authenticated parent.
- `GET /api/pairing/public/:token` — Publicly inspect whether a pairing link is valid/expired (returns zero permanent credentials).
- `POST /api/pairing/claim` — Child device opens URL or enters 6-digit code to register a `pending_authorization` attempt and alert the parent dashboard.
- `POST /api/pairing/requests/:id/authorize` — Parent approves (`approve`) or rejects (`reject`) pairing. Approval creates the `child_devices` record and dispatches the one-time `deviceToken` over WebSocket.

## 3. Devices, Telemetry & Rules

- `GET /api/devices` — List connected child devices and active screen-time rules.
- `GET /api/devices/:id` — Detailed hardware/OS/storage/battery telemetry, app usage, weekly history, and restrictions.
- `PATCH /api/devices/:id` — Update device name, child name, or `ageRatingLimit`.
- `DELETE /api/devices/:id` — Unpair and remove a child device.
- `POST /api/device-agent/sync` *(Device Auth)* — Sync battery, network, available storage, daily screen time, and `UsageStatsManager` app durations.
- `PUT /api/devices/:id/screen-time` — Update daily limits, bedtime schedule, school-time schedule, break reminders, and remote device lock.
- `PUT /api/devices/:id/restrictions` — Set `allowed`, `limited`, or `blocked` policy for an Android package.

## 4. Notifications & WebRTC Live Screen

- `GET /api/notifications` — List notifications.
- `PATCH /api/notifications/:id/read` — Mark notification as read.
- `POST /api/notifications/read-all` — Mark all notifications as read.
- `POST /api/screen-share/request` — Request visible screen sharing (`deviceId`, `qualityPreset`).
- `POST /api/screen-share/:id/respond` *(Device Auth)* — Child accepts or rejects MediaProjection dialog (`{ accepted: boolean }`).
- `POST /api/screen-share/:id/stop` — Terminate active screen-sharing session.

## 5. WebSocket Signaling (`/ws`)

Connect via `wss://<host>/ws?token=<parentToken>` or `wss://<host>/ws?deviceToken=<deviceToken>`.

Server-emitted events:
- `notification:new`, `pairing:claimed`, `pairing:decided`, `device:paired`, `device:status`, `device:telemetry`
- `screen_share:requested`, `screen_share:responded`, `screen_share:stopped`, `screen_share:stats`
- `webrtc:signal` (forwards SDP offers, SDP answers, and ICE candidates strictly between the authorized parent and target child device).
