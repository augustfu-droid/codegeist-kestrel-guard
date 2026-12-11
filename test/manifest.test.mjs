import test from 'node:test';
import assert from 'node:assert/strict';
import { validateForgeManifest } from './validate-manifest.mjs';

test('14. Official @forge/manifest FullValidationProcessor validates manifest.yml with 0 errors', async () => {
  const result = await validateForgeManifest();
  assert.equal(
    result.errors?.length || 0,
    0,
    `Manifest validation errors: ${JSON.stringify(result.errors, null, 2)}`
  );
  assert.equal(result.success, true);
});
