import fs from 'node:fs';
import path from 'node:path';
import { type App, getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

function loadFirebaseConfig(): { projectId?: string } | null {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    return JSON.parse(fs.readFileSync(configPath, 'utf8')) as { projectId?: string };
  } catch {
    return null;
  }
}

let adminApp: App | null = null;

function getAdminAppInstance(): App | null {
  const firebaseConfig = loadFirebaseConfig();
  if (
    !firebaseConfig?.projectId ||
    firebaseConfig.projectId === 'remixed-project-id'
  ) {
    return null;
  }
  if (!adminApp) {
    adminApp =
      getApps().length > 0
        ? getApp()
        : initializeApp({ projectId: firebaseConfig.projectId });
  }
  return adminApp;
}

export interface VerifiedFirebaseCaller {
  uid: string;
  email: string;
  name: string;
  emailVerified: boolean;
}

/**
 * Verifies a Firebase Auth ID token using public JWKS keys (works on Starter Tier without IAM).
 * Note: Server-side Firestore/Auth IAM operations are intentionally NOT used here.
 */
export async function verifyFirebaseIdToken(
  token: string
): Promise<VerifiedFirebaseCaller | null> {
  const app = getAdminAppInstance();
  if (!app || !token) return null;

  try {
    const decoded = await getAuth(app).verifyIdToken(token);
    return {
      uid: decoded.uid,
      email: decoded.email || `${decoded.uid}@firebase.local`,
      name: (decoded.name as string | undefined) || decoded.email?.split('@')[0] || 'Parent Guardian',
      emailVerified: Boolean(decoded.email_verified),
    };
  } catch {
    return null;
  }
}
