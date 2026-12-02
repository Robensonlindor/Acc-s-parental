import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Verifies that all 15 collections from firebase-blueprint.json are covered in firestore.rules
 * and validates structural invariants against the Dirty Dozen security spec.
 */
test('Firestore rules enforce blueprint parity and Eight Pillars constraints across all 15 collections', () => {
  const blueprint = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf8')) as {
    firestore: Record<string, unknown>;
  };
  const rulesPath = fs.existsSync(path.resolve(process.cwd(), 'firestore.rules'))
    ? path.resolve(process.cwd(), 'firestore.rules')
    : path.resolve(process.cwd(), 'DRAFT_firestore.rules');
  const rules = fs.readFileSync(rulesPath, 'utf8');

  const collections = Object.keys(blueprint.firestore);
  assert.equal(collections.length, 15, `Expected 15 collections in blueprint, found ${collections.length}`);

  // Verify default deny catch-all exists
  assert.match(rules, /match \/\s*\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);

  // Verify every collection path in firebase-blueprint.json has an explicit match block
  for (const collectionPath of collections) {
    const colName = collectionPath.split('/')[1];
    assert.ok(rules.includes(`match /${colName}/`), `Missing match block for collection: ${colName}`);
  }

  // Verify email_verified requirement and no blanket list reads
  assert.ok(rules.includes('request.auth.token.email_verified == true'));
  assert.ok(!rules.includes('allow list: if isSignedIn();'));
  assert.ok(rules.includes('allow update, delete: if false;'));

  // Verify new collections and user preference allowlist fields
  assert.ok(rules.includes('isValidAuthorizedGuardian'));
  assert.ok(rules.includes('isValidEmailSettings'));
  assert.ok(rules.includes('isValidEmailDeliveryLog'));
  assert.ok(rules.includes("'languagePreference'"));
  assert.ok(rules.includes("'privacyRetentionDays'"));
  assert.ok(rules.includes("'pairingUrl'"));
  assert.ok(rules.includes("'telemetryReported'"));
  assert.ok(rules.includes("'endReason'"));
});
