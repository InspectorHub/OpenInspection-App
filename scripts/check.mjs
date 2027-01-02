// The bundle/package check entry point (`npm run check`), dispatching on its first
// argument:
//
//   npm run check -- bundle            release web bundle carries no development-only UI
//   npm run check -- electron-bundle   Electron renderer bundle carries no Capacitor code
//   npm run check -- electron-package  packaged Windows output (fuses, helper, installers)
//   npm run check -- lockfile-registry lockfile provenance (official registry + integrity)
//   npm run check -- advisories        dependency advisories at or above high
//   npm run check -- sql-catalog       every SQL statement named and registered (A5)
//
// Arguments after the target are forwarded to the check script, for example
// `npm run check -- electron-package C:\temp\oi-1.0.0` checks another output directory.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(import.meta.dirname, '..');

export const CHECK_TARGETS = {
  bundle: 'scripts/check-release-bundle.mjs',
  'electron-bundle': 'scripts/check-electron-bundle.mjs',
  'electron-package': 'scripts/check-electron-package.mjs',
  'lockfile-registry': 'scripts/check-lockfile-registry.mjs',
  advisories: 'scripts/check-advisories.mjs',
  'sql-catalog': 'scripts/check-sql-catalog.mjs',
};

/** The argv to run for a target, or null for an unknown target.
 * @param {string} target
 * @param {string[]} [rest]
 * @returns {string[] | null}
 */
export function checkPlan(target, rest = []) {
  const script = CHECK_TARGETS[target];
  if (script === undefined) return null;
  return [process.execPath, resolve(ROOT, script), ...rest];
}

const USAGE = `Usage: npm run check -- <target> [check arguments]
Targets: ${Object.keys(CHECK_TARGETS).join(', ')}`;

function main(argv) {
  const [first, ...rest] = argv;
  if (first === '--help' || first === '-h') {
    console.log(USAGE);
    return 0;
  }
  const plan = first === undefined ? null : checkPlan(first, rest);
  if (plan === null) {
    console.error(first === undefined ? `check: a target is required\n${USAGE}` : `check: unknown target '${first}'\n${USAGE}`);
    return 2;
  }
  const run = spawnSync(plan[0], plan.slice(1), { cwd: ROOT, stdio: 'inherit' });
  if (run.error) {
    console.error(`check: could not run ${plan[1]}: ${run.error.message}`);
    return 1;
  }
  return run.status ?? 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exit(main(process.argv.slice(2)));
}
