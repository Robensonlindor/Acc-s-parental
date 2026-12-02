<p align="center">
  <img src="assets/branding/parental-access-logo.png" alt="Logo officiel PARENTAL ACCESS (PA)" width="120" />
</p>

# PARENTAL ACCESS (`PA`)

> Plateforme complète de supervision familiale et de contrôle parental Android en temps réel — Console Web, Backend Node.js/Express, Cloud Firestore, Gmail API et Application Native Android (Kotlin + Gradle).

---

## Identité Visuelle Officielle

- **Nom officiel** : `PARENTAL ACCESS`
- **Initiales du logo** : `PA` (`assets/branding/parental-access-logo.png` & `assets/branding/parental-access-logo.svg`)
- **Palette officielle** :
  - Orange principal : `#F97316`
  - Noir profond : `#111111`
  - Blanc pur : `#FFFFFF`

---

## Fonctionnalités Clés

1. **Tableau de Bord Administrateur en Temps Réel**
   - Vue consolidée des appareils Android connectés (statut en ligne/hors ligne, batterie, réseau, stockage, dernière synchronisation).
   - Graphique interactif hebdomadaire du temps d'écran et panneau de santé des appareils.
   - Synchronisation temps réel via Cloud Firestore (`onSnapshot`) et WebSocket authentifié (`wss://`).

2. **Association Sécurisée d'Appareils (Pairing)**
   - Liens temporaires d'association valides 10 minutes, codes à usage unique à 6 chiffres et QR Codes haute précision (`#111111`).
   - Validation explicite par le parent administrateur avant toute télémétrie.

3. **Temps d'Écran, Plages Horaires & Restrictions d'Applications**
   - Limites journalières configurables, mode Coucher, mode École, rappels de pause et verrouillage à distance (`DevicePolicyManager`).
   - Gestion par application (`UsageStatsManager`) : Autoriser, Limiter ou Bloquer.

4. **Partage d'Écran en Direct WebRTC (Avec Consentement)**
   - Streaming chiffré DTLS-SRTP déclenché uniquement après consentement explicite de l'appareil enfant (`MediaProjection` + notification système permanente).

5. **Notifications Gmail API & Centre de Paramètres Unifié (6 Sections)**
   - **Compte** : Photo de profil Firebase Storage, nom, e-mail/mot de passe, suppression du compte.
   - **Famille** : Gestion des parents/tuteurs autorisés (`authorized_guardians`) et appareils connectés.
   - **Notifications** : Web Push FCM, son d'alerte configurable, canal e-mail.
   - **Sécurité & Confidentialité** : 2FA TOTP, Firebase App Check, rétention des données, journaux d'audit.
   - **Application** : Mode Clair/Sombre, langues (`English`, `Français`, `Kreyòl Ayisyen`), synchronisation automatique, À propos / Support (`playup566@gmail.com`).
   - **E-mail & Gmail** : OAuth 2.0 en mémoire navigateur, vérification d'adresse e-mail à 6 chiffres, 9 catégories d'alertes HTML et historique avec relance.

---

## Architecture Technique

- **Frontend Web** : React 19, TypeScript, Vite, Tailwind CSS v4 (`src/`)
- **Backend API & Temps Réel** : Node.js, Express, `ws` (`server.ts`, `src/server/`)
- **Firebase** : Auth, Cloud Firestore (`ai-studio-parentalcontrols-091faf8b-bc65-467f-95cc-e4aea5387cd9`), Storage, FCM, App Check, Cloud Functions (`functions/`)
- **Mobile React Native** : Navigation 4 onglets et écrans parents (`mobile/`)
- **Android Natif Kotlin / Gradle** : `com.parentalcontrol.app` (`android/`, `minSdk 26`, `targetSdk 35`)

---

## Démarrage Rapide (Web & Backend)

1. Installer les dépendances :
   ```bash
   npm install
   ```
2. Copier `.env.example` vers `.env` et renseigner les variables nécessaires (`JWT_SECRET`, `GEMINI_API_KEY`, etc.).
3. Lancer l'application en développement (port `3000`) :
   ```bash
   npm run dev
   ```
4. Exécuter les tests et la vérification TypeScript :
   ```bash
   npm test
   npm run lint
   npm run build
   ```

---

## Compilation Android (APK & AAB)

Le projet Android natif se trouve dans `android/`. Placez votre fichier `google-services.json` (non suivi par Git) dans `android/app/` puis exécutez :

```bash
cd android
./gradlew testDebugUnitTest lintDebug assembleDebug
```

Les workflows GitHub Actions dans `.github/workflows/android-build.yml` et `.github/workflows/android-release.yml` automatisent la compilation des APK Debug et Release signés.

---

## Licence & Support

- **Licence** : MIT (`LICENSE`)
- **Support** : `playup566@gmail.com`
