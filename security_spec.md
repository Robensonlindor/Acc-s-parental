# Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. Every document across `authorized_guardians`, `child_devices`, `device_pairing_requests`, `device_sessions`, `device_activity`, `app_usage`, `screen_time_rules`, `application_restrictions`, `notifications`, `screen_sharing_sessions`, `security_logs`, and `email_delivery_logs` MUST contain an immutable `parentId` equal to the authenticated, email-verified user's `request.auth.uid`.
2. Users cannot assign themselves elevated roles in `users/{userId}` on create or update (`role` must remain `'parent_admin'` without unauthorized admin elevation, and `uid` is immutable). User-owned preference fields (`themePreference`, `languagePreference`, `soundEnabled`, `autoSyncEnabled`, `syncIntervalSeconds`, `pushNotificationsEnabled`, `privacyRetentionDays`, `locationCheckInEnabled`, `fcmToken`) are allowlisted and type/range checked.
3. `email_settings/{settingId}` is strictly owner-isolated (`settingId == request.auth.uid` and `parentId == request.auth.uid`), and never stores OAuth tokens, refresh tokens, or passwords.
4. Relational children (`device_activity`, `app_usage`, `screen_time_rules`, `application_restrictions`, `screen_sharing_sessions`) must reference an existing `child_devices/{deviceId}` whose `parentId == request.auth.uid`.
5. All `createdAt` and `updatedAt` timestamps must equal `request.time` (server timestamp) and `createdAt` is immutable on update.
6. Terminal state locking: once `device_pairing_requests.status` is `'approved'`, `'rejected'`, or `'expired'`, or `screen_sharing_sessions.status` is `'rejected'` or `'ended'`, no further updates are permitted.
7. `security_logs` are strictly append-only (`allow update, delete: if false`), while owner-scoped operational collections permit owner `delete` for account cleanup.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. Unauthenticated read/write to `/child_devices/{id}` or `/authorized_guardians/{id}` (`request.auth == null`).
2. Unverified email write (`request.auth.token.email_verified == false`) to `/child_devices/{id}` or `/email_settings/{id}`.
3. Cross-tenant identity spoofing: User B creates `/child_devices/dev1` or `/authorized_guardians/g1` with `parentId: "userA"`.
4. Cross-tenant read/list: User B queries `/child_devices`, `/authorized_guardians`, or `/email_delivery_logs` without `where('parentId', '==', uid)` or attempts `get` on User A's document.
5. Shadow field injection on create: `/users/{uid}` containing `isSuperAdmin: true` or `/email_settings/{uid}` containing `gmailAccessToken`.
6. Role escalation on update: User updates `/users/{uid}` changing `role` or `uid`.
7. PII leak: User B reads `/users/{userA}`, `/parent_accounts/{userA}`, or `/email_settings/{userA}`.
8. Resource poisoning: Document ID longer than 128 chars or containing invalid characters (`../bad`).
9. Value poisoning: `/child_devices/{id}` update setting `batteryLevel: 9999`, `deviceName` > 80 chars, or `/users/{uid}` `syncIntervalSeconds: 1`.
10. Timestamp forgery: Create payload supplying client-forged `createdAt` instead of `request.time`.
11. Terminal state bypass: Updating a `device_pairing_requests` doc from `'approved'` back to `'awaiting_scan'`.
12. Audit log tampering: Updating or deleting an existing document in `/security_logs/{logId}`.
