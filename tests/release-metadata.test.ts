import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  applyPublishedRelease,
  computeVersionCode,
  formatBytes,
  isOfficialReleasePublished,
  parseSemver,
  renderDownloadSection,
  renderVersionHistorySection,
  syncMarkdownFiles,
} from '../scripts/update-release-metadata.mjs';

test('parseSemver and computeVersionCode follow semantic versioning rules', () => {
  const v100 = parseSemver('v1.0.0');
  assert.equal(v100.version, '1.0.0');
  assert.equal(v100.tag, 'v1.0.0');
  assert.equal(v100.isPrerelease, false);
  assert.equal(computeVersionCode(v100, 0), 1);

  const v101 = parseSemver('1.0.1');
  assert.equal(v101.tag, 'v1.0.1');
  assert.equal(computeVersionCode(v101, 1), 10001);

  const v110 = parseSemver('v1.1.0-beta.1');
  assert.equal(v110.version, '1.1.0-beta.1');
  assert.equal(v110.isPrerelease, true);
  assert.ok(computeVersionCode(v110, 10001) >= 10100);

  assert.throws(() => parseSemver('invalid-version'), /Invalid semantic version/);
});

test('unpublished repository state renders COMING SOON notice and zero invented download URLs', () => {
  const versionMeta = JSON.parse(fs.readFileSync(path.resolve('version.json'), 'utf8'));
  const readme = fs.readFileSync(path.resolve('README.md'), 'utf8');

  assert.equal(isOfficialReleasePublished(versionMeta), false);
  assert.ok(
    readme.includes('COMING SOON – THE FIRST OFFICIAL APK RELEASE IS BEING PREPARED.'),
    'README must display the exact coming-soon banner when no official release exists'
  );
  assert.equal(
    readme.includes('/releases/download/'),
    false,
    'README must never contain an invented or broken APK download URL before a release is published'
  );
  assert.ok(readme.includes('DOWNLOAD PARENTAL ACCESS'));
  assert.ok(readme.includes('View All Releases'));
  assert.ok(readme.includes('Installation Guide'));
  assert.ok(readme.includes('Source Code'));
});

test('applyPublishedRelease updates README.md, version.json, CHANGELOG.md, and build.gradle.kts with real GitHub Release URL', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-release-test-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'android', 'app'), { recursive: true });
    fs.copyFileSync(path.resolve('version.json'), path.join(tmpDir, 'version.json'));
    fs.copyFileSync(path.resolve('README.md'), path.join(tmpDir, 'README.md'));
    fs.copyFileSync(path.resolve('CHANGELOG.md'), path.join(tmpDir, 'CHANGELOG.md'));
    fs.copyFileSync(
      path.resolve('android', 'app', 'build.gradle.kts'),
      path.join(tmpDir, 'android', 'app', 'build.gradle.kts')
    );

    const result = applyPublishedRelease({
      rootDir: tmpDir,
      versionInput: 'v1.0.1',
      repository: 'acme/parental-access',
      apkFileName: 'parental-access-v1.0.1.apk',
      apkSizeBytes: 15_728_640,
      apkSha256: 'abc123def456',
      signed: true,
      buildDate: '2026-12-02T09:00:00Z',
      releaseDate: '2026-12-02',
      customNotes: 'Verified signed APK build\nImproved WebRTC pairing speed',
      syncGradle: true,
      persist: true,
    });

    assert.equal(result.entry.tag, 'v1.0.1');
    assert.equal(result.entry.versionCode, 10001);
    assert.equal(formatBytes(15_728_640), '15.00 MB');
    assert.equal(
      result.entry.downloadUrl,
      'https://github.com/acme/parental-access/releases/download/v1.0.1/parental-access-v1.0.1.apk'
    );

    const updatedReadme = fs.readFileSync(path.join(tmpDir, 'README.md'), 'utf8');
    assert.ok(updatedReadme.includes('DOWNLOAD PARENTAL ACCESS APK'));
    assert.ok(
      updatedReadme.includes(
        'https://github.com/acme/parental-access/releases/download/v1.0.1/parental-access-v1.0.1.apk'
      )
    );
    assert.ok(updatedReadme.includes('15.00 MB'));
    assert.ok(updatedReadme.includes('2026-12-02'));
    assert.equal(
      updatedReadme.includes('COMING SOON – THE FIRST OFFICIAL APK RELEASE IS BEING PREPARED.'),
      false
    );

    const updatedChangelog = fs.readFileSync(path.join(tmpDir, 'CHANGELOG.md'), 'utf8');
    assert.ok(updatedChangelog.includes('## [v1.0.1] — 2026-12-02'));
    assert.ok(updatedChangelog.includes('Improved WebRTC pairing speed'));

    const updatedGradle = fs.readFileSync(
      path.join(tmpDir, 'android', 'app', 'build.gradle.kts'),
      'utf8'
    );
    assert.ok(updatedGradle.includes('?: 10001'));
    assert.ok(updatedGradle.includes('?: "1.0.1"'));

    const updatedMeta = JSON.parse(fs.readFileSync(path.join(tmpDir, 'version.json'), 'utf8'));
    assert.equal(isOfficialReleasePublished(updatedMeta), true);
    assert.ok(renderDownloadSection(updatedMeta).includes('DOWNLOAD PARENTAL ACCESS APK'));
    assert.ok(renderVersionHistorySection(updatedMeta).includes('v1.0.1'));

    syncMarkdownFiles({ rootDir: tmpDir, meta: updatedMeta });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
