/**
 * The CI workflow guards: simulator jobs, parallelism, documentation-only
 * and Dependabot states, emulator and golden-flow jobs, checked with the
 * shared checkers in src/test-support/workflow-guards.ts. Release-shaped
 * guards live in src/release-workflows.test.ts.
 */
import { join } from 'node:path';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ROOT,
  Step,
  Job,
  Workflow,
  load,
  ci,
  android,
  ios,
  windows,
  secretsIn,
  allSteps,
  job,
  step,
} from './test-support/workflow-guards';

describe('CI iOS simulator job', () => {
  const sim = ci.wf.jobs['ios-simulator'];
  const runs = (sim?.steps ?? []).map((s) => s.run ?? '');
  const smokeScript = readFileSync(join(ROOT, 'scripts', 'ios-simulator-smoke.sh'), 'utf8');

  it('compiles the iOS project for the simulator on xcode-27 without code signing', () => {
    expect(sim?.['runs-on']).toBe('xcode-27');
    const build = runs.find((r) => r.includes('xcodebuild') && r.includes('iphonesimulator') && !r.includes('-version'));
    expect(build).toBeDefined();
    // Ad-hoc ("-") signing, never a real identity: an UNSIGNED simulator app has no entitlements, so the Keychain refuses
    // the database key (run 41268952771: KeychainWrapperError, the app sat on its could-not-open screen).
    expect(build).toContain('CODE_SIGN_IDENTITY=-');
    expect(build).not.toMatch(/CODE_SIGNING_ALLOWED=NO|PROVISIONING_PROFILE|DEVELOPMENT_TEAM=\S/);
    // control: the sync-only job does not compile
    expect(job(ci.wf, 'ios-sync').steps.some((s) => (s.run ?? '').includes('xcodebuild'))).toBe(false);
  });

  it('references no secret, while the release workflow does (so the assertion can fail)', () => {
    expect(sim).toBeDefined();
    expect(secretsIn(sim)).toEqual([]);
    expect(secretsIn(job(ios.wf, 'testflight')).length).toBeGreaterThan(0);
  });

  it('asserts the Xcode major version before it builds', () => {
    const versionAt = runs.findIndex((r) => r.includes('xcodebuild -version') && /-ge 27|>= ?27/.test(r));
    const buildAt = runs.findIndex((r) => r.includes('iphonesimulator'));
    expect(versionAt).toBeGreaterThanOrEqual(0);
    expect(versionAt).toBeLessThan(buildAt);
  });

  it('runs the smoke script on the built app after the build, and keeps its screenshots for 7 days even when it fails', () => {
    const smokeAt = runs.findIndex((r) => r.includes('scripts/ios-simulator-smoke.sh'));
    // A script committed from Windows is not executable in git (the first CI run failed with 'Permission denied'): call it through bash.
    expect(runs[smokeAt]).toMatch(/^bash scripts\/ios-simulator-smoke\.sh /);
    expect(smokeAt).toBeGreaterThan(runs.findIndex((r) => r.includes('iphonesimulator')));
    const upload = (sim?.steps ?? []).find((s) => s.uses?.startsWith('actions/upload-artifact@'));
    expect(upload?.if).toBe('always()');
    expect(upload?.with?.['retention-days']).toBe(7);
    expect(upload?.uses).toMatch(/@[0-9a-f]{40}\b/);
  });

  it('the smoke script checks what the plan promises: manifest, an iPhone and an iPad, URL routing, backup attribute, screenshots', () => {
    for (const needle of ['plutil -lint', 'PrivacyInfo.xcprivacy', 'iPad', 'simctl openurl', 'com_apple_backup_excludeItem', 'storage open failed', 'nothing was captured', 'simctl-screenshot', 'simctl_screenshot', 'screenshot', 'get_app_container']) {
      expect(smokeScript, needle).toContain(needle);
    }
    // The directories it checks come from the Swift source, not from a second copy.
    expect(smokeScript).toContain('BackupExclusion.swift');
    // A check that cannot fail proves nothing: it must also prove the attribute is absent on an untouched directory.
    expect(smokeScript).toMatch(/control/i);
    expect(smokeScript.startsWith('#!/usr/bin/env bash')).toBe(true);
    expect(smokeScript).toContain('set -Eeuo pipefail');
    // The launch keeps its PTY (block-buffered stdout otherwise), now in the library the script sources.
    const lib = readFileSync(join(ROOT, 'scripts', 'lib', 'ios-simulator.sh'), 'utf8');
    expect(lib).toContain('script -q -F "$OUT/${label}.typescript" xcrun simctl launch --console-pty');
  });
});

describe('CI parallelism keeps full coverage', () => {
  const win = job(ci.wf, 'windows') as Job & { strategy?: { matrix?: { shard?: number[] } } };
  const sim = job(ci.wf, 'ios-simulator') as Job & { strategy?: { matrix?: { device?: string[] } } };
  const shards = win.strategy?.matrix?.shard ?? [];
  const shardArg = (run: string | undefined): { index: string; total: number } | undefined => {
    const m = /--shard=\$\{\{ matrix\.shard \}\}\/(\d+)/.exec(run ?? '');
    return m === null ? undefined : { index: 'matrix.shard', total: Number(m[1]) };
  };

  it('Windows is split into N shards and BOTH the unit tests and the Electron end-to-end tests run the same N (no shard count that leaves a slice untested)', () => {
    expect(shards).toEqual([1, 2, 3]);
    const vitest = win.steps.find((s) => (s.run ?? '').startsWith('npx vitest run'));
    const playwright = win.steps.find((s) => (s.run ?? '').includes('playwright test'));
    expect(shardArg(vitest?.run)?.total).toBe(shards.length);
    expect(shardArg(playwright?.run)?.total).toBe(shards.length);
    // Control: the matrix-less steps elsewhere carry no shard flag, so the check can fail.
    expect(shardArg('npx vitest run')).toBeUndefined();
  });

  it('only the first shard does the once-per-run work (type-check, inventory, helper hash and upload)', () => {
    const once = ['npm run typecheck', 'Record Windows HEIF and HEVC codec inventory', 'Record the helper SHA-256', 'windows-heic-helper'];
    for (const needle of once) {
      const found = win.steps.find((s) => (s.run ?? '') === needle || s.name === needle || s.with?.name === needle);
      expect(found, needle).toBeDefined();
      expect(found?.if, needle).toBe('matrix.shard == 1');
    }
    // Control: the build and the end-to-end run happen on every shard, since each shard runs on its own machine.
    const everywhere = win.steps.filter((s) => (s.run ?? '').includes('npm run build -- electron') || (s.run ?? '').includes('playwright test'));
    expect(everywhere.length).toBeGreaterThanOrEqual(2);
    for (const s of everywhere) expect(s.if).toBeUndefined();
  });

  it('the simulator job runs one device per matrix leg and passes it to the script; artifacts and failure context cannot collide', () => {
    expect(sim.strategy?.matrix?.device).toEqual(['iphone', 'ipad']);
    const smoke = sim.steps.find((s) => (s.run ?? '').includes('ios-simulator-smoke.sh'));
    expect(smoke?.env?.SMOKE_DEVICES).toBe('${{ matrix.device }}');
    const upload = sim.steps.find((s) => s.uses?.startsWith('actions/upload-artifact@'));
    expect(String(upload?.with?.name)).toContain('${{ matrix.device }}');
    const failureUpload = win.steps.find((s) => s.if === 'failure()');
    expect(String(failureUpload?.with?.name)).toContain('${{ matrix.shard }}');
  });

  it('the Swift package cache is keyed on what decides the packages and is pinned to a full SHA', () => {
    const cache = sim.steps.find((s) => s.uses?.startsWith('actions/cache@'));
    expect(cache?.uses).toMatch(/@[0-9a-f]{40}\b/);
    expect(String(cache?.with?.key)).toContain("hashFiles('ios/App/CapApp-SPM/Package.swift', 'package-lock.json')");
    const cacheAt = sim.steps.indexOf(cache as Step);
    const buildAt = sim.steps.findIndex((s) => (s.run ?? '').includes('iphonesimulator'));
    expect(cacheAt).toBeGreaterThanOrEqual(0);
    expect(cacheAt).toBeLessThan(buildAt);
  });
});

describe('documentation-only pull requests still report every required check name', () => {
  // Branch protection requires: verify, ios-sync, ios-simulator (iphone),
  // ios-simulator (ipad), windows (shard 1/3), (2/3) and (3/3), and
  // ios-simulator-published (iphone). A non-matrix job skipped by its `if`
  // still reports under its own name, so verify, ios-sync and
  // ios-simulator-published need no placeholder. A matrix job skipped by its
  // `if` is never expanded and reports only the unexpanded template name, so
  // each required matrix job
  // needs a placeholder with the same name template and matrix, the opposite
  // condition, and nothing heavy to run. If a matrix or a name template ever
  // changes on one side only, the required names stop matching and
  // documentation pull requests become unmergeable again -- this pins the pair.
  type MatrixJob = Job & { name?: string; strategy?: { matrix?: Record<string, unknown[]> } };
  const pairs: [string, string][] = [
    ['ios-simulator', 'ios-simulator-docs-only'],
    ['windows', 'windows-docs-only'],
  ];

  it.each(pairs)('%s and %s mirror name and matrix, with opposite conditions', (heavyId, placeholderId) => {
    const heavy = job(ci.wf, heavyId) as MatrixJob;
    const placeholder = job(ci.wf, placeholderId) as MatrixJob;
    expect(placeholder.name).toBe(heavy.name);
    expect(placeholder.strategy?.matrix).toEqual(heavy.strategy?.matrix);
    expect(heavy.if).toBe("needs.changes.outputs.docs-only != 'true' && needs.changes.outputs.dependabot != 'true'");
    expect(placeholder.if).toBe("needs.changes.outputs.docs-only == 'true'");
    expect(placeholder.needs).toBe('changes');
    // Cheap and inert: an Ubuntu runner, a timeout, one echo step, no action
    // (so no checkout of untested code) and no secret.
    expect(placeholder['runs-on']).toBe('ubuntu-latest');
    expect(typeof placeholder['timeout-minutes']).toBe('number');
    expect(placeholder.steps).toHaveLength(1);
    expect(placeholder.steps[0]?.uses).toBeUndefined();
    expect(placeholder.steps[0]?.run).toMatch(/^echo "Documentation-only change;/);
    expect(secretsIn(placeholder)).toEqual([]);
    // Control: the heavy side really is the expensive job being stood in for.
    expect(heavy['runs-on']).not.toBe('ubuntu-latest');
    expect(heavy.steps.length).toBeGreaterThan(1);
  });

  it('the non-matrix required jobs keep reporting their own name when skipped', () => {
    for (const id of ['verify', 'ios-sync']) {
      const required = job(ci.wf, id) as MatrixJob;
      expect(required.name, id).toBeUndefined();
      expect(required.strategy, id).toBeUndefined();
      expect(required.if, id).toBe("needs.changes.outputs.docs-only != 'true' && needs.changes.outputs.dependabot != 'true'");
    }
  });

  it('ios-simulator-published is required: no continue-on-error, and skipped still reports its name', () => {
    // Required since a deterministic regression hid behind this job's
    // continue-on-error. It is non-matrix, so a documentation-only pull
    // request skips it and the skipped check reports
    // `ios-simulator-published (iphone)` and counts as passing -- no
    // placeholder job, and no deadlock. Adding continue-on-error back, or a
    // matrix, would silently un-require it; this pins both.
    const published = job(ci.wf, 'ios-simulator-published') as MatrixJob & Record<string, unknown>;
    expect(published.name).toBe('ios-simulator-published (iphone)');
    expect(published.strategy).toBeUndefined();
    expect(published['continue-on-error']).toBeUndefined();
    expect(published.if).toBe("needs.changes.outputs.docs-only != 'true' && needs.changes.outputs.dependabot != 'true'");
    expect(published.needs).toBe('changes');
  });
});

describe('dependabot pull requests are held back until a maintainer triggers real CI', () => {
  type MatrixJob = Job & { name?: string; strategy?: { matrix?: Record<string, unknown[]> } };
  const pairs: [string, string][] = [
    ['ios-simulator', 'ios-simulator-dependabot'],
    ['windows', 'windows-dependabot'],
  ];

  it('the changes job holds back only when author and actor are both Dependabot', () => {
    expect(ci.wf.jobs.changes?.outputs?.dependabot).toContain('dependabot');
    const step = ci.wf.jobs.changes?.steps.find((s) => s.id === 'dependabot');
    // Author alone would hold back even a maintainer-triggered run; actor
    // alone would hold back a maintainer's own pull request whenever
    // Dependabot happened to trigger a run on it. Both together mean: a
    // maintainer pushing a commit to the Dependabot branch (or closing and
    // reopening, or Update branch) runs the real jobs, while Dependabot
    // opening or rebasing the pull request re-arms the hold-back. It must
    // stay github.actor, not triggering_actor, or Re-run could clear it.
    expect(step?.env?.PR_AUTHOR).toContain('github.event.pull_request.user.login');
    expect(step?.env?.ACTOR).toBe('${{ github.actor }}');
    expect(step?.run).toContain('[ "$PR_AUTHOR" = "dependabot[bot]" ] && [ "$ACTOR" = "dependabot[bot]" ]');
    expect(JSON.stringify(step?.env)).not.toContain('triggering_actor');
  });

  it.each(pairs)('%s and %s mirror name and matrix, with opposite conditions', (heavyId, placeholderId) => {
    const heavy = job(ci.wf, heavyId) as MatrixJob;
    const placeholder = job(ci.wf, placeholderId) as MatrixJob;
    expect(placeholder.name).toBe(heavy.name);
    expect(placeholder.strategy?.matrix).toEqual(heavy.strategy?.matrix);
    expect(placeholder.if).toBe("needs.changes.outputs.docs-only != 'true' && needs.changes.outputs.dependabot == 'true'");
    expect(placeholder.needs).toBe('changes');
    expect(placeholder['runs-on']).toBe('ubuntu-latest');
    expect(typeof placeholder['timeout-minutes']).toBe('number');
    expect(placeholder.steps).toHaveLength(1);
    expect(placeholder.steps[0]?.uses).toBeUndefined();
    expect(secretsIn(placeholder)).toEqual([]);
    // The placeholder fails on purpose: a manual workflow_dispatch run does
    // not satisfy required checks, so reporting success here would let the
    // pull request merge with no real CI run behind it. The failure message
    // names the way out, with pushing a commit to the branch first (Update
    // branch is not always available), and says Re-run cannot clear it.
    const run = placeholder.steps[0]?.run ?? '';
    expect(run).toMatch(/exit 1\s*$/);
    expect(run).toContain('push a commit to the Dependabot branch');
    expect(run).toContain('Closing and reopening');
    expect(run).toContain('Update branch');
    expect(run).toContain('Re-running this run will not clear the block');
    expect(run).toContain('workflow_dispatch run does not satisfy required checks');
  });

  it('in the held-back state at least one required check fails instead of all reporting skipped', () => {
    // Branch protection's required set. If a required check is added there,
    // add it here too: this test then checks it has a producer in ci.yml and
    // that the held-back Dependabot state still blocks. A non-matrix job
    // skipped by its `if` counts as passing, so a future required check
    // added as a plain skipped job must not silently leave every required
    // name skipped-or-green while the heavy jobs never ran.
    const required = [
      'verify',
      'windows (shard 1/3)',
      'windows (shard 2/3)',
      'windows (shard 3/3)',
      'ios-sync',
      'ios-simulator (iphone)',
      'ios-simulator (ipad)',
      'ios-simulator-published (iphone)',
    ];
    const outputs: Record<string, string> = { 'docs-only': 'false', dependabot: 'true' };
    const conditionHolds = (condition: string | undefined): boolean => {
      if (condition === undefined) return true;
      return condition.split('||').some((orPart) =>
        orPart.split('&&').every((atom) => {
          const match = /^\s*needs\.changes\.outputs\.([\w-]+)\s*(==|!=)\s*'([^']*)'\s*$/.exec(atom);
          if (match === null) throw new Error(`cannot evaluate condition atom: ${atom}`);
          const actual = outputs[match[1] ?? ''];
          return match[2] === '==' ? actual === match[3] : actual !== match[3];
        }),
      );
    };
    const expandedNames = (id: string, j: MatrixJob): string[] => {
      const template = j.name ?? id;
      const matrix = j.strategy?.matrix;
      if (matrix === undefined) return [template];
      return Object.entries(matrix).reduce<string[]>(
        (names, [key, values]) => names.flatMap((name) => values.map((value) => name.replace(`\${{ matrix.${key} }}`, String(value)))),
        [template],
      );
    };
    const outcomes: string[] = [];
    for (const name of required) {
      const producers = Object.entries(ci.wf.jobs).filter(([id, j]) => expandedNames(id, j as MatrixJob).includes(name));
      expect(producers.length, name).toBeGreaterThan(0);
      for (const [, producer] of producers) {
        if (!conditionHolds(producer.if)) outcomes.push('skipped');
        else if (producer.steps.some((s) => /(^|\n)\s*exit 1\b/.test(s.run ?? ''))) outcomes.push('failure');
        else outcomes.push('success');
      }
    }
    expect(outcomes).toContain('failure');
    expect(outcomes.every((outcome) => outcome === 'skipped')).toBe(false);
  });

  it('a documentation-only Dependabot pull request keeps documentation-only semantics', () => {
    // Same as a human documentation-only pull request: the *-docs-only
    // placeholders report green and the Dependabot placeholders stay out.
    for (const [, placeholderId] of pairs) {
      expect(job(ci.wf, placeholderId).if).toContain("needs.changes.outputs.docs-only != 'true'");
    }
  });

  it('the other heavy workflows use the same author-and-actor hold-back', () => {
    const heldBack =
      "github.event_name != 'pull_request' || github.event.pull_request.user.login != 'dependabot[bot]' || github.actor != 'dependabot[bot]'";
    expect(job(load('android-emulator').wf, 'android-emulator').if).toBe(heldBack);
    expect(job(load('visual-baselines').wf, 'visual').if).toBe(heldBack);
    expect(job(load('codeql').wf, 'analyze').if).toBe(heldBack);
  });

  it('the overview comment names all three check-name producers and the dispatch limit', () => {
    expect(ci.text).toContain('*-docs-only');
    expect(ci.text).toContain('*-dependabot');
    expect(ci.text).toContain('does not satisfy required checks');
  });
});

describe('secret scanning is exempt from the Dependabot hold-back', () => {
  const gitleaks = load('gitleaks');
  const scan = job(gitleaks.wf, 'gitleaks');

  it('runs on Dependabot pull requests automatically, with no hold-back condition', () => {
    // Cheap Ubuntu job; secret scanning must not depend on a maintainer
    // remembering to trigger it. The pull_request event scans base..head, so
    // a secret committed and later removed on the branch is still caught.
    expect(scan.if).toBeUndefined();
    expect(gitleaks.text).not.toContain('dependabot[bot]');
    const introduced = step(scan, 'Scan introduced commits');
    expect(introduced.run).toContain('RANGE="${PR_BASE_SHA}..${PR_HEAD_SHA}"');
  });

  it('a manual dispatch scans the merge-base range and fails closed', () => {
    expect(gitleaks.wf.on.workflow_dispatch?.inputs?.base?.default).toBe('main');
    const introduced = step(scan, 'Scan introduced commits');
    expect(introduced.env?.BASE_INPUT).toBe('${{ inputs.base }}');
    expect(introduced.run).toContain('git merge-base "$base_ref" HEAD');
    expect(introduced.run).toContain('RANGE="${merge_base}..HEAD"');
    // Unresolvable base or merge-base is an error, never a silent tree-only
    // scan; only the weekly schedule is tree-only.
    expect(introduced.run).toContain('base ref not found');
    expect(introduced.run).toContain('cannot compute merge-base');
    expect(introduced.run).toContain('Weekly schedule scans the tree only.');
    expect(introduced.run).not.toContain('No introduced-commit range');
  });
});

describe('native logging stays off outside the simulator job', () => {
  const setsLogging = (text: string): boolean => text.includes('OI_NATIVE_LOGGING');

  it('no release workflow can turn Capacitor logging on (it prints plugin calls: secure-store keys and values, callback URLs)', () => {
    for (const [name, workflow] of [['android', android], ['ios', ios], ['windows', windows]] as const) expect(setsLogging(workflow.text), name).toBe(false);
    // Control: the CI file does mention it, so the check can fail.
    expect(setsLogging(ci.text)).toBe(true);
  });

  it('in CI only the simulator job sets it, on the sync step, and the smoke script requires proof that the console is visible', () => {
    for (const [id, j] of Object.entries(ci.wf.jobs)) {
      const setting = j.steps.filter((s) => s.env?.OI_NATIVE_LOGGING !== undefined);
      if (id === 'ios-simulator') {
        expect(setting).toHaveLength(1);
        expect(setting[0]?.run).toBe('npx cap sync ios');
        expect(setting[0]?.env?.OI_NATIVE_LOGGING).toBe('debug');
      } else {
        expect(setting, id).toHaveLength(0);
      }
    }
    expect(readFileSync(join(ROOT, 'scripts', 'ios-simulator-smoke.sh'), 'utf8')).toContain("grep -q 'To Native'");
  });

  it('the smoke script reads the gallery prerequisites from the BUILT app, with a control that must fail', () => {
    const script = readFileSync(join(ROOT, 'scripts', 'ios-simulator-smoke.sh'), 'utf8');
    expect(script).toContain('plutil -extract NSPhotoLibraryAddUsageDescription raw');
    expect(script).toContain('"$APP_PATH/Info.plist"');
    expect(script).toContain('"$APP_PATH/capacitor.config.json"');
    expect(script).toContain('registered_plugin "MediaPlugin"');
    // the control comes first and is expected NOT to be found
    expect(script.indexOf('registered_plugin "NoSuchPluginForTheControl"')).toBeGreaterThan(-1);
    expect(script.indexOf('registered_plugin "NoSuchPluginForTheControl"')).toBeLessThan(script.indexOf('registered_plugin "MediaPlugin"'));
  });

  it('the iOS job makes sure GNU timeout exists before the smoke script runs (macOS has none; the library bounds every simulator call with it)', () => {
    const steps = ci.wf.jobs['ios-simulator']!.steps;
    const smokeAt = steps.findIndex((s) => (s.run ?? '').includes('ios-simulator-smoke.sh'));
    const timeoutAt = steps.findIndex((s) => (s.run ?? '').includes('brew install coreutils'));
    expect(smokeAt).toBeGreaterThan(-1);
    expect(timeoutAt).toBeGreaterThan(-1);
    expect(timeoutAt).toBeLessThan(smokeAt);
    // Only installed when neither name is there already, and the library looks for both names.
    expect(steps[timeoutAt]!.run).toMatch(/command -v timeout \|\| command -v gtimeout \|\| brew install coreutils/);
    // The library tries both names and accepts only a GNU one (on Windows a bare `timeout` can be System32's pause program).
    const library = readFileSync(join(ROOT, 'scripts', 'lib', 'ios-simulator.sh'), 'utf8');
    expect(library).toContain('for candidate in timeout gtimeout');
    expect(library).toMatch(/\*GNU\* \| \*coreutils\*/);
  });

  it('boots and launches through the tested library, and keeps no second, untested copy of those functions in the script', () => {
    // What boot_simulator, simulator_answers, bootstatus_bounded and launch_app DO is checked by running them against a stubbed xcrun
    // (scripts/lib/ios-simulator.test.ts); a text match here could not tell a right implementation from a wrong one with the same words.
    const script = readFileSync(join(ROOT, 'scripts', 'ios-simulator-smoke.sh'), 'utf8');
    const lib = readFileSync(join(ROOT, 'scripts', 'lib', 'ios-simulator.sh'), 'utf8');
    expect(script).toContain('lib/ios-simulator.sh');
    for (const fn of ['app_is_running', 'boot_simulator', 'simulator_answers', 'bootstatus_bounded', 'launch_app']) {
      expect(lib, fn).toMatch(new RegExp(`^${fn}\\(\\) \\{`, 'm'));
      expect(script, fn).not.toMatch(new RegExp(`^${fn}\\(\\) \\{`, 'm'));
    }
    const device = script.slice(script.indexOf('smoke_device() {'));
    expect(device).toContain('boot_simulator "$label" "$udid"');
    expect(device).toContain('launch_app "$label" "$udid"');
    // The checks that the app is STILL running ask for a time window, not a single probe (a slow or stopped probe is not a dead app).
    expect(device).toContain('wait_for_app "$udid"');
    expect(device).not.toMatch(/if ! app_is_running|app_is_running "\$udid" \|\|/);
    // The library is sourced after fail() exists (it calls it) and before smoke_device runs.
    expect(script.indexOf('fail() {')).toBeLessThan(script.indexOf('lib/ios-simulator.sh'));
    expect(script.indexOf('lib/ios-simulator.sh')).toBeLessThan(script.indexOf('smoke_device() {'));
    // The check after the settle time still decides the verdict, with the app's own message.
    expect(script).toContain('seconds after launch');
    // The test that runs them is there and can run (the driver and the library exist next to it).
    expect(readFileSync(join(ROOT, 'scripts', 'lib', 'fixtures', 'ios-simulator-driver.sh'), 'utf8')).toContain('. "$LIB"');
  });
});

describe('Android emulator smoke workflow', () => {
  const emu = load('android-emulator');
  const emuJob = job(emu.wf, 'android-emulator');
  const script = readFileSync(join(ROOT, 'scripts', 'android-emulator-smoke.sh'), 'utf8');

  it('uses no secret, builds only the debug APK, and pins every action to a full commit SHA', () => {
    expect(secretsIn(emu.wf)).toEqual([]);
    expect(emuJob.steps.some((s) => (s.run ?? '').includes('assembleDebug'))).toBe(true);
    expect(emuJob.steps.some((s) => (s.run ?? '').includes('assembleRelease'))).toBe(false);
    for (const s of emuJob.steps) if (s.uses !== undefined) expect(s.uses, s.uses).toMatch(/@[0-9a-f]{40}\b/);
    // Control: the workflow really holds third-party actions, so the pin check had something to fail on.
    expect(emuJob.steps.some((s) => s.uses?.startsWith('reactivecircus/android-emulator-runner@'))).toBe(true);
  });

  it('runs the smoke script on the BUNDLED debug APK it built first, and keeps the evidence for 7 days even when it fails', () => {
    const runner = emuJob.steps.find((s) => s.uses?.startsWith('reactivecircus/android-emulator-runner@'));
    expect(String(runner?.with?.script)).toContain('bash scripts/android-emulator-smoke.sh "$RUNNER_TEMP/apk/app-debug-bundled.apk"');
    // The bundled copy is taken straight after the first Gradle build, before anything is synced for the dev server.
    const names = emuJob.steps.map((s) => s.name ?? '');
    const firstBuild = names.indexOf('Build the debug APK (bundled assets)');
    const keep = names.indexOf('Keep the bundled APK for the launch smoke');
    expect(firstBuild).toBeGreaterThanOrEqual(0);
    expect(keep).toBe(firstBuild + 1);
    expect(emuJob.steps[keep]?.run).toContain('cp android/app/build/outputs/apk/debug/app-debug.apk "$RUNNER_TEMP/apk/app-debug-bundled.apk"');
    const upload = emuJob.steps.find((s) => s.uses?.startsWith('actions/upload-artifact@'));
    expect(upload?.if).toBe('always()');
    expect(upload?.with?.['retention-days']).toBe(7);
  });

  it('reads the UI tree more than once: the first dump can hold only the native shell (run 41295240990: 7 nodes and no text, while the screenshot showed the screen)', () => {
    // The DEFAULT budget stays generous (a test may set fewer, through SMOKE_UI_ATTEMPTS, to keep a whole-script run short), and the loop uses it.
    const budget = /MAX_UI_ATTEMPTS="\$\{SMOKE_UI_ATTEMPTS:-(\d+)\}"/.exec(script);
    expect(Number(budget?.[1])).toBeGreaterThanOrEqual(10);
    expect(script).toContain('until [ "$attempts" -ge "$MAX_UI_ATTEMPTS" ]');
    // The retry sits around the dump itself, and the checks on its result come after it.
    expect(script.indexOf('until [ "$attempts"')).toBeLessThan(script.indexOf('uiautomator dump'));
    expect(script.indexOf('uiautomator dump')).toBeLessThan(script.indexOf('after $attempts attempts'));
  });

  it('the script checks what it claims: the process, the first screen, no could-not-open screen, no crash, and keeps evidence', () => {
    for (const needle of ['set -Eeuo pipefail', 'pidof', 'uiautomator dump', 'Choose your server', 'could not open', 'FATAL EXCEPTION', 'screencap', 'logcat']) {
      expect(script, needle).toContain(needle);
    }
    // A UI tree of some other window would make the screen check meaningless, so the script checks the package first.
    expect(script).toContain('package=\\"$APP_ID\\"');
    expect(script.startsWith('#!/usr/bin/env bash')).toBe(true);
  });

  it('the launch smoke stands alone: its script knows nothing of the dev server, Maestro or the fake engine', () => {
    for (const needle of ['devserver', 'maestro', 'fake-engine', '10.0.2.2', 'OI_EMULATOR_DEV_SERVER']) expect(script.toLowerCase(), needle).not.toContain(needle.toLowerCase());
  });
});

describe('Android emulator golden flow G2 (dev-server build, fake engine, Maestro)', () => {
  const emu = load('android-emulator');
  const emuJob = job(emu.wf, 'android-emulator');
  const golden = readFileSync(join(ROOT, 'scripts', 'android-emulator-golden.sh'), 'utf8');
  const DEV_SERVER = 'http://localhost:5173'; // the emulator's own loopback via adb reverse: a secure context, which crypto.randomUUID needs
  const indexOfStep = (name: string): number => {
    const at = emuJob.steps.findIndex((s) => s.name === name);
    if (at < 0) throw new Error(`no step named ${name}`);
    return at;
  };
  const runnerAt = emuJob.steps.findIndex((s) => s.uses?.startsWith('reactivecircus/android-emulator-runner@'));

  it('only this workflow can point the WebView at a dev server, and only on the second sync; no CI or release workflow mentions the switch', () => {
    const sets = (text: string): boolean => text.includes('OI_EMULATOR_DEV_SERVER');
    for (const [name, workflow] of [['ci', ci], ['android', android], ['ios', ios], ['windows', windows]] as const) expect(sets(workflow.text), name).toBe(false);
    // Control: this workflow does set it, so the check above could have failed.
    expect(sets(emu.text)).toBe(true);
    const setting = emuJob.steps.filter((s) => s.env?.OI_EMULATOR_DEV_SERVER !== undefined);
    expect(setting).toHaveLength(1);
    expect(setting[0]?.env?.OI_EMULATOR_DEV_SERVER).toBe(DEV_SERVER);
    expect(setting[0]?.run).toBe('npx cap sync android');
    expect(Object.keys(emu.wf.env ?? {})).not.toContain('OI_EMULATOR_DEV_SERVER');
    expect(Object.keys(emuJob.env ?? {})).not.toContain('OI_EMULATOR_DEV_SERVER');
    // Order: bundled build and its copy, then the switched sync, then the second build and its copy.
    const order = ['Build the debug APK (bundled assets)', 'Keep the bundled APK for the launch smoke', 'Sync again for the dev-server build (golden flows)', 'Build the debug APK (WebView loads the Vite dev server)', 'Keep the dev-server APK for the golden flows'].map(indexOfStep);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(emuJob.steps[order[2] ?? 0]).toBe(setting[0]);
    // The plain sync before it carries no env at all.
    const plainSync = emuJob.steps.find((s) => s.run === 'npx cap sync android');
    expect(plainSync?.env).toBeUndefined();
    expect(emuJob.steps.indexOf(plainSync as Step)).toBeLessThan(order[0] ?? 0);
    expect(emuJob.steps.some((s) => (s.run ?? '').includes('assembleRelease'))).toBe(false);
  });

  it('starts the fake engine and Vite on loopback before the emulator, allows exactly the dev-server origin, and waits for both', () => {
    const start = emuJob.steps[indexOfStep('Start the fake engine and the Vite dev server on the runner')];
    const run = start?.run ?? '';
    expect(run).toContain(`node e2e/fake-engine/serve.mjs --host 127.0.0.1 --port 8791 --allow-origin ${DEV_SERVER}`);
    expect(run).toContain('npx vite --host 127.0.0.1 --port 5173 --strictPort');
    expect(run).not.toContain('0.0.0.0');
    expect(run).toContain('curl -fsS http://127.0.0.1:8791/api/client/compat');
    expect(run).toContain('curl -fsS http://127.0.0.1:5173/src/main.tsx');
    expect(run).toContain('exit 1');
    expect(indexOfStep('Start the fake engine and the Vite dev server on the runner')).toBeLessThan(runnerAt);
    // The port in the allow-list and the one Vite serves are the one the config switch names.
    expect(new URL(DEV_SERVER).port).toBe('5173');
  });

  it('installs Maestro from a pinned release and refuses it when the checksum does not match, before unpacking', () => {
    expect(emuJob.env?.MAESTRO_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(emuJob.env?.MAESTRO_SHA256).toMatch(/^[0-9a-f]{64}$/);
    const run = emuJob.steps[indexOfStep('Install Maestro (pinned release, checksum verified before it is unpacked)')]?.run ?? '';
    expect(run).toContain('set -eu');
    expect(run).toContain('releases/download/cli-${MAESTRO_VERSION}/maestro.zip');
    expect(run).toContain('--retry 3 --retry-all-errors'); // a 350 MB download over a flaky link
    expect(run).toContain('sha256sum -c -');
    expect(run.indexOf('sha256sum -c -')).toBeLessThan(run.indexOf('unzip'));
    expect(run).not.toMatch(/\|\s*(ba)?sh\b/); // never a downloaded script piped into a shell
    expect(indexOfStep('Install Maestro (pinned release, checksum verified before it is unpacked)')).toBeLessThan(runnerAt);
  });

  it('runs G2 on the dev-server APK after the launch smoke, in the same emulator session, with no guard that could skip it', () => {
    const lines = String(emuJob.steps[runnerAt]?.with?.script).split('\n').map((l) => l.trim()).filter((l) => l !== '');
    // Four lines now: the launch smoke, G2, G3 + G4 and G5 (it was three before G5; each line is one script run, so the count is exact).
    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain('scripts/android-emulator-smoke.sh');
    expect(lines[1]).toBe('bash scripts/android-emulator-golden.sh "$RUNNER_TEMP/apk/app-debug-devserver.apk" http://localhost:8791 "$RUNNER_TEMP/android-smoke/g2"');
    // G3 and G4 follow G2 in the same session, on their own engine (port 8792, the inspection scenario) whose control url the workflow wrote down.
    expect(lines[2]).toBe('bash scripts/android-emulator-offline-photo.sh "$RUNNER_TEMP/apk/app-debug-devserver.apk" http://localhost:8792 "$(cat "$RUNNER_TEMP/android-smoke/g3-control-url")" "$RUNNER_TEMP/android-smoke/g3"');
    // G5 comes last, on its own third engine (port 8793, the published scenario) whose control url the workflow wrote down in its own file.
    expect(lines[3]).toBe('bash scripts/android-emulator-published.sh "$RUNNER_TEMP/apk/app-debug-devserver.apk" http://localhost:8793 "$(cat "$RUNNER_TEMP/android-smoke/g5-control-url")" "$RUNNER_TEMP/android-smoke/g5"');
    expect(lines.at(-1)).toBe(lines[3]);
    // A missing APK must fail the job, never skip a flow.
    for (const line of lines.slice(1)) expect(line).not.toMatch(/\[ !? -f|\|\||if /);
    // The fake engine is reached at the emulator's localhost (adb reverse in the golden script), on the port the workflow started it on.
    const engines = String(emuJob.steps[indexOfStep('Start the fake engine and the Vite dev server on the runner')]?.run);
    expect(engines).toContain('--port 8791');
    expect(engines).toMatch(/--port 8792 --scenario inspection --allow-origin http:\/\/localhost:5173/);
    // The third engine: G5's published report, with its log and control url apart from G3's, and waited for like the others.
    expect(engines).toContain('--port 8793 --scenario published --allow-origin http://localhost:5173 > "$RUNNER_TEMP/android-smoke/fake-engine-g5.log"');
    expect(engines).toContain('curl -fsS http://127.0.0.1:8793/api/client/compat');
    expect(engines).toContain('> "$RUNNER_TEMP/android-smoke/g5-control-url"');
    expect(engines.split('--scenario published')).toHaveLength(2); // exactly one engine runs it
    expect(engines).toContain('> "$RUNNER_TEMP/android-smoke/g3-control-url"'); // G3's own file is still written
    expect(engines).not.toContain('0.0.0.0');
    // The three engines use three different ports (and Vite its own, 5173).
    expect(new Set(engines.match(/--port [0-9]+/g))).toEqual(new Set(['--port 5173', '--port 8791', '--port 8792', '--port 8793']));
    // The step's display name names G5 too.
    expect(String(emuJob.steps[runnerAt]?.name)).toContain('G5');
  });

  it('both emulator scripts deal with a system "isn\'t responding" dialog instead of failing on it', () => {
    // CI run 41367506059: "Pixel Launcher isn't responding" sat in front of a healthy app and the launch smoke read that dialog 15 times.
    const smoke = readFileSync(join(ROOT, 'scripts', 'android-emulator-smoke.sh'), 'utf8');
    const helper = readFileSync(join(ROOT, 'scripts', 'lib', 'dismiss-not-responding.sh'), 'utf8');
    // The helper only ever taps the Wait button, found by its resource id (the label is localised).
    expect(helper).toContain('android:id/aerr_wait');
    expect(helper).not.toContain('aerr_close');
    for (const [name, text] of [['smoke', smoke], ['golden', golden]] as const) {
      expect(text, name).toContain('lib/dismiss-not-responding.sh');
      expect(text, name).toContain('dismiss_not_responding');
    }
    // In the smoke loop the dialog is checked BEFORE the app's own text, and the loop goes round again after a tap.
    const loop = smoke.slice(smoke.indexOf('until [ "$attempts" -ge "$MAX_UI_ATTEMPTS" ]'));
    expect(loop.indexOf('dismiss_not_responding')).toBeGreaterThan(0);
    expect(loop.indexOf('dismiss_not_responding')).toBeLessThan(loop.indexOf('Choose your server'));
    expect(loop).toMatch(/dismiss_not_responding "\$OUT\/ui\.xml"; then[\s\S]*?continue/);
    // The golden flow checks before Maestro starts and never while it runs: two uiautomator clients at once is what crashed UiAutomation.
    expect(golden.indexOf('dismiss_not_responding "$OUT/ui-preflight.xml"')).toBeGreaterThan(0);
    expect(golden.indexOf('dismiss_not_responding "$OUT/ui-preflight.xml"')).toBeLessThan(golden.indexOf('maestro --device'));
    // A dialog that would come up LATER, while Maestro runs and nothing may look at the screen, is prevented: error dialogs are hidden
    // before the app is started (a crash of the app is still found by the logcat check).
    expect(golden).toContain('settings put global hide_error_dialogs 1');
    expect(golden.indexOf('settings put global hide_error_dialogs 1')).toBeLessThan(golden.indexOf('start_app "Choose your server"'));
    // After the loop, a last press is followed by one more look, so the checks read the screen and not the dialog that was pressed.
    const after = smoke.slice(smoke.indexOf('until [ "$attempts" -ge "$MAX_UI_ATTEMPTS" ]'));
    expect(after).toContain('dismissed=1');
    expect(after.indexOf('if [ "$dismissed" -eq 1 ]')).toBeGreaterThan(after.indexOf('done'));
    expect(after.indexOf('if [ "$dismissed" -eq 1 ]')).toBeLessThan(after.indexOf('UI tree read in'));
  });

  it('both emulator scripts count only a crash of the APP process, not a FATAL EXCEPTION logged by the test tooling', () => {
    // CI run 41321526977 went red on a FATAL EXCEPTION whose process was UiAutomation (the accessibility channel behind
    // uiautomator dump) while the app sat on its first screen. A crash of the app names the package on its Process: line.
    const smoke = readFileSync(join(ROOT, 'scripts', 'android-emulator-smoke.sh'), 'utf8');
    for (const [name, text] of [['smoke', smoke], ['golden', golden]] as const) {
      expect(text, name).toContain('grep -A3 "FATAL EXCEPTION" "$OUT/logcat.txt" | grep -q "Process: $APP_ID"');
      // Not the old, wider check that any FATAL EXCEPTION fails the run.
      expect(text, name).not.toMatch(/^if grep -q "FATAL EXCEPTION" "\$OUT\/logcat\.txt"; then$/m);
      // A crash of another process is still visible in the log output.
      expect(text, name).toContain('a FATAL EXCEPTION of another process is in logcat.txt');
    }
  });

  it('the golden script starts the app from a cleared state with the shared screen-aware launcher, then runs G2 with the engine address', () => {
    expect(golden.startsWith('#!/usr/bin/env bash')).toBe(true);
    for (const needle of ['set -Eeuo pipefail', 'FATAL EXCEPTION', 'screencap', 'logcat', 'uiautomator dump', 'maestro/golden/g2-controlled-sign-in.yaml', '-e "SERVER_URL=$ENGINE_ORIGIN"']) expect(golden, needle).toContain(needle);
    // The emulator's localhost is made to reach the runner: without these two the WebView and the app would find nothing on it.
    const reverseVite = golden.indexOf('adb reverse tcp:5173 tcp:5173');
    const reverseEngine = golden.indexOf('adb reverse tcp:8791 tcp:8791');
    expect(reverseVite).toBeGreaterThan(0);
    expect(reverseEngine).toBeGreaterThan(0);
    expect(golden).not.toContain('10.0.2.2');
    const clear = golden.indexOf('adb shell pm clear "$APP_ID"');
    const start = golden.indexOf('start_app "Choose your server"');
    const flow = golden.indexOf('maestro --device "$serial" test');
    const launcher = readFileSync(join(ROOT, 'scripts', 'lib', 'android-start-app.sh'), 'utf8');
    expect(clear).toBeGreaterThan(Math.max(reverseVite, reverseEngine));
    expect(start).toBeGreaterThan(clear);
    expect(flow).toBeGreaterThan(start);
    expect(launcher).toContain('adb shell am start -n "$APP_ID/io.inspectorhub.app.MainActivity"');
    expect(launcher).toContain('wait_for_screen_text "$pattern"');
    // Maestro never launches the app itself: the flow file names the app id but has no launchApp step.
    expect(readFileSync(join(ROOT, 'maestro', 'golden', 'g2-controlled-sign-in.yaml'), 'utf8')).not.toContain('launchApp');
    // No credential, token or account is typed or passed by the script.
    expect(golden).not.toMatch(/PASSWORD|E2E_EMAIL|secrets\./);
  });
});

describe('Android emulator golden flows G3 and G4 (offline photo, restart, upload, thumbnail)', () => {
  const g3 = readFileSync(join(ROOT, 'scripts', 'android-emulator-offline-photo.sh'), 'utf8');
  const flowA = readFileSync(join(ROOT, 'maestro', 'golden', 'g3-a-offline-photo.yaml'), 'utf8');
  const flowB = readFileSync(join(ROOT, 'maestro', 'golden', 'g3-b-after-restart.yaml'), 'utf8');
  // The steps only: a comment may name what a step does not do (this file mentions g2-controlled-sign-in.yaml to say why Maestro never launches the app).
  const stepsOf = (text: string): string => text.split(/\r?\n/).filter((line) => !line.trim().startsWith('#')).join('\n');
  const stepsB = stepsOf(flowB);

  it('the engine goes off in part A BEFORE the photo is added, and the script proves nothing reached it before the restart', () => {
    const off = flowA.indexOf('UNAVAILABLE: "true"');
    expect(off).toBeGreaterThan(0);
    expect(off).toBeLessThan(flowA.indexOf('tapOn: "Add photo"'));
    expect(flowA.indexOf('tapOn: "Add photo"')).toBeLessThan(flowA.indexOf('Add from library'));
    expect(flowA.indexOf('visible: "Add media"')).toBeGreaterThan(flowA.indexOf('tapOn: "Add photo"'));
    expect(flowA.indexOf('visible: "Add media"')).toBeLessThan(flowA.indexOf('tapOn: "Add from library"'));
    const photoSelected = flowA.indexOf('text: "Photo taken on.*"');
    const selectedScreenshot = flowA.indexOf('path: g3-photo-selected', photoSelected);
    const confirmation = flowA.indexOf("text: 'Done|Add", selectedScreenshot);
    const uploading = flowA.indexOf('visible: "UPLOADING"', confirmation);
    expect(photoSelected).toBeGreaterThan(0);
    expect(selectedScreenshot).toBeGreaterThan(photoSelected);
    expect(confirmation).toBeGreaterThan(selectedScreenshot);
    expect(uploading).toBeGreaterThan(confirmation);
    expect(g3).toContain('--test-output-dir "$OUT/maestro-a-files"');
    // The picture is in the media index (checked by a query, not a sleep) before Maestro starts: Maestro's addMedia raced the index on API 34.
    expect(stepsOf(flowA)).not.toContain('addMedia'); // the comment may name it, a step may not
    const pushed = g3.indexOf('adb push maestro/fixtures/roof-photo.jpg');
    const queried = g3.indexOf('content query --uri content://media/external/images/media');
    const startedA = g3.indexOf('timeout 900 maestro --device "$serial" test -e "SERVER_URL');
    expect(pushed).toBeGreaterThan(0);
    expect(queried).toBeGreaterThan(pushed);
    expect(startedA).toBeGreaterThan(queried);
    expect(g3).toContain('fail "the media index does not list roof-photo.jpg ($fixture_size bytes) after 60 s"');
    // Two none-uploaded checks (after A, after B) both come before the engine is switched on and before the one-uploaded wait.
    const none = [...g3.matchAll(/engine-state\.mjs" "\$CONTROL_URL" none-uploaded/g)].map((m) => m.index ?? -1);
    expect(none).toHaveLength(2);
    const on = g3.indexOf('set_engine false\nnode');
    expect(on).toBeGreaterThan(none[1] ?? Infinity);
    expect(g3.indexOf('one-uploaded 420 15')).toBeGreaterThan(on); // the wait covers the app's retry backoff, then watches for a second copy
  });

  it('records the WebView console for the whole run: started before the app, a page snapshot on failure, stopped on failure and on exit', () => {
    const started = g3.indexOf('webview-console.mjs" collect "$OUT/webview-console.jsonl" &');
    expect(started).toBeGreaterThan(g3.indexOf('adb install -r "$APK"'));
    expect(started).toBeLessThan(g3.indexOf('start_app "Choose your server"'));
    const recorder = readFileSync(join(ROOT, 'scripts', 'lib', 'webview-console.mjs'), 'utf8');
    expect(recorder).toContain("'[file-input-change]'");
    expect(recorder).toContain('files.map(({ type, size }) => ({ type, size }))');
    expect(recorder).not.toContain('file.slice');
    expect(recorder).not.toContain("'[file-input-readable]'");
    expect(recorder).not.toContain("'[file-input-read-error]'");
    expect(g3).toContain('trap stop_console EXIT');
    const onError = g3.slice(g3.indexOf('on_error() {'), g3.indexOf('trap on_error ERR'));
    // The snapshot is taken while the recorder still runs, then the recorder is stopped and its tail is printed into the job log.
    expect(onError.indexOf('webview-console.mjs" snapshot')).toBeGreaterThan(0);
    expect(onError.indexOf('stop_console')).toBeGreaterThan(onError.indexOf('webview-console.mjs" snapshot'));
    expect(onError.indexOf('tail -40 "$OUT/webview-console.jsonl"')).toBeGreaterThan(onError.indexOf('stop_console'));
  });

  it('kills the app between the parts and starts it again, and part B sees the work list first (a restart really happened)', () => {
    const killAt = g3.indexOf('adb shell am force-stop "$APP_ID"');
    expect(killAt).toBeGreaterThan(0);
    // The real invocations (the lines that run Maestro), not the header comment that names the same files.
    const lines = g3.split(/\r?\n/);
    const lineOf = (flow: string): number => lines.findIndex((line) => line.includes('maestro --device') && line.includes(flow));
    const kill = lines.findIndex((line) => line.startsWith('adb shell am force-stop'));
    expect(lineOf('g3-a-offline-photo.yaml')).toBeGreaterThan(0);
    expect(kill).toBeGreaterThan(lineOf('g3-a-offline-photo.yaml'));
    expect(lineOf('g3-b-after-restart.yaml')).toBeGreaterThan(kill);
    expect(g3.indexOf('pidof "$APP_ID"', killAt)).toBeGreaterThan(killAt); // it checks the process is gone
    // Part B does not clear the app and does not sign in again: what it sees was kept by the app itself.
    expect(g3.slice(killAt)).not.toContain('pm clear');
    expect(stepsB).not.toContain('g2-controlled-sign-in');
    expect(stepsB).not.toContain('clearState');
    expect(stepsB).not.toContain('launchApp');
  });

  it('both starts of the app wait for the first screen by its text (a started app is not a shown app: CI run 41417726030)', () => {
    expect(g3).toContain('. "$HERE/lib/android-start-app.sh"');
    expect(g3).toContain('\nstart_app "Choose your server"\n');
    expect(g3).toContain('\nstart_app "Work list|Show upload progress"\n');
    // No second, untested copy of the start in the script itself.
    expect(g3).not.toMatch(/^start_app\(\) \{/m);
    expect(g3).not.toContain('adb shell am start');
  });

  it('the picker confirm button pattern matches both labels seen (API 36 "Done", API 34 "Add (1)", the latter in CI run 41413632011) and nothing else of ours', () => {
    const pattern = /text: '([^']+)'/.exec(flowA.slice(flowA.indexOf('The picker confirms')))?.[1];
    expect(pattern).toBeDefined();
    // Maestro matches the whole text, like an anchored expression.
    const matches = (label: string): boolean => new RegExp(`^(?:${pattern ?? ''})$`).test(label);
    for (const label of ['Done', 'Add (1)', 'Add (12)']) expect(matches(label), label).toBe(true);
    for (const label of ['Add', 'Add photo', 'Add from library', 'Add (x)', 'Done now']) expect(matches(label), label).toBe(false);
  });

  it('G4 takes a screenshot of the tile in part B and the script judges it by colours, after part B and before the engine comes back', () => {
    expect(stepsB).toContain('takeScreenshot:');
    expect(stepsB).not.toContain('assertScreenshot'); // a size-dependent comparison: 168 x 173 px on one emulator image, 168 x 171 on another
    expect(stepsB).toContain('text: "UPLOADING"');
    const partB = g3.indexOf('g3-b-after-restart.yaml"');
    const check = g3.indexOf('lib/thumbnail-check.mjs');
    const on = g3.indexOf('set_engine false' + String.fromCharCode(10) + 'node');
    expect(g3).toContain('--test-output-dir "$OUT/maestro-b-files"');
    expect(g3).toContain('fail "part B took no screenshot of the tile');
    // The tile must be like the fixture photo (not just any coloured picture), and an earlier run's screenshot must not stand in for this one's.
    expect(g3).toContain('thumbnail-check.mjs" "$OUT/g4-thumbnail-offline.png" --like "$HERE/lib/fixtures/thumbnail-picture.png"');
    expect(g3.indexOf('rm -rf "$OUT/maestro-b-files"')).toBeLessThan(g3.indexOf('--test-output-dir "$OUT/maestro-b-files"'));
    // The media index is read into a variable and must show this file at this size (a pipe into grep -q can fail by SIGPIPE under pipefail).
    expect(g3).toContain('_size=$fixture_size');
    expect(g3).not.toMatch(/content query.*\| *grep/);
    expect(check).toBeGreaterThan(partB);
    expect(on).toBeGreaterThan(check);
    // The fixture the flow picks is a photo with colour, not a mostly white one (that one would look almost like a placeholder).
    expect(g3).toContain('adb push maestro/fixtures/roof-photo.jpg');
    expect(readFileSync(join(ROOT, 'maestro', 'fixtures', 'roof-photo.jpg')).subarray(0, 3).toString('hex')).toBe('ffd8ff');
  });

  it('never types a credential, and gets the engine address from its arguments', () => {
    expect(g3.startsWith('#!/usr/bin/env bash')).toBe(true);
    for (const needle of ['set -Eeuo pipefail', 'FATAL EXCEPTION', 'screencap', 'hide_error_dialogs 1', 'lib/dismiss-not-responding.sh']) expect(g3, needle).toContain(needle);
    expect(g3).not.toContain('10.0.2.2');
    expect(g3).not.toMatch(/PASSWORD|E2E_EMAIL|secrets\./);
  });
});

describe('the packaged Windows registry smoke is manual only', () => {
  const NAMES = /windows-packaged-import-smoke|registry-guard/;
  /** Every file under a directory, without following links. */
  function filesUnder(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesUnder(join(dir, entry.name)) : [join(dir, entry.name)]));
  }

  it('is mentioned by nothing that could run it for the project: no workflow, no composite action, no npm script, no other script', () => {
    const github = filesUnder(join(ROOT, '.github'));
    const workflows = github.filter((f) => /\.ya?ml$/.test(f) && f.includes(`${join('.github', 'workflows')}`));
    expect(workflows.length).toBeGreaterThan(3);
    // The files that ARE the smoke test, its guard and their tests may name each other; nothing else may name them.
    const own = new Set(['windows-packaged-import-smoke.mjs', 'registry-guard.mjs', 'registry-guard.test.ts', 'registry-guard-uncaught.mjs']);
    const scripts = filesUnder(join(ROOT, 'scripts')).filter((f) => !own.has(f.split(/[\\/]/).at(-1)!));
    const scanned = [...github, join(ROOT, 'package.json'), ...scripts];
    for (const file of scanned) expect(readFileSync(file, 'utf8'), file).not.toMatch(NAMES);
    // Controls: the scan sees the places a launcher could hide, and the pattern can match what it is looking for.
    expect(github.some((f) => /[\\/]\.github[\\/]actions[\\/]/.test(f)) || github.length > 3).toBe(true);
    expect(JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts).toBeTypeOf('object');
    expect(scripts.length).toBeGreaterThan(5);
    expect(readFileSync(join(ROOT, 'scripts', 'windows-packaged-import-smoke.mjs'), 'utf8')).toMatch(NAMES);
  });

  it('refuses to start in CI and without the explicit flag, before anything is started', () => {
    const text = readFileSync(join(ROOT, 'scripts', 'windows-packaged-import-smoke.mjs'), 'utf8');
    expect(text).toMatch(/process\.env\.CI !== undefined \|\| process\.env\.GITHUB_ACTIONS !== undefined/);
    expect(text).toContain('--allow-registry-change');
    // The check comes before the guard is entered and before any child process is spawned.
    expect(text.indexOf('Refusing to run in CI')).toBeLessThan(text.indexOf('withRegistryGuard(['));
    expect(text.indexOf('Refusing to run in CI')).toBeLessThan(text.indexOf('spawn(process.execPath'));
  });
});

describe('CI verify job: the fake engine is checked against the engine contract', () => {
  const verify = job(ci.wf, 'verify');
  const step = verify.steps.find((s) => (s.run ?? '').startsWith('npx vitest run'));

  it('runs the unit tests with the contract URL and REQUIRE_ENGINE_CONTRACT, so a missing contract fails instead of skipping', () => {
    expect(step).toBeDefined();
    expect(step?.env?.REQUIRE_ENGINE_CONTRACT).toBe('1');
    expect(step?.env?.OPENINSPECTION_CONTRACT).toBe('${{ env.ENGINE_CONTRACT_URL }}');
    // control: the type-generation step reads the same URL, so the two checks cannot look at different contracts
    expect(verify.steps.some((s) => (s.run ?? '').includes('api:types -- --check') && (s.run ?? '').includes('$ENGINE_CONTRACT_URL'))).toBe(true);
    // control: the Windows shards do not set it (they would skip the check, which is fine there: verify is the one that requires it)
    const win = job(ci.wf, 'windows').steps.find((s) => (s.run ?? '').startsWith('npx vitest run'));
    expect(win?.env?.REQUIRE_ENGINE_CONTRACT).toBeUndefined();
  });
});

describe('the evidence uploads keep the hidden directory Maestro writes its debug output into', () => {
  // Maestro puts the failing step's screenshot and the commands it ran under <debug dir>/.maestro/. upload-artifact leaves hidden files out
  // unless asked, so without this the debug directory is empty in every artifact and a failed flow leaves only its junit file behind.
  const uploadOf = (wf: Workflow, artifact: string): Step => {
    const found = allSteps(wf).find((s) => s.uses?.startsWith('actions/upload-artifact@') === true && s.with?.name === artifact);
    if (found === undefined) throw new Error(`no upload step for ${artifact}`);
    return found;
  };

  it('the iOS published-report job uploads hidden files', () => {
    expect(uploadOf(ci.wf, 'ios-simulator-published-evidence').with?.['include-hidden-files']).toBe(true);
  });

  it('the Android emulator job uploads hidden files', () => {
    expect(uploadOf(load('android-emulator').wf, 'android-emulator-evidence').with?.['include-hidden-files']).toBe(true);
  });

  it('control: an upload that does not ask for them (the iOS screenshots) is left as it was', () => {
    expect(uploadOf(ci.wf, 'ios-simulator-screenshots-${{ matrix.device }}').with?.['include-hidden-files']).toBeUndefined();
  });
});

describe('CI iOS jobs cache downloads and derived data without ever skipping a build', () => {
  const cacheStep = (jobId: string, name: string): Step => {
    const found = job(ci.wf, jobId).steps.find((s) => s.name === name);
    if (found === undefined) throw new Error(`no step "${name}" in ${jobId}`);
    return found;
  };

  it('the published job caches Maestro by version and checksum, and skips the download on a hit', () => {
    const cache = cacheStep('ios-simulator-published', 'Restore the Maestro CLI cache');
    expect(cache.uses).toMatch(/^actions\/cache@[0-9a-f]{40}\b/);
    expect(String(cache.with?.key)).toContain('env.MAESTRO_VERSION');
    expect(String(cache.with?.key)).toContain('env.MAESTRO_SHA256');
    const install = cacheStep('ios-simulator-published', 'Install Maestro (pinned release, checksum verified before it is unpacked)');
    // A hit is byte-identical (key includes the checksum), so only then is the download skipped.
    // The checksum still has to be verified before unpacking whenever a download does happen.
    const run = String(install.run);
    expect(run).toContain('-x "$RUNNER_TEMP/maestro-cli/maestro/bin/maestro"');
    expect(run).toContain('shasum -a 256 -c -');
    expect(run).toContain('unzip -q');
    expect(run.indexOf('curl -fsSL')).toBeLessThan(run.indexOf('shasum -a 256 -c -'));
    expect(run.indexOf('shasum -a 256 -c -')).toBeLessThan(run.indexOf('unzip -q'));
  });

  it.each(['ios-simulator', 'ios-simulator-published'])('%s caches only incremental derived data with a strict, per-job key', (jobId) => {
    const cache = cacheStep(jobId, 'Restore the Xcode incremental build cache');
    expect(cache.uses).toMatch(/^actions\/cache@[0-9a-f]{40}\b/);
    const key = String(cache.with?.key);
    expect(key).toContain('github.job');          // the two jobs never share a product
    expect(key).toContain('src/**');              // a source change is a deliberate miss
    expect(key).toContain('package-lock.json');
    expect(cache.with?.['restore-keys']).toBeUndefined(); // no partial/stale hit
    const paths = String(cache.with?.path);
    expect(paths).toContain('ios-build/Build');
    expect(paths).not.toContain('SourcePackages'); // that cache already exists separately
    // xcodebuild still runs: the cache only makes an unchanged compile cheaper, it never
    // replaces the build step (which is what would ship a stale app).
    const build = job(ci.wf, jobId).steps.find((s) => (s.run ?? '').includes('iphonesimulator'));
    expect(build).toBeDefined();
    expect(job(ci.wf, jobId).steps.indexOf(cache)).toBeLessThan(job(ci.wf, jobId).steps.indexOf(build as Step));
  });

  it('the smoke script consumes the pre-warmed SIM_UDID for single-device runs only', () => {
    const script = readFileSync(join(ROOT, 'scripts', 'ios-simulator-smoke.sh'), 'utf8');
    expect(script).toContain('SIM_UDID');
    expect(script).toContain('pick_or_pinned');
    // A "both" run needs two different devices, so the pin must be ignored there.
    expect(script).toMatch(/SMOKE_DEVICES:-\}\}\s*!= "both"|SMOKE_DEVICES[^!]*!= "both"/);
    expect(script).toContain('pick_device "$1"'); // falls back to picking when no pin applies
  });
});
