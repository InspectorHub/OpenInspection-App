// The iOS tooling entry point (`npm run ios`), dispatching on its first argument:
//
//   npm run ios -- sync-version        write the iOS version from package.json (--check to verify)
//   npm run ios -- release-preflight   fail fast when the iOS release environment is incomplete
//
// Arguments after the target are forwarded to the tool. The release workflow still calls
// the underlying scripts directly with node: the preflight must run before `npm ci`, and
// the version sync runs inside a shell block that also computes the build number.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(import.meta.dirname, '..');

export const IOS_TARGETS = {
  'sync-version': 'scripts/sync-ios-version.mjs',
  'release-preflight': 'scripts/ios-release-preflight.mjs',
};

/** The argv to run for a target, or null for an unknown target.
 * @param {string} target
 * @param {string[]} [rest]
 * @returns {string[] | null}
 */
export function iosPlan(target, rest = []) {
  const script = IOS_TARGETS[target];
  if (script === undefined) return null;
  return [process.execPath, resolve(ROOT, script), ...rest];
}

const USAGE = `Usage: npm run ios -- <target> [tool arguments]
Targets: ${Object.keys(IOS_TARGETS).join(', ')}`;

function main(argv) {
  const [first, ...rest] = argv;
  if (first === '--help' || first === '-h') {
    console.log(USAGE);
    return 0;
  }
  const plan = first === undefined ? null : iosPlan(first, rest);
  if (plan === null) {
    console.error(first === undefined ? `ios: a target is required\n${USAGE}` : `ios: unknown target '${first}'\n${USAGE}`);
    return 2;
  }
  const run = spawnSync(plan[0], plan.slice(1), { cwd: ROOT, stdio: 'inherit' });
  if (run.error) {
    console.error(`ios: could not run ${plan[1]}: ${run.error.message}`);
    return 1;
  }
  return run.status ?? 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exit(main(process.argv.slice(2)));
}
