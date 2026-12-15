/* global console, process */
// Keep private commands in the shared package manifest without requiring their files in a snapshot.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const args = process.argv.slice(2);
const mockups = args[0] === '--mockups';
if (mockups) args.shift();
const script = args.shift();
if (script === 'scripts/check-public-snapshot-paths.mjs' && args[0] === '--if-private') {
  args.shift();
  // Only the hook and schema check are shared. Never silently skip a partially missing gate.
  if (
    !existsSync(script) &&
    !existsSync('scripts/public-snapshot-paths.json') &&
    !existsSync('scripts/release-preflight.mjs')
  ) {
    process.exit(0);
  }
}
if (!existsSync(script) || (mockups && !existsSync('knowledge-base/01-working/mockups'))) {
  console.error(
    `${process.env.npm_lifecycle_event || script} is not available in the public snapshot.`
  );
  process.exit(1);
}
const result = spawnSync(process.execPath, [script, ...args], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
