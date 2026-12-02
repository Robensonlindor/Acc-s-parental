import firebaseConfig from '../../../firebase-applet-config.json';

/**
 * Mobile React Native Firebase Configuration & Realtime Subscriptions.
 * Reuses the provisioned Firebase project (adept-volt-b01dl) and named Cloud Firestore database.
 */
export const MOBILE_FIREBASE_CONFIG = {
  projectId: firebaseConfig.projectId,
  firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
  storageBucket: firebaseConfig.storageBucket,
  messagingSenderId: firebaseConfig.messagingSenderId,
  appId: firebaseConfig.appId,
};

export interface MobileFirestoreListenerCallbacks {
  onDevicesChanged: (devices: Array<Record<string, unknown>>) => void;
  onPairingRequestsChanged: (requests: Array<Record<string, unknown>>) => void;
  onNotificationsChanged: (notifications: Array<Record<string, unknown>>) => void;
  onError: (err: Error) => void;
}

/**
 * Subscribes a React Native admin screen to real-time Cloud Firestore collections.
 * Uses modular Web SDK or @react-native-firebase/firestore compatible queries scoped to parentId.
 */
export function buildMobileSubscriptionSpec(parentId: string) {
  return {
    databaseId: firebaseConfig.firestoreDatabaseId,
    queries: [
      { collection: 'child_devices', where: ['parentId', '==', parentId] },
      { collection: 'device_pairing_requests', where: ['parentId', '==', parentId] },
      { collection: 'notifications', where: ['parentId', '==', parentId] },
      { collection: 'screen_time_rules', where: ['parentId', '==', parentId] },
      { collection: 'application_restrictions', where: ['parentId', '==', parentId] },
      { collection: 'screen_sharing_sessions', where: ['parentId', '==', parentId] },
    ],
  };
}
