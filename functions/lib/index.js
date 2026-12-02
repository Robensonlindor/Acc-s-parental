"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.onSecurityLogCreated = exports.onScreenTimeRuleUpdated = exports.onDeviceStatusUpdated = exports.onPairingRequestUpdated = exports.onNotificationCreated = exports.sendTestOrVerificationEmail = exports.syncDeviceTelemetry = exports.authorizePairingRequest = exports.claimPairingRequest = exports.createPairingRequest = void 0;
const crypto = require("node:crypto");
const app_1 = require("firebase-admin/app");
const firestore_1 = require("firebase-admin/firestore");
const messaging_1 = require("firebase-admin/messaging");
const params_1 = require("firebase-functions/params");
const https_1 = require("firebase-functions/v2/https");
const firestore_2 = require("firebase-functions/v2/firestore");
const emailTemplates_1 = require("./emailTemplates");
if ((0, app_1.getApps)().length === 0) {
    (0, app_1.initializeApp)();
}
const DATABASE_ID = 'ai-studio-parentalcontrols-091faf8b-bc65-467f-95cc-e4aea5387cd9';
const db = (0, firestore_1.getFirestore)(DATABASE_ID);
const GMAIL_CLIENT_ID = (0, params_1.defineSecret)('GMAIL_CLIENT_ID');
const GMAIL_CLIENT_SECRET = (0, params_1.defineSecret)('GMAIL_CLIENT_SECRET');
const GMAIL_REFRESH_TOKEN = (0, params_1.defineSecret)('GMAIL_REFRESH_TOKEN');
const GMAIL_SENDER_EMAIL = (0, params_1.defineSecret)('GMAIL_SENDER_EMAIL');
const GMAIL_SECRETS = [GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN, GMAIL_SENDER_EMAIL];
function requireVerifiedParent(auth) {
    if (!auth) {
        throw new https_1.HttpsError('unauthenticated', 'Parent authentication is required.');
    }
    if (auth.token.email_verified !== true) {
        throw new https_1.HttpsError('permission-denied', 'A verified parent email address is required.');
    }
    return auth.uid;
}
function isCategoryEnabled(settings, eventType) {
    if (!settings)
        return true;
    switch (eventType) {
        case 'pairing_requested':
            return settings.notifyPairingRequested !== false;
        case 'device_connected':
            return settings.notifyDeviceConnected !== false;
        case 'device_disconnected':
            return settings.notifyDeviceDisconnected !== false;
        case 'security_alert':
            return settings.notifySecurityAlert !== false;
        case 'screen_time_limit_reached':
            return settings.notifyScreenTimeLimit !== false;
        case 'parental_control_alert':
            return settings.notifyParentalAlert !== false;
        case 'account_registered':
            return settings.notifyAccountRegistered !== false;
        case 'password_reset_requested':
            return settings.notifyPasswordReset !== false;
        case 'security_change':
            return settings.notifySecurityChange !== false;
        case 'email_verification':
        case 'test_email':
            return true;
    }
}
async function fetchGmailAccessTokenFromSecrets() {
    const clientId = (GMAIL_CLIENT_ID.value() || '').trim();
    const clientSecret = (GMAIL_CLIENT_SECRET.value() || '').trim();
    const refreshToken = (GMAIL_REFRESH_TOKEN.value() || '').trim();
    const senderEmail = (GMAIL_SENDER_EMAIL.value() || '').trim() || undefined;
    if (!clientId || !clientSecret || !refreshToken) {
        return {
            accessToken: null,
            senderEmail,
            error: 'Cloud Functions Gmail secrets (GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN) are not configured.',
        };
    }
    try {
        const res = await fetch('https://oauth2.googleapis.com/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                client_id: clientId,
                client_secret: clientSecret,
                refresh_token: refreshToken,
                grant_type: 'refresh_token',
            }).toString(),
        });
        const data = (await res.json().catch(() => ({})));
        if (!res.ok || !data.access_token) {
            return {
                accessToken: null,
                senderEmail,
                error: data.error_description || `OAuth2 token refresh failed (${res.status})`,
            };
        }
        return { accessToken: data.access_token, senderEmail };
    }
    catch (err) {
        return {
            accessToken: null,
            senderEmail,
            error: err instanceof Error ? err.message : 'Unable to reach OAuth2 token endpoint',
        };
    }
}
async function sendGmailWithRetries(accessToken, raw, maxAttempts = 3) {
    let lastError = 'Unknown Gmail API failure';
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
            const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ raw }),
            });
            const json = (await res.json().catch(() => ({})));
            if (res.ok && json.id) {
                return { ok: true, attempts: attempt, messageId: json.id };
            }
            lastError = json.error?.message || `Gmail API HTTP ${res.status}`;
            if ((res.status !== 429 && res.status < 500) || attempt === maxAttempts) {
                return { ok: false, attempts: attempt, error: lastError };
            }
        }
        catch (err) {
            lastError = err instanceof Error ? err.message : 'Network error sending email';
            if (attempt === maxAttempts) {
                return { ok: false, attempts: attempt, error: lastError };
            }
        }
        await new Promise((resolve) => setTimeout(resolve, attempt * 400));
    }
    return { ok: false, attempts: maxAttempts, error: lastError };
}
async function dispatchAutomatedEmail(params) {
    const safeLogId = `log_${crypto.createHash('sha256').update(params.eventKey).digest('hex').slice(0, 40)}`;
    const logRef = db.collection('email_delivery_logs').doc(safeLogId);
    const existingLog = await logRef.get();
    if (existingLog.exists && existingLog.data()?.status === 'sent' && !params.force) {
        return { status: 'sent', deduplicated: true, logId: safeLogId };
    }
    const [userSnap, accountSnap, settingsSnap] = await Promise.all([
        db.collection('users').doc(params.parentId).get(),
        db.collection('parent_accounts').doc(params.parentId).get(),
        db.collection('email_settings').doc(params.parentId).get(),
    ]);
    const userData = userSnap.data();
    const accountData = accountSnap.data();
    const settingsData = settingsSnap.data();
    const recipientEmail = String(settingsData?.notificationEmail || userData?.email || '').trim().toLowerCase();
    const rendered = (0, emailTemplates_1.renderNotificationEmail)({
        eventType: params.eventType,
        recipientEmail,
        parentName: String(userData?.fullName || 'Guardian'),
        familyName: String(accountData?.familyName || 'Family Console'),
        deviceName: params.deviceName,
        childName: params.childName,
        title: params.title,
        summary: params.summary,
        details: params.details,
        verificationCode: params.verificationCode,
    });
    const writeLog = async (status, attempts, providerMessageId, errorMessage) => {
        const payload = {
            parentId: params.parentId,
            recipientEmail: recipientEmail || 'unconfigured',
            eventType: params.eventType,
            eventKey: params.eventKey,
            subject: rendered.subject,
            status,
            attempts,
            provider: 'cloud_functions_gmail',
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        };
        if (!existingLog.exists) {
            payload.createdAt = firestore_1.FieldValue.serverTimestamp();
        }
        if (params.deviceId)
            payload.deviceId = params.deviceId;
        if (providerMessageId)
            payload.providerMessageId = providerMessageId;
        if (errorMessage)
            payload.errorMessage = errorMessage.slice(0, 400);
        await logRef.set(payload, { merge: true });
    };
    if (!recipientEmail) {
        await writeLog('skipped_unverified', 0, undefined, 'No notification email configured');
        return { status: 'skipped_unverified', logId: safeLogId };
    }
    const isExempt = params.force || params.eventType === 'email_verification' || params.eventType === 'test_email';
    if (!isExempt) {
        if (settingsData?.enabled === false || !isCategoryEnabled(settingsData, params.eventType)) {
            await writeLog('skipped_disabled', 0, undefined, 'Disabled in Email Settings');
            return { status: 'skipped_disabled', logId: safeLogId };
        }
        if (settingsData && settingsData.emailVerified === false) {
            await writeLog('skipped_unverified', 0, undefined, 'Notification email address is not verified');
            return { status: 'skipped_unverified', logId: safeLogId };
        }
    }
    const creds = await fetchGmailAccessTokenFromSecrets();
    if (!creds.accessToken) {
        await writeLog('failed', 1, undefined, creds.error || 'Missing Gmail Cloud Function secrets');
        return { status: 'failed', logId: safeLogId, error: creds.error };
    }
    const raw = (0, emailTemplates_1.buildRawGmailMessage)({
        to: recipientEmail,
        from: creds.senderEmail,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
    });
    const delivery = await sendGmailWithRetries(creds.accessToken, raw, 3);
    if (delivery.ok) {
        await writeLog('sent', delivery.attempts, delivery.messageId);
        return { status: 'sent', logId: safeLogId, messageId: delivery.messageId };
    }
    await writeLog('failed', delivery.attempts, undefined, delivery.error);
    return { status: 'failed', logId: safeLogId, error: delivery.error };
}
/**
 * Generates an expiring one-time pairing token and 6-digit code.
 */
exports.createPairingRequest = (0, https_1.onCall)({ enforceAppCheck: true }, async (request) => {
    const parentId = requireVerifiedParent(request.auth);
    const childName = typeof request.data?.childName === 'string'
        ? request.data.childName.trim().slice(0, 60)
        : undefined;
    const requestId = `pair_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const pairingToken = crypto.randomBytes(18).toString('base64url');
    const oneTimeCode = String(crypto.randomInt(100000, 999999));
    const expiresAtMs = Date.now() + 10 * 60_000;
    const docPayload = {
        parentId,
        oneTimeCode,
        pairingToken,
        status: 'awaiting_scan',
        expiresAtMs,
        createdAt: firestore_1.FieldValue.serverTimestamp(),
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    };
    if (childName)
        docPayload.suggestedChildName = childName;
    await db.collection('device_pairing_requests').doc(requestId).set(docPayload);
    return { id: requestId, oneTimeCode, pairingToken, expiresAtMs };
});
/**
 * Registers a child device connection attempt from an expiring pairing token or 6-digit code.
 */
exports.claimPairingRequest = (0, https_1.onCall)({ enforceAppCheck: true }, async (request) => {
    const pairingToken = typeof request.data?.pairingToken === 'string' ? request.data.pairingToken.trim() : '';
    const oneTimeCode = typeof request.data?.oneTimeCode === 'string' ? request.data.oneTimeCode.trim() : '';
    const deviceName = typeof request.data?.deviceName === 'string' ? request.data.deviceName.trim().slice(0, 80) : 'Android Device';
    const deviceModel = typeof request.data?.deviceModel === 'string' ? request.data.deviceModel.trim().slice(0, 80) : 'Android Smartphone';
    const androidVersion = typeof request.data?.androidVersion === 'string' ? request.data.androidVersion.trim().slice(0, 50) : 'Android 14';
    if (!pairingToken && !oneTimeCode) {
        throw new https_1.HttpsError('invalid-argument', 'pairingToken or oneTimeCode is required.');
    }
    const querySnap = pairingToken
        ? await db.collection('device_pairing_requests').where('pairingToken', '==', pairingToken).limit(1).get()
        : await db
            .collection('device_pairing_requests')
            .where('oneTimeCode', '==', oneTimeCode)
            .where('status', '==', 'awaiting_scan')
            .limit(1)
            .get();
    if (querySnap.empty) {
        throw new https_1.HttpsError('not-found', 'Pairing request not found.');
    }
    const reqDoc = querySnap.docs[0];
    const reqData = reqDoc.data();
    if (Number(reqData.expiresAtMs || 0) < Date.now()) {
        await reqDoc.ref.update({ status: 'expired', updatedAt: firestore_1.FieldValue.serverTimestamp() });
        throw new https_1.HttpsError('deadline-exceeded', 'Pairing request has expired.');
    }
    if (reqData.status !== 'awaiting_scan') {
        throw new https_1.HttpsError('failed-precondition', `Pairing request is already ${reqData.status}.`);
    }
    const batch = db.batch();
    batch.update(reqDoc.ref, {
        status: 'pending_authorization',
        claimedDeviceName: deviceName,
        claimedDeviceModel: deviceModel,
        claimedAndroidVersion: androidVersion,
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    });
    batch.set(db.collection('notifications').doc(`notif_claim_${reqDoc.id}`), {
        parentId: reqData.parentId,
        eventType: 'pairing_requested',
        severity: 'warning',
        title: 'New device pairing request',
        message: `${deviceName} (${deviceModel}) is awaiting your authorization.`,
        isRead: false,
        createdAt: firestore_1.FieldValue.serverTimestamp(),
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    });
    await batch.commit();
    return { requestId: reqDoc.id, status: 'pending_authorization' };
});
/**
 * Authorizes or rejects a pending pairing request and issues device-specific credentials.
 */
exports.authorizePairingRequest = (0, https_1.onCall)({ enforceAppCheck: true }, async (request) => {
    const parentId = requireVerifiedParent(request.auth);
    const requestId = typeof request.data?.requestId === 'string' ? request.data.requestId : '';
    const decision = request.data?.decision === 'approve' ? 'approve' : request.data?.decision === 'reject' ? 'reject' : null;
    if (!requestId || !decision) {
        throw new https_1.HttpsError('invalid-argument', 'requestId and decision (approve|reject) are required.');
    }
    const reqRef = db.collection('device_pairing_requests').doc(requestId);
    const snap = await reqRef.get();
    if (!snap.exists || snap.data()?.parentId !== parentId) {
        throw new https_1.HttpsError('not-found', 'Pairing request not found.');
    }
    const reqData = snap.data();
    if (reqData.status !== 'pending_authorization') {
        throw new https_1.HttpsError('failed-precondition', `Request cannot be decided from status ${reqData.status}.`);
    }
    if (decision === 'reject') {
        await reqRef.update({ status: 'rejected', updatedAt: firestore_1.FieldValue.serverTimestamp() });
        return { status: 'rejected' };
    }
    const deviceId = `dev_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const deviceSecret = crypto.randomBytes(32).toString('hex');
    const childName = String(reqData.suggestedChildName || 'Child').slice(0, 60);
    const deviceName = String(reqData.claimedDeviceName || `${childName}'s Android`).slice(0, 80);
    const batch = db.batch();
    batch.set(db.collection('child_devices').doc(deviceId), {
        parentId,
        deviceName,
        childName,
        deviceModel: String(reqData.claimedDeviceModel || 'Android Device').slice(0, 80),
        androidVersion: String(reqData.claimedAndroidVersion || 'Android 14').slice(0, 50),
        batteryLevel: 0,
        isCharging: false,
        networkType: 'Unknown',
        internetConnected: false,
        onlineStatus: 'offline',
        availableStorageMb: 0,
        totalStorageMb: 0,
        telemetryReported: false,
        ageRatingLimit: 12,
        lastSyncAt: firestore_1.FieldValue.serverTimestamp(),
        createdAt: firestore_1.FieldValue.serverTimestamp(),
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    });
    batch.set(db.collection('screen_time_rules').doc(deviceId), {
        parentId,
        deviceId,
        dailyLimitMinutes: 120,
        usedTodayMinutes: 0,
        bedtimeEnabled: true,
        bedtimeStart: '21:00',
        bedtimeEnd: '07:00',
        schoolTimeEnabled: true,
        schoolTimeStart: '08:30',
        schoolTimeEnd: '15:00',
        breakReminderMinutes: 45,
        isDeviceLocked: false,
        createdAt: firestore_1.FieldValue.serverTimestamp(),
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    });
    batch.set(db.collection('device_sessions').doc(`sess_${deviceId}`), {
        parentId,
        deviceId,
        sessionType: 'child_device',
        deviceLabel: deviceName,
        status: 'active',
        createdAt: firestore_1.FieldValue.serverTimestamp(),
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    });
    batch.update(reqRef, {
        status: 'approved',
        approvedDeviceId: deviceId,
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    });
    await batch.commit();
    return { status: 'approved', deviceId, deviceSecret };
});
/**
 * Receives background WorkManager telemetry and UsageStats metadata from authorized Android devices.
 */
exports.syncDeviceTelemetry = (0, https_1.onCall)({ enforceAppCheck: true }, async (request) => {
    const parentId = requireVerifiedParent(request.auth);
    const deviceId = typeof request.data?.deviceId === 'string' ? request.data.deviceId : '';
    if (!deviceId) {
        throw new https_1.HttpsError('invalid-argument', 'deviceId is required.');
    }
    const devRef = db.collection('child_devices').doc(deviceId);
    const devSnap = await devRef.get();
    if (!devSnap.exists || devSnap.data()?.parentId !== parentId) {
        throw new https_1.HttpsError('not-found', 'Device not found for this family.');
    }
    const batteryLevel = typeof request.data?.batteryLevel === 'number'
        ? Math.max(0, Math.min(100, Math.round(request.data.batteryLevel)))
        : Number(devSnap.data()?.batteryLevel || 90);
    const batch = db.batch();
    batch.update(devRef, {
        batteryLevel,
        isCharging: Boolean(request.data?.isCharging),
        networkType: typeof request.data?.networkType === 'string' ? request.data.networkType.slice(0, 40) : 'Wi-Fi',
        internetConnected: request.data?.internetConnected !== false,
        onlineStatus: 'online',
        telemetryReported: true,
        lastSyncAt: firestore_1.FieldValue.serverTimestamp(),
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    });
    if (typeof request.data?.usedTodayMinutes === 'number') {
        batch.update(db.collection('screen_time_rules').doc(deviceId), {
            usedTodayMinutes: Math.max(0, Math.min(1440, Math.round(request.data.usedTodayMinutes))),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
    }
    await batch.commit();
    return { synced: true };
});
/**
 * Callable endpoint for test / verification email delivery using Cloud Functions Secrets.
 */
exports.sendTestOrVerificationEmail = (0, https_1.onCall)({ enforceAppCheck: true, secrets: GMAIL_SECRETS }, async (request) => {
    const parentId = requireVerifiedParent(request.auth);
    const kind = request.data?.kind === 'verification' ? 'email_verification' : 'test_email';
    const verificationCode = typeof request.data?.verificationCode === 'string' ? request.data.verificationCode.trim().slice(0, 12) : undefined;
    return await dispatchAutomatedEmail({
        parentId,
        eventType: kind,
        eventKey: `cf_${kind}_${parentId}_${Date.now()}`,
        severity: 'info',
        title: kind === 'email_verification' ? 'Verify Notification Email' : 'Cloud Functions Test Delivery',
        summary: kind === 'email_verification'
            ? 'Confirm this notification email address with your one-time verification code.'
            : 'This message confirms automated Firebase Cloud Functions Gmail delivery is configured.',
        verificationCode,
        force: true,
    });
});
/**
 * Firestore trigger: Dispatches FCM push notifications AND Gmail emails on new notifications.
 */
exports.onNotificationCreated = (0, firestore_2.onDocumentCreated)({
    document: 'notifications/{notificationId}',
    database: DATABASE_ID,
    secrets: GMAIL_SECRETS,
}, async (event) => {
    const data = event.data?.data();
    if (!data?.parentId || !data?.title)
        return;
    const parentId = String(data.parentId);
    const userSnap = await db.collection('users').doc(parentId).get();
    const fcmToken = userSnap.data()?.fcmToken;
    if (typeof fcmToken === 'string' && fcmToken) {
        await (0, messaging_1.getMessaging)()
            .send({
            token: fcmToken,
            notification: {
                title: String(data.title),
                body: String(data.message || ''),
            },
            data: {
                eventType: String(data.eventType || 'system'),
                deviceId: String(data.deviceId || ''),
                notificationId: event.params.notificationId,
            },
            android: { priority: 'high' },
        })
            .catch(() => { });
    }
    const rawType = String(data.eventType || 'parental_control_alert');
    let emailEventType = 'parental_control_alert';
    if (rawType === 'pairing_requested')
        emailEventType = 'pairing_requested';
    else if (rawType === 'device_reconnected' || rawType === 'device_connected')
        emailEventType = 'device_connected';
    else if (rawType === 'device_disconnected')
        emailEventType = 'device_disconnected';
    else if (rawType === 'screen_time_limit_reached')
        emailEventType = 'screen_time_limit_reached';
    else if (rawType === 'screen_share_rejected' || rawType === 'security_alert')
        emailEventType = 'security_alert';
    await dispatchAutomatedEmail({
        parentId,
        eventType: emailEventType,
        eventKey: `notif_${event.params.notificationId}`,
        deviceId: typeof data.deviceId === 'string' ? data.deviceId : undefined,
        severity: data.severity || 'info',
        title: String(data.title),
        summary: String(data.message || ''),
    });
});
/**
 * Firestore trigger: Sends emails on pairing approval/request status changes.
 */
exports.onPairingRequestUpdated = (0, firestore_2.onDocumentUpdated)({
    document: 'device_pairing_requests/{requestId}',
    database: DATABASE_ID,
    secrets: GMAIL_SECRETS,
}, async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!before || !after || before.status === after.status)
        return;
    const parentId = String(after.parentId || '');
    if (!parentId)
        return;
    if (after.status === 'pending_authorization') {
        await dispatchAutomatedEmail({
            parentId,
            eventType: 'pairing_requested',
            eventKey: `pair_claim_${event.params.requestId}`,
            deviceName: String(after.claimedDeviceName || 'Android Device'),
            severity: 'warning',
            title: 'New Device Pairing Request',
            summary: `${String(after.claimedDeviceName || 'Android Device')} requested authorization under your family console.`,
            details: {
                Model: String(after.claimedDeviceModel || 'Android'),
                'Android OS': String(after.claimedAndroidVersion || 'Unknown'),
            },
        });
    }
    else if (after.status === 'approved') {
        await dispatchAutomatedEmail({
            parentId,
            eventType: 'device_connected',
            eventKey: `pair_approved_${event.params.requestId}`,
            deviceId: typeof after.approvedDeviceId === 'string' ? after.approvedDeviceId : undefined,
            deviceName: String(after.claimedDeviceName || 'Child Android Device'),
            severity: 'info',
            title: 'Child Device Approved & Connected',
            summary: `${String(after.claimedDeviceName || 'Child Android Device')} has been paired with your account.`,
        });
    }
});
/**
 * Firestore trigger: Sends emails when a child device connects or disconnects.
 */
exports.onDeviceStatusUpdated = (0, firestore_2.onDocumentUpdated)({
    document: 'child_devices/{deviceId}',
    database: DATABASE_ID,
    secrets: GMAIL_SECRETS,
}, async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!before || !after || before.onlineStatus === after.onlineStatus)
        return;
    const parentId = String(after.parentId || '');
    if (!parentId)
        return;
    const minuteBucket = new Date().toISOString().slice(0, 16);
    const deviceName = String(after.deviceName || 'Child Android Device');
    if (after.onlineStatus === 'offline') {
        await dispatchAutomatedEmail({
            parentId,
            eventType: 'device_disconnected',
            eventKey: `dev_offline_${event.params.deviceId}_${minuteBucket}`,
            deviceId: event.params.deviceId,
            deviceName,
            childName: String(after.childName || 'Child'),
            severity: 'warning',
            title: `${deviceName} Disconnected`,
            summary: `${deviceName} is currently offline.`,
            details: { Battery: `${Number(after.batteryLevel ?? 0)}%`, Network: String(after.networkType || 'Unknown') },
        });
    }
    else if (after.onlineStatus === 'online' && before.onlineStatus === 'offline') {
        await dispatchAutomatedEmail({
            parentId,
            eventType: 'device_connected',
            eventKey: `dev_online_${event.params.deviceId}_${minuteBucket}`,
            deviceId: event.params.deviceId,
            deviceName,
            childName: String(after.childName || 'Child'),
            severity: 'info',
            title: `${deviceName} Connected`,
            summary: `${deviceName} is back online and syncing telemetry.`,
            details: { Battery: `${Number(after.batteryLevel ?? 0)}%`, Network: String(after.networkType || 'Unknown') },
        });
    }
});
/**
 * Firestore trigger: Sends emails when daily screen-time limit is reached or device lock activates.
 */
exports.onScreenTimeRuleUpdated = (0, firestore_2.onDocumentUpdated)({
    document: 'screen_time_rules/{deviceId}',
    database: DATABASE_ID,
    secrets: GMAIL_SECRETS,
}, async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!before || !after)
        return;
    const parentId = String(after.parentId || '');
    if (!parentId)
        return;
    const devSnap = await db.collection('child_devices').doc(event.params.deviceId).get();
    const deviceName = String(devSnap.data()?.deviceName || event.params.deviceId);
    const today = new Date().toISOString().slice(0, 10);
    const prevUsed = Number(before.usedTodayMinutes || 0);
    const nextUsed = Number(after.usedTodayMinutes || 0);
    const limit = Number(after.dailyLimitMinutes || 120);
    if (prevUsed < limit && nextUsed >= limit) {
        await dispatchAutomatedEmail({
            parentId,
            eventType: 'screen_time_limit_reached',
            eventKey: `rule_limit_${event.params.deviceId}_${today}`,
            deviceId: event.params.deviceId,
            deviceName,
            severity: 'warning',
            title: `Screen Time Limit Reached — ${deviceName}`,
            summary: `${deviceName} reached its ${limit}-minute daily screen time limit (${nextUsed} minutes recorded).`,
        });
    }
    if (!before.isDeviceLocked && after.isDeviceLocked) {
        await dispatchAutomatedEmail({
            parentId,
            eventType: 'parental_control_alert',
            eventKey: `rule_lock_${event.params.deviceId}_${new Date().toISOString().slice(0, 16)}`,
            deviceId: event.params.deviceId,
            deviceName,
            severity: 'warning',
            title: `Remote Device Lock Enabled — ${deviceName}`,
            summary: `Remote screen lock policy was activated on ${deviceName}.`,
        });
    }
});
/**
 * Firestore trigger: Sends security/account emails for audit events (registration, 2FA, session revocation).
 */
exports.onSecurityLogCreated = (0, firestore_2.onDocumentCreated)({
    document: 'security_logs/{logId}',
    database: DATABASE_ID,
    secrets: GMAIL_SECRETS,
}, async (event) => {
    const data = event.data?.data();
    if (!data?.parentId || !data?.action)
        return;
    const parentId = String(data.parentId);
    const action = String(data.action);
    if (action === 'auth.workspace_initialized') {
        await dispatchAutomatedEmail({
            parentId,
            eventType: 'account_registered',
            eventKey: `sec_reg_${parentId}`,
            severity: 'info',
            title: 'Guardian Account Registered',
            summary: 'Your PARENTAL ACCESS guardian workspace is active and ready to pair Android devices.',
        });
    }
    else if (action.startsWith('security.') || action === 'profile.updated') {
        await dispatchAutomatedEmail({
            parentId,
            eventType: 'security_change',
            eventKey: `sec_${event.params.logId}`,
            severity: 'warning',
            title: 'Account Security Setting Changed',
            summary: `Security audit event recorded: ${action}${data.details ? ` (${String(data.details)})` : ''}.`,
            details: { Action: action, Actor: String(data.actorEmail || 'Guardian') },
        });
    }
});
//# sourceMappingURL=index.js.map