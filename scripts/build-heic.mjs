// The Windows HEIC helper build entry point (`npm run build:heic`), dispatching on its
// first argument:
//
//   npm run build:heic           build the packaged helper (scripts/build-heic-helper.ps1)
//   npm run build:heic -- e2e    build the end-to-end test helper (scripts/build-e2e-heic-helper.ps1)
//
// Arguments after the target are forwarded to the PowerShell script. This is separate
// from `npm run build` (scripts/build.mjs) because it is a Windows-only native build;
// the JavaScript builds dispatch there.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(import.meta.dirname, '..');

export const HEIC_TARGETS = { helper: 'scripts/build-heic-helper.ps1', e2e: 'scripts/build-e2e-heic-helper.ps1' };

/** The argv to run for a target, or null for an unknown target.
 * @param {string} target
 * @param {string[]} [rest]
 * @returns {string[] | null}
 */
export function heicPlan(target, rest = []) {
  const script = HEIC_TARGETS[target];
  if (script === undefined) return null;
  return ['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', resolve(ROOT, script), ...rest];
}

const USAGE = `Usage: npm run build:heic [-- <target>] [script arguments]
Targets: ${Object.keys(HEIC_TARGETS).join(', ')} (default: helper)`;

function main(argv) {
  const [first, ...rest] = argv;
  if (first === '--help' || first === '-h') {
    console.log(USAGE);
    return 0;
  }
  const target = first === undefined ? 'helper' : first;
  const plan = heicPlan(target, rest);
  if (plan === null) {
    console.error(`build:heic: unknown target '${target}'\n${USAGE}`);
    return 2;
  }
  const run = spawnSync(plan[0], plan.slice(1), { cwd: ROOT, stdio: 'inherit' });
  if (run.error) {
    console.error(`build:heic: could not run powershell: ${run.error.message} (the HEIC helper builds on Windows only)`);
    return 1;
  }
  return run.status ?? 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exit(main(process.argv.slice(2)));
}
