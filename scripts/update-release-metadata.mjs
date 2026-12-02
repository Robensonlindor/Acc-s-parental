#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const DOWNLOAD_START = '<!-- RELEASE_DOWNLOAD_START -->';
const DOWNLOAD_END = '<!-- RELEASE_DOWNLOAD_END -->';
const HISTORY_START = '<!-- VERSION_HISTORY_START -->';
const HISTORY_END = '<!-- VERSION_HISTORY_END -->';
const CHANGELOG_START = '<!-- CHANGELOG_RELEASES_START -->';
const CHANGELOG_END = '<!-- CHANGELOG_RELEASES_END -->';

export function parseSemver(input) {
  const trimmed = String(input || '').trim();
  const match = trimmed.match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!match) {
    throw new Error(
      `Invalid semantic version "${trimmed}". Expected format like v1.0.0, 1.0.1, or v1.1.0.`
    );
  }
  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2], 10);
  const patch = Number.parseInt(match[3], 10);
  const prerelease = match[4] || null;
  const version = prerelease ? `${major}.${minor}.${patch}-${prerelease}` : `${major}.${minor}.${patch}`;
  const tag = `v${version}`;
  return {
    version,
    tag,
    major,
    minor,
    patch,
    prerelease,
    isPrerelease: Boolean(prerelease),
  };
}

export function computeVersionCode(parsed, previousVersionCode = 0) {
  if (parsed.major === 1 && parsed.minor === 0 && parsed.patch === 0 && previousVersionCode <= 1) {
    return 1;
  }
  const semanticBase = parsed.major * 10000 + parsed.minor * 100 + parsed.patch;
  return Math.max(previousVersionCode + 1, semanticBase);
}

export function formatBytes(bytes) {
  const num = Number(bytes);
  if (!Number.isFinite(num) || num <= 0) {
    return null;
  }
  if (num < 1024) {
    return `${num} B`;
  }
  if (num < 1024 * 1024) {
    return `${(num / 1024).toFixed(1)} KB`;
  }
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

export function isOfficialReleasePublished(meta) {
  return Boolean(
    meta &&
      meta.releaseStatus === 'published' &&
      meta.repository &&
      meta.tag &&
      meta.apkFileName &&
      meta.apkSizeBytes > 0 &&
      meta.apkSizeFormatted &&
      meta.downloadUrl &&
      meta.downloadUrl.startsWith(`https://github.com/${meta.repository}/releases/download/`)
  );
}

export function renderDownloadSection(meta) {
  const live = isOfficialReleasePublished(meta);
  const releasesUrl = meta.repository ? `https://github.com/${meta.repository}/releases` : '#automatic-version-management';
  const sourceUrl = meta.repository ? `https://github.com/${meta.repository}` : './android';

  if (!live) {
    return [
      DOWNLOAD_START,
      '<div align="center">',
      '',
      '### COMING SOON – THE FIRST OFFICIAL APK RELEASE IS BEING PREPARED.',
      '',
      'No official Android APK release has been published yet. Once the signed release build passes CI verification and is published on GitHub Releases, the direct **DOWNLOAD PARENTAL ACCESS APK** link will appear here automatically.',
      '',
      `| Detail | Current Value |`,
      `| :--- | :--- |`,
      `| **Application Name** | **${meta.appName}** (\`${meta.initials}\`) |`,
      `| **Target Version** | \`${meta.tag}\` (Build \`${meta.versionCode}\`) |`,
      `| **APK File Size** | Pending first official release |`,
      `| **Release Date** | Pending first official release |`,
      `| **Release Status** | Preparing First Release |`,
      `| **Android Compatibility** | ${meta.androidCompatibility} |`,
      `| **Android Package ID** | \`${meta.packageId}\` |`,
      '',
      `[View All Releases](${releasesUrl}) • [Installation Guide](#android-installation-guide) • [Source Code](${sourceUrl})`,
      '',
      '</div>',
      DOWNLOAD_END,
    ].join('\n');
  }

  const signingLabel = meta.signed ? 'Signed Release APK' : 'Unsigned Release APK (Configure Keystore Secrets)';
  const encodedTag = encodeURIComponent(meta.tag);

  return [
    DOWNLOAD_START,
    '<div align="center">',
    '',
    `[![DOWNLOAD PARENTAL ACCESS APK](https://img.shields.io/badge/DOWNLOAD_PARENTAL_ACCESS_APK-${encodedTag}-F97316?style=for-the-badge&logo=android&logoColor=white)](${meta.downloadUrl})`,
    '',
    `**[DOWNLOAD PARENTAL ACCESS APK (${meta.tag} • ${meta.apkSizeFormatted})](${meta.downloadUrl})**`,
    '',
    `[View All Releases](${releasesUrl}) • [Installation Guide](#android-installation-guide) • [Source Code](${sourceUrl})`,
    '',
    `| Release Field | Value |`,
    `| :--- | :--- |`,
    `| **Application Name** | **${meta.appName}** (\`${meta.initials}\`) |`,
    `| **Latest Version** | \`${meta.tag}\` (Version Code \`${meta.versionCode}\`) |`,
    `| **APK File** | \`${meta.apkFileName}\` |`,
    `| **APK File Size** | **${meta.apkSizeFormatted}** (${meta.apkSizeBytes.toLocaleString('en-US')} bytes) |`,
    `| **Release Date** | ${meta.releaseDate} |`,
    `| **Build Date (UTC)** | \`${meta.buildDate}\` |`,
    `| **Android Compatibility** | ${meta.androidCompatibility} |`,
    `| **Signing Status** | ${signingLabel} |`,
    meta.apkSha256 ? `| **SHA-256 Checksum** | \`${meta.apkSha256}\` |` : null,
    '',
    '</div>',
    DOWNLOAD_END,
  ]
    .filter((line) => line !== null)
    .join('\n');
}

export function renderVersionHistorySection(meta) {
  const live = isOfficialReleasePublished(meta);
  const releases = Array.isArray(meta.releases) ? meta.releases : [];

  const statusText = live
    ? `Published (\`${meta.tag}\`)`
    : 'Preparing — COMING SOON – THE FIRST OFFICIAL APK RELEASE IS BEING PREPARED.';

  const lines = [
    HISTORY_START,
    '| Property | Status |',
    '| :--- | :--- |',
    `| **Current Application Version** | \`${meta.tag}\` (Android \`versionCode ${meta.versionCode}\`) |`,
    `| **Release Status** | ${statusText} |`,
    `| **Latest Build Date** | ${meta.buildDate ? `\`${meta.buildDate}\`` : 'Pending first CI release build'} |`,
    `| **Latest Release Date** | ${meta.releaseDate || 'Pending first official release'} |`,
    `| **APK Size** | ${meta.apkSizeFormatted || 'Pending first official release'} |`,
    '',
    '### Release History',
    '',
  ];

  if (releases.length === 0) {
    lines.push(
      '> **No official GitHub Releases published yet.** Run the **Android Signed Release APK & AAB** workflow or push a semantic version tag (`v1.0.0`, `v1.0.1`, `v1.1.0`) to publish the first verified APK.'
    );
  } else {
    lines.push('| Version | Release Date | Build Date | APK Size | Signing | Download |');
    lines.push('| :--- | :--- | :--- | :--- | :--- | :--- |');
    for (const rel of releases) {
      const signText = rel.signed ? 'Signed' : 'Unsigned';
      const dlText = rel.downloadUrl
        ? `[${rel.apkFileName}](${rel.downloadUrl})`
        : rel.apkFileName || 'Pending';
      lines.push(
        `| \`${rel.tag}\` (code ${rel.versionCode}) | ${rel.releaseDate} | \`${rel.buildDate}\` | ${rel.apkSizeFormatted} | ${signText} | ${dlText} |`
      );
    }
  }

  lines.push('', '### Version Changelog', '');
  if (releases.length > 0) {
    const latest = releases[0];
    const items = Array.isArray(latest.changelog) && latest.changelog.length > 0
      ? latest.changelog
      : meta.upcomingChangelog || [];
    lines.push(`#### ${latest.tag} (${latest.releaseDate})`);
    for (const item of items) {
      lines.push(`- ${item}`);
    }
  } else {
    lines.push(`#### Prepared for \`${meta.tag}\``);
    for (const item of meta.upcomingChangelog || []) {
      lines.push(`- ${item}`);
    }
  }

  lines.push(HISTORY_END);
  return lines.join('\n');
}

export function renderChangelogFile(meta) {
  const releases = Array.isArray(meta.releases) ? meta.releases : [];
  const blocks = [];

  if (releases.length === 0) {
    blocks.push(
      `## [Unreleased / Preparing] — \`${meta.tag}\` (Pending First Official Release)`,
      '',
      '**Release Status:** `COMING SOON – THE FIRST OFFICIAL APK RELEASE IS BEING PREPARED.`',
      '',
      `### Highlights Prepared for \`${meta.tag}\``
    );
    for (const item of meta.upcomingChangelog || []) {
      blocks.push(`- ${item}`);
    }
  } else {
    for (const rel of releases) {
      blocks.push(
        `## [${rel.tag}] — ${rel.releaseDate}`,
        '',
        `- **Version Code:** \`${rel.versionCode}\``,
        `- **Build Date (UTC):** \`${rel.buildDate}\``,
        `- **APK Asset:** \`${rel.apkFileName}\` (${rel.apkSizeFormatted})`,
        `- **Signing:** ${rel.signed ? 'Signed Release APK' : 'Unsigned Release APK'}`,
        rel.apkSha256 ? `- **SHA-256:** \`${rel.apkSha256}\`` : null,
        rel.downloadUrl ? `- **Download:** ${rel.downloadUrl}` : null,
        '',
        '### Changes'
      );
      const items = Array.isArray(rel.changelog) && rel.changelog.length > 0
        ? rel.changelog
        : meta.upcomingChangelog || [];
      for (const item of items) {
        blocks.push(`- ${item}`);
      }
      blocks.push('');
    }
  }

  return [
    CHANGELOG_START,
    ...blocks.filter((line) => line !== null),
    CHANGELOG_END,
  ].join('\n');
}

export function renderReleaseNotes(entry, meta, customNotes = '') {
  const customLines = String(customNotes || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const changelogItems =
    customLines.length > 0
      ? customLines
      : Array.isArray(entry.changelog) && entry.changelog.length > 0
        ? entry.changelog
        : meta.upcomingChangelog || [];

  const lines = [
    `# PARENTAL ACCESS (${meta.initials}) — ${entry.tag}`,
    '',
    'Official Android release of **PARENTAL ACCESS**, the real-time family protection and Android device management platform.',
    '',
    '## Release Metadata',
    '',
    `- **Version:** \`${entry.tag}\` (\`versionCode ${entry.versionCode}\`)`,
    `- **Release Date:** ${entry.releaseDate}`,
    `- **Build Date (UTC):** \`${entry.buildDate}\``,
    `- **APK Asset:** \`${entry.apkFileName}\``,
    `- **APK File Size:** ${entry.apkSizeFormatted} (${entry.apkSizeBytes.toLocaleString('en-US')} bytes)`,
    `- **Android Compatibility:** ${meta.androidCompatibility}`,
    `- **Signing:** ${entry.signed ? 'Signed Release APK' : 'Unsigned Build (configure keystore secrets for signed distribution)'}`,
    entry.apkSha256 ? `- **SHA-256:** \`${entry.apkSha256}\`` : null,
    '',
    "## What's Included",
    '',
    ...changelogItems.map((item) => (item.startsWith('- ') ? item : `- ${item}`)),
    '',
    '## How to Install on Android',
    '',
    `1. Download **\`${entry.apkFileName}\`** from the **Assets** section below.`,
    '2. Wait for the APK download to finish on your Android device.',
    '3. Open the downloaded `.apk` file from your browser notifications or **Files** app.',
    '4. If prompted by Android, allow **Install unknown apps** for your browser or file manager.',
    '5. Follow the Android installer prompts to complete installation.',
    '6. Review and grant only the required permissions (Notifications, Usage Access, Device Admin as needed).',
    '7. Open **PARENTAL ACCESS** and sign in or pair your device.',
  ];

  return lines.filter((line) => line !== null).join('\n') + '\n';
}

export function replaceBetweenMarkers(content, startMarker, endMarker, replacement) {
  const startIdx = content.indexOf(startMarker);
  const endIdx = content.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error(`Missing or invalid markers: ${startMarker} ... ${endMarker}`);
  }
  return (
    content.slice(0, startIdx) +
    replacement +
    content.slice(endIdx + endMarker.length)
  );
}

export function syncMarkdownFiles({ rootDir = ROOT_DIR, meta }) {
  const readmePath = path.join(rootDir, 'README.md');
  const changelogPath = path.join(rootDir, 'CHANGELOG.md');

  if (fs.existsSync(readmePath)) {
    let readme = fs.readFileSync(readmePath, 'utf8');
    readme = replaceBetweenMarkers(readme, DOWNLOAD_START, DOWNLOAD_END, renderDownloadSection(meta));
    readme = replaceBetweenMarkers(readme, HISTORY_START, HISTORY_END, renderVersionHistorySection(meta));
    fs.writeFileSync(readmePath, readme, 'utf8');
  }

  if (fs.existsSync(changelogPath)) {
    let changelog = fs.readFileSync(changelogPath, 'utf8');
    changelog = replaceBetweenMarkers(changelog, CHANGELOG_START, CHANGELOG_END, renderChangelogFile(meta));
    fs.writeFileSync(changelogPath, changelog, 'utf8');
  }
}

/**
 * @param {object} options
 * @param {string} [options.rootDir]
 * @param {string} options.versionInput
 * @param {number} [options.versionCodeOverride]
 * @param {string} options.repository
 * @param {string} options.apkFileName
 * @param {number} options.apkSizeBytes
 * @param {string | null} [options.apkSha256]
 * @param {boolean} [options.signed]
 * @param {string} [options.buildDate]
 * @param {string} [options.releaseDate]
 * @param {boolean} [options.prerelease]
 * @param {string} [options.customNotes]
 * @param {boolean} [options.syncGradle]
 * @param {boolean} [options.persist]
 */
export function applyPublishedRelease({
  rootDir = ROOT_DIR,
  versionInput,
  versionCodeOverride = undefined,
  repository,
  apkFileName,
  apkSizeBytes,
  apkSha256 = null,
  signed = false,
  buildDate = new Date().toISOString(),
  releaseDate = new Date().toISOString().slice(0, 10),
  prerelease = false,
  customNotes = '',
  syncGradle = false,
  persist = true,
}) {
  const versionPath = path.join(rootDir, 'version.json');
  const current = JSON.parse(fs.readFileSync(versionPath, 'utf8'));
  const parsed = parseSemver(versionInput);

  if (!repository || !String(repository).includes('/')) {
    throw new Error('A valid GitHub repository ("owner/repo") is required to publish release metadata.');
  }
  if (!apkFileName || !Number.isFinite(Number(apkSizeBytes)) || Number(apkSizeBytes) <= 0) {
    throw new Error('A verified APK filename and positive file size in bytes are required.');
  }

  const numericBytes = Number(apkSizeBytes);
  const apkSizeFormatted = formatBytes(numericBytes);
  const existingEntry = (current.releases || []).find((r) => r.tag === parsed.tag);
  const versionCode =
    versionCodeOverride && Number(versionCodeOverride) > 0
      ? Number(versionCodeOverride)
      : existingEntry
        ? existingEntry.versionCode
        : computeVersionCode(parsed, current.versionCode || 0);

  const downloadUrl = `https://github.com/${repository}/releases/download/${parsed.tag}/${apkFileName}`;
  const releasePageUrl = `https://github.com/${repository}/releases/tag/${parsed.tag}`;

  const customItems = String(customNotes || '')
    .split('\n')
    .map((line) => line.replace(/^[-*]\s*/, '').trim())
    .filter(Boolean);

  const changelogItems =
    customItems.length > 0
      ? customItems
      : existingEntry?.changelog || current.upcomingChangelog || [];

  const releaseEntry = {
    version: parsed.version,
    tag: parsed.tag,
    versionCode,
    prerelease: Boolean(prerelease || parsed.isPrerelease),
    releaseDate,
    buildDate,
    apkFileName,
    apkSizeBytes: numericBytes,
    apkSizeFormatted,
    apkSha256,
    signed: Boolean(signed),
    downloadUrl,
    releasePageUrl,
    changelog: changelogItems,
  };

  const filteredReleases = (current.releases || []).filter((r) => r.tag !== parsed.tag);
  const nextMeta = {
    ...current,
    version: parsed.version,
    tag: parsed.tag,
    versionCode,
    releaseStatus: 'published',
    releaseDate,
    buildDate,
    repository,
    apkFileName,
    apkSizeBytes: numericBytes,
    apkSizeFormatted,
    apkSha256,
    signed: Boolean(signed),
    downloadUrl,
    releasePageUrl,
    releases: [releaseEntry, ...filteredReleases],
  };

  if (persist) {
    fs.writeFileSync(versionPath, JSON.stringify(nextMeta, null, 2) + '\n', 'utf8');
    syncMarkdownFiles({ rootDir, meta: nextMeta });

    if (syncGradle) {
      const gradlePath = path.join(rootDir, 'android', 'app', 'build.gradle.kts');
      if (fs.existsSync(gradlePath)) {
        let gradle = fs.readFileSync(gradlePath, 'utf8');
        gradle = gradle.replace(
          /versionCode\s*=\s*[^\n]+/,
          `versionCode = System.getenv("ANDROID_VERSION_CODE")?.toIntOrNull() ?: ${versionCode}`
        );
        gradle = gradle.replace(
          /versionName\s*=\s*[^\n]+/,
          `versionName = System.getenv("ANDROID_VERSION_NAME")?.takeIf { it.isNotBlank() } ?: "${parsed.version}"`
        );
        fs.writeFileSync(gradlePath, gradle, 'utf8');
      }
    }
  }

  return {
    meta: nextMeta,
    entry: releaseEntry,
    releaseNotes: renderReleaseNotes(releaseEntry, nextMeta, customNotes),
  };
}

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      args[key] = true;
    } else {
      args[key] = next;
      i++;
    }
  }
  return args;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const args = parseCliArgs(process.argv.slice(2));
  const rootDir = args['root-dir'] ? path.resolve(String(args['root-dir'])) : ROOT_DIR;
  const versionPath = path.join(rootDir, 'version.json');

  if (args.check) {
    const meta = JSON.parse(fs.readFileSync(versionPath, 'utf8'));
    const readme = fs.readFileSync(path.join(rootDir, 'README.md'), 'utf8');
    const expectedDownload = renderDownloadSection(meta);
    const expectedHistory = renderVersionHistorySection(meta);
    if (!readme.includes(expectedDownload)) {
      throw new Error('README.md download section is out of sync with version.json.');
    }
    if (!readme.includes(expectedHistory)) {
      throw new Error('README.md version history section is out of sync with version.json.');
    }
    if (!isOfficialReleasePublished(meta) && readme.includes('/releases/download/')) {
      throw new Error('README.md must not include a download link before a release is published.');
    }
    console.log('Release metadata and README download section verified.');
    process.exit(0);
  }

  if (args['sync-readme']) {
    const meta = JSON.parse(fs.readFileSync(versionPath, 'utf8'));
    syncMarkdownFiles({ rootDir, meta });
    console.log('Synchronized README.md and CHANGELOG.md from version.json.');
    process.exit(0);
  }

  if (args['parse-version']) {
    const meta = JSON.parse(fs.readFileSync(versionPath, 'utf8'));
    const parsed = parseSemver(args['parse-version']);
    const versionCode = computeVersionCode(parsed, meta.versionCode || 0);
    console.log(JSON.stringify({ ...parsed, versionCode }));
    process.exit(0);
  }

  if (args['set-release']) {
    const result = applyPublishedRelease({
      rootDir,
      versionInput: args.version,
      versionCodeOverride: args['version-code'] ? Number(args['version-code']) : undefined,
      repository: args.repo,
      apkFileName: args['apk-name'],
      apkSizeBytes: Number(args['apk-bytes']),
      apkSha256: args.sha256 ? String(args.sha256) : null,
      signed: String(args.signed) === 'true',
      buildDate: args['build-date'] ? String(args['build-date']) : new Date().toISOString(),
      releaseDate: args['release-date'] ? String(args['release-date']) : new Date().toISOString().slice(0, 10),
      prerelease: String(args.prerelease) === 'true',
      customNotes: args['notes-file'] && fs.existsSync(String(args['notes-file']))
        ? fs.readFileSync(String(args['notes-file']), 'utf8')
        : String(args.notes || ''),
      syncGradle: Boolean(args['sync-gradle']),
      persist: !Boolean(args['dry-run']),
    });

    if (args['write-notes']) {
      fs.writeFileSync(String(args['write-notes']), result.releaseNotes, 'utf8');
    }
    if (args['write-meta']) {
      fs.writeFileSync(String(args['write-meta']), JSON.stringify(result.meta, null, 2) + '\n', 'utf8');
    }
    console.log(
      `Release metadata generated for ${result.entry.tag} (${result.entry.apkFileName}, ${result.entry.apkSizeFormatted}).`
    );
    process.exit(0);
  }

  console.error('Usage: node scripts/update-release-metadata.mjs [--check | --sync-readme | --parse-version <ver> | --set-release ...]');
  process.exit(1);
}
