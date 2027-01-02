import { describe, expect, it } from 'vitest';
import { BUILD_TARGETS, buildPlan } from './build.mjs';
import { HEIC_TARGETS, heicPlan } from './build-heic.mjs';
import { CHECK_TARGETS, checkPlan } from './check.mjs';
import { IOS_TARGETS, iosPlan } from './ios.mjs';

/** The last path segment of each argv entry, so assertions do not depend on the checkout location. */
const tails = (argv: string[]): string[] => argv.map((a) => a.split(/[\\/]/).at(-1) ?? a);

describe('build dispatcher (npm run build)', () => {
  it('web type-checks, then builds with Vite, forwarding extra arguments to Vite', () => {
    const plan = buildPlan('web', ['--base', '/app/'])!;
    expect(plan).toHaveLength(2);
    expect(tails(plan[0]!.argv)).toEqual([tails([process.execPath])[0], 'tsc', '--noEmit']);
    expect(tails(plan[1]!.argv.slice(0, 2))).toEqual([tails([process.execPath])[0], 'vite.js']);
    expect(plan[1]!.argv.slice(2)).toEqual(['build', '--base', '/app/']);
    expect(plan[1]!.env).toBeUndefined();
  });

  it('dev builds in development mode with NODE_ENV=development', () => {
    const plan = buildPlan('dev')!;
    expect(tails(plan[1]!.argv)).toEqual([tails([process.execPath])[0], 'vite.js', 'build', '--mode', 'development']);
    expect(plan[1]!.env).toEqual({ NODE_ENV: 'development' });
  });

  it('electron builds the main/preload bundles, then the renderer with its own config', () => {
    const plan = buildPlan('electron')!;
    expect(tails(plan[0]!.argv)).toEqual([tails([process.execPath])[0], 'build-electron.mjs']);
    expect(tails(plan[1]!.argv)).toEqual([tails([process.execPath])[0], 'vite.js', 'build', '-c', 'vite.electron.config.ts']);
  });

  it('electron-renderer and icons run only their own step', () => {
    expect(buildPlan('electron-renderer')).toHaveLength(1);
    expect(tails(buildPlan('icons')![0]!.argv)).toEqual([tails([process.execPath])[0], 'build-icons.mjs']);
  });

  it('every advertised target has a plan and an unknown target has none', () => {
    for (const target of BUILD_TARGETS) expect(buildPlan(target), target).not.toBeNull();
    expect(buildPlan('android')).toBeNull();
    expect(buildPlan('')).toBeNull();
  });
});

describe('HEIC helper dispatcher (npm run build:heic)', () => {
  it('helper and e2e run their PowerShell scripts, forwarding extra arguments', () => {
    expect(tails(heicPlan('helper')!)).toEqual(['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'build-heic-helper.ps1']);
    expect(tails(heicPlan('e2e', ['-Force'])!)).toEqual(['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'build-e2e-heic-helper.ps1', '-Force']);
  });

  it('every advertised target has a plan and an unknown target has none', () => {
    for (const target of Object.keys(HEIC_TARGETS)) expect(heicPlan(target), target).not.toBeNull();
    expect(heicPlan('renderer')).toBeNull();
  });
});

describe('check dispatcher (npm run check)', () => {
  it('each target runs its check script, forwarding extra arguments', () => {
    expect(tails(checkPlan('bundle')!)).toEqual([tails([process.execPath])[0], 'check-release-bundle.mjs']);
    expect(tails(checkPlan('electron-bundle')!)).toEqual([tails([process.execPath])[0], 'check-electron-bundle.mjs']);
    const pkg = checkPlan('electron-package', ['C:\\temp\\oi-1.0.0'])!;
    expect(tails(pkg.slice(0, 2))).toEqual([tails([process.execPath])[0], 'check-electron-package.mjs']);
    expect(pkg.slice(2)).toEqual(['C:\\temp\\oi-1.0.0']);
  });

  it('every advertised target has a plan and an unknown target has none', () => {
    for (const target of Object.keys(CHECK_TARGETS)) expect(checkPlan(target), target).not.toBeNull();
    expect(checkPlan('all')).toBeNull();
  });
});

describe('iOS dispatcher (npm run ios)', () => {
  it('each target runs its tool, forwarding extra arguments', () => {
    expect(tails(iosPlan('sync-version', ['--check'])!)).toEqual([tails([process.execPath])[0], 'sync-ios-version.mjs', '--check']);
    expect(tails(iosPlan('release-preflight')!)).toEqual([tails([process.execPath])[0], 'ios-release-preflight.mjs']);
  });

  it('every advertised target has a plan and an unknown target has none', () => {
    for (const target of Object.keys(IOS_TARGETS)) expect(iosPlan(target), target).not.toBeNull();
    expect(iosPlan('archive')).toBeNull();
  });
});
