import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { FullValidationProcessor } = require('@forge/manifest');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

export async function validateForgeManifest() {
  const processor = new FullValidationProcessor({}, true);
  const manifestPath = path.join(ROOT, 'manifest.yml');
  return processor.process(manifestPath);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await validateForgeManifest();
  if (result.success && (!result.errors || result.errors.length === 0)) {
    console.log('Forge manifest.yml validation PASSED (0 errors).');
    process.exit(0);
  } else {
    console.error('Forge manifest.yml validation FAILED:');
    console.error(JSON.stringify(result.errors, null, 2));
    process.exit(1);
  }
}
