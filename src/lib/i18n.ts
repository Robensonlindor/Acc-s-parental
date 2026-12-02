import type { AppLanguage } from '../types';

export type TranslationKey =
  | 'nav.dashboard'
  | 'nav.devices'
  | 'nav.pairing'
  | 'nav.liveScreen'
  | 'nav.appUsage'
  | 'nav.screenTime'
  | 'nav.notifications'
  | 'nav.settings'
  | 'nav.home'
  | 'nav.devicesShort'
  | 'nav.activity'
  | 'nav.settingsShort'
  | 'header.addDevice'
  | 'header.live'
  | 'header.reconnecting'
  | 'dash.title'
  | 'dash.subtitle'
  | 'dash.connectedDevices'
  | 'dash.todaysScreenTime'
  | 'dash.pendingPairings'
  | 'dash.unreadAlerts'
  | 'dash.weeklyOverview'
  | 'dash.deviceHealth'
  | 'dash.quickActions'
  | 'dash.familyDevices'
  | 'dash.topApps'
  | 'dash.recentAlerts'
  | 'settings.title'
  | 'settings.subtitle'
  | 'settings.tab.account'
  | 'settings.tab.family'
  | 'settings.tab.notifications'
  | 'settings.tab.security'
  | 'settings.tab.application'
  | 'settings.tab.email';

const DICTIONARY: Record<AppLanguage, Record<TranslationKey, string>> = {
  en: {
    'nav.dashboard': 'Admin Dashboard',
    'nav.devices': 'Connected Devices',
    'nav.pairing': 'Device Pairing',
    'nav.liveScreen': 'Live Screen',
    'nav.appUsage': 'App Usage',
    'nav.screenTime': 'Screen Time',
    'nav.notifications': 'Notifications',
    'nav.settings': 'Settings Center',
    'nav.home': 'Home',
    'nav.devicesShort': 'Devices',
    'nav.activity': 'Activity',
    'nav.settingsShort': 'Settings',
    'header.addDevice': 'Add Device',
    'header.live': 'Live',
    'header.reconnecting': 'Offline Reconnecting',
    'dash.title': 'Family Protection Overview',
    'dash.subtitle': 'Real-time supervision across paired Android devices, daily limits, and security policies.',
    'dash.connectedDevices': 'Connected Devices',
    'dash.todaysScreenTime': "Today's Screen Time",
    'dash.pendingPairings': 'Pending Pairings',
    'dash.unreadAlerts': 'Unread Alerts',
    'dash.weeklyOverview': 'Weekly Screen Time',
    'dash.deviceHealth': 'Device Health & Battery',
    'dash.quickActions': 'Quick Actions',
    'dash.familyDevices': 'Family Devices',
    'dash.topApps': 'Top Apps Today',
    'dash.recentAlerts': 'Recent Security Alerts',
    'settings.title': 'Settings Center',
    'settings.subtitle': 'Manage your guardian account, family members, security, email alerts, and preferences.',
    'settings.tab.account': 'Account',
    'settings.tab.family': 'Family',
    'settings.tab.notifications': 'Notifications',
    'settings.tab.security': 'Security & Privacy',
    'settings.tab.application': 'Application',
    'settings.tab.email': 'Email & Gmail',
  },
  fr: {
    'nav.dashboard': 'Tableau de bord',
    'nav.devices': 'Appareils connectés',
    'nav.pairing': 'Association',
    'nav.liveScreen': 'Écran en direct',
    'nav.appUsage': 'Applications',
    'nav.screenTime': "Temps d'écran",
    'nav.notifications': 'Notifications',
    'nav.settings': 'Paramètres',
    'nav.home': 'Accueil',
    'nav.devicesShort': 'Appareils',
    'nav.activity': 'Activité',
    'nav.settingsShort': 'Paramètres',
    'header.addDevice': 'Ajouter',
    'header.live': 'En ligne',
    'header.reconnecting': 'Reconnexion...',
    'dash.title': 'Protection Familiale en Direct',
    'dash.subtitle': 'Supervision en temps réel des appareils Android associés, limites et règles de sécurité.',
    'dash.connectedDevices': 'Appareils connectés',
    'dash.todaysScreenTime': "Temps d'écran (auj.)",
    'dash.pendingPairings': 'Demandes en attente',
    'dash.unreadAlerts': 'Alertes non lues',
    'dash.weeklyOverview': 'Activité hebdomadaire',
    'dash.deviceHealth': 'Santé des appareils',
    'dash.quickActions': 'Actions rapides',
    'dash.familyDevices': 'Appareils de la famille',
    'dash.topApps': 'Applications principales',
    'dash.recentAlerts': 'Alertes de sécurité',
    'settings.title': 'Centre de Paramètres',
    'settings.subtitle': 'Gérez votre compte parent, les membres de la famille, la sécurité et les alertes Gmail.',
    'settings.tab.account': 'Compte',
    'settings.tab.family': 'Famille',
    'settings.tab.notifications': 'Notifications',
    'settings.tab.security': 'Sécurité',
    'settings.tab.application': 'Application',
    'settings.tab.email': 'E-mail & Gmail',
  },
  ht: {
    'nav.dashboard': 'Tablo Administrasyon',
    'nav.devices': 'Aparèy Konekte',
    'nav.pairing': 'Konekte Aparèy',
    'nav.liveScreen': 'Ekran an Dirèk',
    'nav.appUsage': 'Itilizasyon App',
    'nav.screenTime': 'Tan Ekran',
    'nav.notifications': 'Notifikasyon',
    'nav.settings': 'Paramèt Konplè',
    'nav.home': 'Akèy',
    'nav.devicesShort': 'Aparèy',
    'nav.activity': 'Aktivite',
    'nav.settingsShort': 'Paramèt',
    'header.addDevice': 'Ajoute Aparèy',
    'header.live': 'An liy',
    'header.reconnecting': 'Rekoneksyon...',
    'dash.title': 'Pwoteksyon Fanmi an Tan Reyèl',
    'dash.subtitle': 'Siveyans an tan reyèl pou tout telefòn Android timoun yo ak règ sekirite yo.',
    'dash.connectedDevices': 'Aparèy Konekte',
    'dash.todaysScreenTime': 'Tan Ekran Jodi a',
    'dash.pendingPairings': 'Demann k ap Tann',
    'dash.unreadAlerts': 'Alèt ki pa Li',
    'dash.weeklyOverview': 'Tan Ekran Semèn nan',
    'dash.deviceHealth': 'Batri ak Eta Aparèy',
    'dash.quickActions': 'Aksyon Rapid',
    'dash.familyDevices': 'Aparèy Fanmi an',
    'dash.topApps': 'App ki pi Itilize',
    'dash.recentAlerts': 'Dènye Alèt Sekirite',
    'settings.title': 'Sant Paramèt',
    'settings.subtitle': 'Jere kont paran ou, manm fanmi yo, sekirite, alèt Gmail ak preferans aplikasyon an.',
    'settings.tab.account': 'Kont',
    'settings.tab.family': 'Fanmi',
    'settings.tab.notifications': 'Notifikasyon',
    'settings.tab.security': 'Sekirite',
    'settings.tab.application': 'Aplikasyon',
    'settings.tab.email': 'Imèl & Gmail',
  },
};

export function t(lang: AppLanguage | undefined, key: TranslationKey): string {
  const resolved = lang && DICTIONARY[lang] ? lang : 'en';
  return DICTIONARY[resolved][key] || DICTIONARY.en[key];
}

export function playAlertChime(enabled = true): void {
  if (!enabled || typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.14);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.26);
    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 350);
  } catch {
    // Web Audio API restricted prior to gesture
  }
}
