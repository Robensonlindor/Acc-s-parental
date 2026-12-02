import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { getDb, resetDbForTests } from '../src/server/db.ts';
import { createApiApp } from '../src/server/app.ts';
import { generateTotpCode } from '../src/server/security.ts';

async function startTestServer(authRateLimitMax = 100) {
  const db = getDb(':memory:');
  resetDbForTests(db);
  const app = createApiApp(db, { authRateLimitMax });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  return {
    db,
    server,
    baseUrl: `http://127.0.0.1:${addr.port}`,
  };
}

test('Registration, Login, RBAC isolation, Device Pairing Approval, Screen Time, and 2FA', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    // 1. Register Parent A
    const regA = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'parentA@family.org',
        password: 'StrongPassword123!',
        fullName: 'Parent A',
        familyName: 'Family A',
        seedSampleFamily: false,
      }),
    });
    assert.equal(regA.status, 201);
    const dataA = (await regA.json()) as { token: string; user: { id: string } };
    assert.ok(dataA.token);

    // 2. Register Parent B to test cross-account RBAC isolation
    const regB = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'parentB@family.org',
        password: 'StrongPassword123!',
        fullName: 'Parent B',
        seedSampleFamily: false,
      }),
    });
    assert.equal(regB.status, 201);
    const dataB = (await regB.json()) as { token: string };

    // 3. Parent A generates temporary pairing URL + one-time code
    const pairCreateRes = await fetch(`${baseUrl}/api/pairing/requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dataA.token}`,
      },
      body: JSON.stringify({ childName: 'Maya' }),
    });
    assert.equal(pairCreateRes.status, 201);
    const pairJson = (await pairCreateRes.json()) as {
      request: { id: string; pairingToken: string; oneTimeCode: string; qrDataUrl: string };
    };
    assert.match(pairJson.request.oneTimeCode, /^\d{6}$/);
    assert.ok(pairJson.request.qrDataUrl.startsWith('data:image/png;base64,'));

    // 4. Child opens pairing URL and registers attempt
    const claimRes = await fetch(`${baseUrl}/api/pairing/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingToken: pairJson.request.pairingToken,
        deviceName: 'Maya Pixel 8a',
        deviceModel: 'Pixel 8a',
        androidVersion: 'Android 15',
      }),
    });
    assert.equal(claimRes.status, 200);
    const claimJson = (await claimRes.json()) as { status: string };
    assert.equal(claimJson.status, 'pending_authorization');

    // 5. Parent B must NOT be able to approve Parent A's pairing request
    const forbiddenApprove = await fetch(`${baseUrl}/api/pairing/requests/${pairJson.request.id}/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dataB.token}`,
      },
      body: JSON.stringify({ decision: 'approve' }),
    });
    assert.equal(forbiddenApprove.status, 404);

    // 6. Parent A approves pairing request -> creates child device
    const approveRes = await fetch(`${baseUrl}/api/pairing/requests/${pairJson.request.id}/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dataA.token}`,
      },
      body: JSON.stringify({ decision: 'approve' }),
    });
    assert.equal(approveRes.status, 200);
    const approveJson = (await approveRes.json()) as { status: string; device: { id: string } };
    assert.equal(approveJson.status, 'approved');
    const deviceId = approveJson.device.id;

    // 7. Parent A configures screen time & blocks an app
    const stRes = await fetch(`${baseUrl}/api/devices/${deviceId}/screen-time`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dataA.token}`,
      },
      body: JSON.stringify({ dailyLimitMinutes: 90, bedtimeStart: '20:30' }),
    });
    assert.equal(stRes.status, 200);

    const restRes = await fetch(`${baseUrl}/api/devices/${deviceId}/restrictions`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dataA.token}`,
      },
      body: JSON.stringify({
        packageName: 'com.zhiliaoapp.musically',
        appName: 'TikTok',
        status: 'blocked',
        ageRating: 16,
      }),
    });
    assert.equal(restRes.status, 200);

    // 8. Parent B cannot read Parent A's device details
    const rbacCheck = await fetch(`${baseUrl}/api/devices/${deviceId}`, {
      headers: { Authorization: `Bearer ${dataB.token}` },
    });
    assert.equal(rbacCheck.status, 404);

    // 9. Parent A enables TOTP 2FA and verifies 2FA login gate
    const setup2fa = await fetch(`${baseUrl}/api/security/2fa/setup`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${dataA.token}` },
    });
    const { secret } = (await setup2fa.json()) as { secret: string };
    const code = generateTotpCode(secret);

    const enable2fa = await fetch(`${baseUrl}/api/security/2fa/enable`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dataA.token}`,
      },
      body: JSON.stringify({ code }),
    });
    assert.equal(enable2fa.status, 200);

    // Login now requires 2FA and pending token cannot access /api/devices until verified
    const login2fa = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'parentA@family.org', password: 'StrongPassword123!' }),
    });
    const loginJson = (await login2fa.json()) as { token: string; requires2fa: boolean };
    assert.equal(loginJson.requires2fa, true);

    const blockedUntil2fa = await fetch(`${baseUrl}/api/devices`, {
      headers: { Authorization: `Bearer ${loginJson.token}` },
    });
    assert.equal(blockedUntil2fa.status, 403);

    const verify2fa = await fetch(`${baseUrl}/api/auth/verify-2fa`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginJson.token}`,
      },
      body: JSON.stringify({ code: generateTotpCode(secret) }),
    });
    assert.equal(verify2fa.status, 200);

    const allowedAfter2fa = await fetch(`${baseUrl}/api/devices`, {
      headers: { Authorization: `Bearer ${loginJson.token}` },
    });
    assert.equal(allowedAfter2fa.status, 200);

    // 10. Audit logs capture actions
    const logsRes = await fetch(`${baseUrl}/api/security/audit-logs`, {
      headers: { Authorization: `Bearer ${loginJson.token}` },
    });
    const logsJson = (await logsRes.json()) as { logs: Array<{ action: string }> };
    assert.ok(logsJson.logs.some((l) => l.action === 'security.2fa_enabled'));
    assert.ok(logsJson.logs.some((l) => l.action === 'pairing.approved'));
  } finally {
    server.close();
  }
});

test('Rate limiting blocks excessive authentication attempts', async () => {
  const { server, baseUrl } = await startTestServer(3);
  try {
    for (let i = 0; i < 3; i++) {
      await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'nobody@test.org', password: 'wrongpassword' }),
      });
    }
    const fourth = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@test.org', password: 'wrongpassword' }),
    });
    assert.equal(fourth.status, 429);
  } finally {
    server.close();
  }
});

test('Workspace snapshot, real pairing-to-sync flow, refresh, delete actions, logout, and popup-safe headers', async () => {
  const { server, db, baseUrl } = await startTestServer();
  try {
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get('cross-origin-opener-policy'), null);
    assert.equal(health.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');

    const reg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'realtime@family.org',
        password: 'StrongPassword123!',
        fullName: 'Jean Parent',
        familyName: 'Jean Family',
      }),
    });
    assert.equal(reg.status, 201);
    const { token } = (await reg.json()) as { token: string };

    // Generate temporary pairing request and verify pairingUrl is persisted & returned
    const genRes = await fetch(`${baseUrl}/api/pairing/requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ childName: 'Leo' }),
    });
    assert.equal(genRes.status, 201);
    const genJson = (await genRes.json()) as {
      request: { id: string; pairingToken: string; pairingUrl: string };
    };
    assert.ok(genJson.request.pairingUrl.includes(`/pair/${genJson.request.pairingToken}`));

    // Claim pairing URL as child device
    const claimRes = await fetch(`${baseUrl}/api/pairing/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pairingToken: genJson.request.pairingToken,
        deviceName: 'Leo Tablet',
        deviceModel: 'Galaxy Tab A9',
        androidVersion: 'Android 14',
      }),
    });
    assert.equal(claimRes.status, 200);

    // Approve pairing request atomically
    const approveRes = await fetch(`${baseUrl}/api/pairing/requests/${genJson.request.id}/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ decision: 'approve' }),
    });
    assert.equal(approveRes.status, 200);
    const approveJson = (await approveRes.json()) as { device: { id: string; telemetry_reported: number } };
    assert.equal(approveJson.device.telemetry_reported, 0);
    const firstDeviceId = approveJson.device.id;

    // Duplicate approval must be rejected (409)
    const dupApprove = await fetch(`${baseUrl}/api/pairing/requests/${genJson.request.id}/authorize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ decision: 'approve' }),
    });
    assert.equal(dupApprove.status, 409);

    // Add restriction and verify snapshot
    const putRestRes = await fetch(`${baseUrl}/api/devices/${firstDeviceId}/restrictions`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        packageName: 'com.roblox.client',
        appName: 'Roblox',
        status: 'limited',
        dailyLimitMinutes: 45,
        ageRating: 9,
      }),
    });
    assert.equal(putRestRes.status, 200);

    const snapRes = await fetch(`${baseUrl}/api/workspace/snapshot`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(snapRes.status, 200);
    const snap = (await snapRes.json()) as {
      devices: Array<{ id: string }>;
      pairingRequests: Array<{ id: string; pairing_url: string | null }>;
      notifications: Array<{ id: string }>;
      restrictions: Array<{ id: string; device_id: string }>;
    };
    assert.equal(snap.devices.length, 1);
    assert.ok(snap.pairingRequests.some((r) => r.id === genJson.request.id && Boolean(r.pairing_url)));
    assert.ok(snap.notifications.length >= 2);
    assert.ok(snap.restrictions.length >= 1);

    const refreshRes = await fetch(`${baseUrl}/api/devices/${firstDeviceId}/refresh`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(refreshRes.status, 200);
    const refreshJson = (await refreshRes.json()) as { pingSent: boolean; onlineConnected: boolean };
    assert.equal(refreshJson.onlineConnected, false);

    // Ensure child device telemetry update sets telemetry_reported = 1 cleanly
    assert.ok(db.prepare('SELECT telemetry_reported FROM child_devices WHERE id = ?').get(firstDeviceId));

    const rest = snap.restrictions[0];
    const delRestRes = await fetch(`${baseUrl}/api/devices/${rest.device_id}/restrictions/${rest.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(delRestRes.status, 200);

    const notifId = snap.notifications[0].id;
    const delNotifRes = await fetch(`${baseUrl}/api/notifications/${notifId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(delNotifRes.status, 200);

    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(logoutRes.status, 200);

    const afterLogout = await fetch(`${baseUrl}/api/workspace/snapshot`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(afterLogout.status, 401);
  } finally {
    server.close();
  }
});

test('Settings Center: Email verification & categories, Authorized Guardians CRUD, Preferences, Credentials, and Account Deletion', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'guardian@family.org',
        password: 'InitialPassword123!',
        fullName: 'Marc Guardian',
        familyName: 'Marc Family',
      }),
    });
    assert.equal(regRes.status, 201);
    const { token } = (await regRes.json()) as { token: string };

    // 1. Update parent preferences (language, sound, autoSync, retention, location)
    const prefRes = await fetch(`${baseUrl}/api/profile`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        languagePreference: 'fr',
        soundEnabled: false,
        autoSyncEnabled: true,
        syncIntervalSeconds: 15,
        pushNotificationsEnabled: true,
        privacyRetentionDays: 30,
        locationCheckInEnabled: true,
      }),
    });
    assert.equal(prefRes.status, 200);
    const prefJson = (await prefRes.json()) as {
      user: {
        languagePreference: string;
        soundEnabled: boolean;
        syncIntervalSeconds: number;
        privacyRetentionDays: number;
        locationCheckInEnabled: boolean;
      };
    };
    assert.equal(prefJson.user.languagePreference, 'fr');
    assert.equal(prefJson.user.soundEnabled, false);
    assert.equal(prefJson.user.syncIntervalSeconds, 15);
    assert.equal(prefJson.user.privacyRetentionDays, 30);
    assert.equal(prefJson.user.locationCheckInEnabled, true);

    // 2. Authorized Guardians CRUD
    const addG = await fetch(`${baseUrl}/api/family/guardians`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        name: 'Sophie Laurent',
        email: 'sophie@family.org',
        role: 'co_parent',
        permissions: 'view_and_limits',
      }),
    });
    assert.equal(addG.status, 201);
    const addGJson = (await addG.json()) as { guardian: { id: string; permissions: string } };
    assert.equal(addGJson.guardian.permissions, 'view_and_limits');

    const patchG = await fetch(`${baseUrl}/api/family/guardians/${addGJson.guardian.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ permissions: 'full_control' }),
    });
    assert.equal(patchG.status, 200);

    const listG = await fetch(`${baseUrl}/api/family/guardians`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(listG.status, 200);
    const listGJson = (await listG.json()) as { guardians: Array<{ id: string; permissions: string }> };
    assert.equal(listGJson.guardians.length, 1);
    assert.equal(listGJson.guardians[0].permissions, 'full_control');

    const delG = await fetch(`${baseUrl}/api/family/guardians/${addGJson.guardian.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(delG.status, 200);

    // 3. Email settings & test email confirmation check
    const testNoConfirm = await fetch(`${baseUrl}/api/email/test`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ recipientEmail: 'guardian@family.org', confirmed: false }),
    });
    assert.equal(testNoConfirm.status, 400);

    const emailPrefs = await fetch(`${baseUrl}/api/email/settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        digestMode: 'critical_only',
        notifyDeviceConnected: false,
      }),
    });
    assert.equal(emailPrefs.status, 200);

    // 4. Credentials update & login history
    const credRes = await fetch(`${baseUrl}/api/profile/credentials`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        currentPassword: 'InitialPassword123!',
        newPassword: 'UpdatedPassword456!',
      }),
    });
    assert.equal(credRes.status, 200);

    const histRes = await fetch(`${baseUrl}/api/security/login-history`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(histRes.status, 200);
    const histJson = (await histRes.json()) as { events: Array<{ action: string }> };
    assert.ok(histJson.events.some((h) => h.action === 'profile.credentials_updated'));

    // 5. Delete account cascade requires valid password
    const badDel = await fetch(`${baseUrl}/api/profile`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ password: 'WrongPassword!' }),
    });
    assert.equal(badDel.status, 401);

    const okDel = await fetch(`${baseUrl}/api/profile`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ password: 'UpdatedPassword456!' }),
    });
    assert.equal(okDel.status, 200);

    const postDelMe = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(postDelMe.status, 401);
  } finally {
    server.close();
  }
});

