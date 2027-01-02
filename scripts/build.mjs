// The one build entry point (`npm run build`), dispatching on its first argument:
//
//   npm run build                      type-check, then build the web client (production)
//   npm run build -- dev               type-check, then build the web client in development mode
//   npm run build -- electron          build the Electron main/preload bundles, then the Electron renderer
//   npm run build -- electron-renderer build only the Electron renderer
//   npm run build -- icons             regenerate the app icons from branding/inspectorhub-mark.svg
//
// Arguments after the target are forwarded to the underlying tool: Vite for the web and
// renderer builds, scripts/build-icons.mjs for icons. With no target, arguments starting
// with `-` are forwarded to the production web build, as they were when `build` was a
// plain `tsc && vite build` command. The Windows HEIC helper has its own entry point,
// `npm run build:heic` (scripts/build-heic.mjs), because it is a PowerShell native build.
//
// Tools are run through their Node entry points rather than nested `npm run` or the
// node_modules/.bin shims, so the same command works on Windows without a shell.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(import.meta.dirname, '..');
const TSC = resolve(ROOT, 'node_modules/typescript/bin/tsc');
const VITE = resolve(ROOT, 'node_modules/vite/bin/vite.js');

export const BUILD_TARGETS = ['web', 'dev', 'electron', 'electron-renderer', 'icons'];

/**
 * The steps for a target: argv arrays to run in order, each optionally carrying extra
 * environment. Returns null for an unknown target.
 * @param {string} target
 * @param {string[]} [rest]
 * @returns {Array<{ argv: string[], env?: Record<string, string> }> | null}
 */
export function buildPlan(target, rest = []) {
  const typecheck = [process.execPath, TSC, '--noEmit'];
  switch (target) {
    case 'web':
      return [{ argv: typecheck }, { argv: [process.execPath, VITE, 'build', ...rest] }];
    case 'dev':
      return [
        { argv: typecheck },
        { argv: [process.execPath, VITE, 'build', '--mode', 'development', ...rest], env: { NODE_ENV: 'development' } },
      ];
    case 'electron':
      return [
        { argv: [process.execPath, resolve(ROOT, 'scripts/build-electron.mjs')] },
        { argv: [process.execPath, VITE, 'build', '-c', 'vite.electron.config.ts', ...rest] },
      ];
    case 'electron-renderer':
      return [{ argv: [process.execPath, VITE, 'build', '-c', 'vite.electron.config.ts', ...rest] }];
    case 'icons':
      return [{ argv: [process.execPath, resolve(ROOT, 'scripts/build-icons.mjs'), ...rest] }];
    default:
      return null;
  }
}

const USAGE = `Usage: npm run build [-- <target>] [tool arguments]
Targets: ${BUILD_TARGETS.join(', ')} (default: web)`;

function main(argv) {
  const [first, ...rest] = argv;
  if (first === '--help' || first === '-h') {
    console.log(USAGE);
    return 0;
  }
  // No target, or only tool flags: the production web build, forwarding the flags to Vite.
  const target = first === undefined || first.startsWith('-') ? 'web' : first;
  const args = target === 'web' && first !== 'web' ? argv : rest;
  const plan = buildPlan(target, args);
  if (plan === null) {
    console.error(`build: unknown target '${target}'\n${USAGE}`);
    return 2;
  }
  for (const step of plan) {
    const run = spawnSync(step.argv[0], step.argv.slice(1), {
      cwd: ROOT,
      stdio: 'inherit',
      env: { ...process.env, ...step.env },
    });
    if (run.error) {
      console.error(`build: could not run ${step.argv[1] ?? step.argv[0]}: ${run.error.message}`);
      return 1;
    }
    if (run.status !== 0) return run.status ?? 1;
  }
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exit(main(process.argv.slice(2)));
}
