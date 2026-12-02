import { FirebaseApp, getApp, getApps, initializeApp } from 'firebase/app';
import {
  AppCheck,
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  ReCaptchaV3Provider,
} from 'firebase/app-check';
import { Auth, getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, UserCredential } from 'firebase/auth';
import {
  doc,
  Firestore,
  getDocFromServer,
  getFirestore,
} from 'firebase/firestore';
import { Functions, getFunctions } from 'firebase/functions';
import { getMessaging, getToken, isSupported, Messaging } from 'firebase/messaging';
import { FirebaseStorage, getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';

export const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.addons.current.action.compose',
  'https://www.googleapis.com/auth/gmail.addons.current.message.action',
  'https://www.googleapis.com/auth/gmail.addons.current.message.metadata',
  'https://www.googleapis.com/auth/gmail.addons.current.message.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/gmail.insert',
  'https://www.googleapis.com/auth/gmail.labels',
  'https://www.googleapis.com/auth/gmail.metadata',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.settings.basic',
  'https://www.googleapis.com/auth/gmail.settings.sharing',
  'https://mail.google.com/',
] as const;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

// Singleton Firebase App (prevents duplicate initialization across HMR / strict mode)
export const firebaseApp: FirebaseApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

export const auth: Auth = getAuth(firebaseApp);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const gmailOAuthProvider = new GoogleAuthProvider();
gmailOAuthProvider.setCustomParameters({ prompt: 'consent select_account' });
GMAIL_SCOPES.forEach((scope) => {
  googleProvider.addScope(scope);
  gmailOAuthProvider.addScope(scope);
});

// STRICT IN-MEMORY STORAGE ONLY: Never persist Gmail OAuth tokens in localStorage/sessionStorage/Firestore
let inMemoryGmailAccessToken: string | null = null;
let inMemoryGmailTokenExpiresAtMs = 0;

export function captureGmailTokenFromCredential(result: UserCredential): string | null {
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken || null;
  if (accessToken) {
    inMemoryGmailAccessToken = accessToken;
    // Standard Google OAuth access token TTL (~55 minutes safety margin)
    inMemoryGmailTokenExpiresAtMs = Date.now() + 55 * 60_000;
  }
  return accessToken;
}

export function getGmailAccessToken(): string | null {
  if (!inMemoryGmailAccessToken) return null;
  if (Date.now() > inMemoryGmailTokenExpiresAtMs) {
    inMemoryGmailAccessToken = null;
    inMemoryGmailTokenExpiresAtMs = 0;
    return null;
  }
  return inMemoryGmailAccessToken;
}

export function clearGmailAccessToken(): void {
  inMemoryGmailAccessToken = null;
  inMemoryGmailTokenExpiresAtMs = 0;
}

export async function connectGmailOAuth(): Promise<string> {
  const result = await signInWithPopup(auth, gmailOAuthProvider);
  const token = captureGmailTokenFromCredential(result);
  if (!token) {
    throw new Error('Google sign-in succeeded, but no Gmail OAuth access token was returned. Re-consent Gmail permissions.');
  }
  return token;
}

if (typeof window !== 'undefined') {
  onAuthStateChanged(auth, (fbUser) => {
    if (!fbUser) {
      clearGmailAccessToken();
    }
  });
}

// CRITICAL: Connect to the provisioned named Firestore database when specified
export const db: Firestore =
  firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== '(default)'
    ? getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId)
    : getFirestore(firebaseApp);

export const storage: FirebaseStorage = getStorage(firebaseApp);
export const functions: Functions = getFunctions(firebaseApp, 'us-central1');

export const FIREBASE_META = {
  projectId: firebaseConfig.projectId,
  firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
  storageBucket: firebaseConfig.storageBucket,
  messagingSenderId: firebaseConfig.messagingSenderId,
  hasRecaptchaSiteKey: Boolean(
    firebaseConfig.recaptchaSiteKey || import.meta.env.VITE_FIREBASE_RECAPTCHA_SITE_KEY
  ),
  hasVapidKey: Boolean(import.meta.env.VITE_FIREBASE_VAPID_KEY),
};

// Guarded Firebase App Check initialization
let appCheckInstance: AppCheck | null = null;
export function initAppCheckIfConfigured(): { active: boolean; mode: 'enterprise' | 'v3' | 'unconfigured' } {
  if (typeof window === 'undefined') {
    return { active: false, mode: 'unconfigured' };
  }
  if (appCheckInstance) {
    return { active: true, mode: firebaseConfig.recaptchaSiteKey ? 'enterprise' : 'v3' };
  }
  const siteKey = (
    firebaseConfig.recaptchaSiteKey ||
    import.meta.env.VITE_FIREBASE_RECAPTCHA_SITE_KEY ||
    ''
  ).trim();
  if (!siteKey) {
    return { active: false, mode: 'unconfigured' };
  }

  try {
    const providerType = import.meta.env.VITE_FIREBASE_APPCHECK_PROVIDER === 'v3' ? 'v3' : 'enterprise';
    appCheckInstance = initializeAppCheck(firebaseApp, {
      provider:
        providerType === 'v3'
          ? new ReCaptchaV3Provider(siteKey)
          : new ReCaptchaEnterpriseProvider(siteKey),
      isTokenAutoRefreshEnabled: true,
    });
    return { active: true, mode: providerType };
  } catch (err) {
    console.warn('App Check initialization skipped:', err instanceof Error ? err.message : String(err));
    return { active: false, mode: 'unconfigured' };
  }
}

export const appCheckStatus = initAppCheckIfConfigured();

// Mandatory structured Firestore error handler per Firebase integration guidelines
export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Startup Firestore connectivity verification probe
export async function testConnection(): Promise<{ ok: boolean; offline: boolean; message?: string }> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { ok: true, offline: false };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    const offline = msg.includes('the client is offline');
    if (offline) {
      console.error('Please check your Firebase configuration.');
    }
    return { ok: !offline, offline, message: msg };
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}

// Guarded Firebase Cloud Messaging (Web Push) registration
export async function requestWebPushToken(): Promise<{
  token: string | null;
  reason?: string;
}> {
  if (typeof window === 'undefined') {
    return { token: null, reason: 'Not in browser environment' };
  }
  const supported = await isSupported().catch(() => false);
  if (!supported || !('serviceWorker' in navigator) || !('Notification' in window)) {
    return { token: null, reason: 'Web Push notifications are not supported in this browser context.' };
  }

  const vapidKey = (import.meta.env.VITE_FIREBASE_VAPID_KEY || '').trim();
  if (!vapidKey) {
    return {
      token: null,
      reason: 'Browser FCM requires a Web Push VAPID key (VITE_FIREBASE_VAPID_KEY) from Firebase Console -> Cloud Messaging.',
    };
  }

  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      return { token: null, reason: 'Browser notification permission was denied.' };
    }

    const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js');
    const messaging: Messaging = getMessaging(firebaseApp);
    const fcmToken = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: registration,
    });
    return { token: fcmToken || null };
  } catch (err) {
    return {
      token: null,
      reason: err instanceof Error ? err.message : 'Unable to obtain FCM token',
    };
  }
}

export { firebaseConfig };
