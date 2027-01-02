/**
 * The shared workflow checkers: the release and CI workflows read as YAML
 * and checked structurally, with mutated copies as positive controls. The
 * describes that use them live in src/release-workflows.test.ts (release
 * jobs and signing) and src/ci-workflows.test.ts (CI, emulator and
 * golden-flow jobs), so neither file carries the whole guard suite.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

export const ROOT = join(import.meta.dirname, '..', '..');

export interface Step {
  id?: string;
  name?: string;
  uses?: string;
  if?: string;
  run?: string;
  shell?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
}
export interface Job {
  needs?: string | string[];
  if?: string;
  environment?: string;
  permissions?: Record<string, string>;
  secrets?: unknown;
  'timeout-minutes'?: number;
  'runs-on'?: string;
  env?: Record<string, string>;
  concurrency?: { group?: string; 'cancel-in-progress'?: boolean };
  outputs?: Record<string, string>;
  steps: Step[];
}
export interface Workflow {
  on: {
    push?: { tags?: string[]; branches?: string[] };
    workflow_dispatch?: { inputs?: Record<string, { default?: string; required?: boolean }> } | null;
  };
  permissions?: Record<string, string>;
  concurrency?: { group?: string; 'cancel-in-progress'?: boolean };
  env?: Record<string, string>;
  jobs: Record<string, Job>;
}
export interface Loaded {
  text: string;
  wf: Workflow;
}

export function load(name: string): Loaded {
  const text = readFileSync(join(ROOT, '.github', 'workflows', `${name}.yml`), 'utf8');
  return { text, wf: parse(text) as Workflow };
}

export const ci = load('ci');
export const android = load('release-android');
export const ios = load('release-ios');
export const windows = load('release-windows');

export const SECRET_REF = /\$\{\{\s*secrets\.([A-Z0-9_]+)\s*\}\}/g;
export const secretsIn = (value: unknown): string[] => [...JSON.stringify(value ?? '').matchAll(SECRET_REF)].map((m) => m[1] ?? '');
export const allSteps = (wf: Workflow): Step[] => Object.values(wf.jobs).flatMap((job) => job.steps);
export const job = (wf: Workflow, id: string): Job => {
  const found = wf.jobs[id];
  if (found === undefined) throw new Error(`no job ${id}`);
  return found;
};
export const step = (j: Job, name: string): Step => {
  const found = j.steps.find((s) => s.name === name);
  if (found === undefined) throw new Error(`no step named ${name}`);
  return found;
};
export const mutate = (wf: Workflow, change: (copy: Workflow) => void): Workflow => {
  const copy = structuredClone(wf);
  change(copy);
  return copy;
};

export const ANDROID_SIGNING_SECRETS = ['ANDROID_KEYSTORE_BASE64', 'ANDROID_KEYSTORE_PASSWORD', 'ANDROID_KEY_ALIAS', 'ANDROID_KEY_PASSWORD'];
// The Firebase client configuration is the one other value, and it lives in
// its own environment (android-push) because it must be in the APK the build
// job produces, before signing. It ships inside the APK; it is not a credential.
export const ANDROID_PUSH_SECRET = 'GOOGLE_SERVICES_JSON_BASE64';
export const ANDROID_SECRETS = [...ANDROID_SIGNING_SECRETS, ANDROID_PUSH_SECRET];
export const IOS_SECRETS = ['IOS_DISTRIBUTION_CERT_P12_BASE64', 'IOS_DISTRIBUTION_CERT_PASSWORD', 'APPSTORE_API_PRIVATE_KEY'];
export const WINDOWS_SECRETS = ['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET'];

/** Every script line a step that holds a secret in its `env` may contain, whole-line. Any other step holding one, or any other line, is a violation. */
export const ANDROID_SECRET_STEP_LINES: Record<string, string[]> = {
  'Install the Firebase configuration for push notifications': ['node scripts/install-google-services.mjs'],
  'Decode the signing keystore': ['umask 077', 'printf \'%s\' "$ANDROID_KEYSTORE_BASE64" | base64 -d > "$RUNNER_TEMP/release-keystore.p12"'],
  'Align-check and sign the APK (v2 and v3 signatures)': [
    'set -eu',
    'version="$(node -p "require(\'./package.json\').version")"',
    'mkdir -p release',
    'zipalign -c -P 16 4 unsigned/app-release-unsigned.apk',
    'apksigner sign \\',
    '--ks "$RUNNER_TEMP/release-keystore.p12" \\',
    '--ks-pass env:ANDROID_KEYSTORE_PASSWORD \\',
    '--ks-key-alias "$ANDROID_KEY_ALIAS" \\',
    '--key-pass env:ANDROID_KEY_PASSWORD \\',
    '--v2-signing-enabled true \\',
    '--v3-signing-enabled true \\',
    '--out "release/InspectorHub-$version.apk" \\',
    'unsigned/app-release-unsigned.apk',
  ],
};
/** iOS hands the certificate, its password and the API key to actions through `with`. The one script step that may hold them in its env is the preflight, whose script is a single command that reads them and never prints a value. */
export const IOS_PREFLIGHT_STEP = 'Check the Apple credentials are present';
export const IOS_SECRET_STEP_LINES: Record<string, string[]> = {
  [IOS_PREFLIGHT_STEP]: ['node scripts/ios-release-preflight.mjs'],
};
export const WINDOWS_SECRET_STEP_LINES: Record<string, string[]> = {
  'Sign the HEIC helper with Azure Artifact Signing': [
    "Install-PackageProvider -Name NuGet -MinimumVersion 2.8.5.201 -Force -Scope CurrentUser",
    "Install-Module -Name TrustedSigning -MinimumVersion 0.5.0 -Force -Repository PSGallery -Scope CurrentUser",
    "$helper = (Resolve-Path 'dist-electron/native/win-heic-helper.exe').Path",
    'Invoke-TrustedSigning -Endpoint $env:AZURE_SIGNING_ENDPOINT -CertificateProfileName $env:AZURE_SIGNING_PROFILE -CodeSigningAccountName $env:AZURE_SIGNING_ACCOUNT -TimestampRfc3161 https://timestamp.acs.microsoft.com -TimestampDigest SHA256 -FileDigest SHA256 -Files $helper',
  ],
  'Build the NSIS installer': ['npx electron-builder --win nsis --x64 --config electron/builder/electron-builder.config.mjs --publish never'],
  'Build the signed unpacked Windows package': ['npx electron-builder --dir --win --x64 --config electron/builder/electron-builder.config.mjs --publish never'],
};

// ---- the checkers: each returns the list of violations, so a mutated copy can be shown to be rejected ----

/** No expression of any kind inside a script (an attacker-controlled name such as a branch or an input would run as shell), and only the default shell. */
export function injection(wf: Workflow): string[] {
  const out: string[] = [];
  for (const [id, j] of Object.entries(wf.jobs)) {
    for (const s of j.steps) {
      if (s.run?.includes('${{') === true) out.push(`${id}/${s.name ?? s.run}: expression in run`);
      if (s.shell !== undefined && !['bash', 'pwsh'].includes(s.shell)) out.push(`${id}/${s.name ?? ''}: shell ${s.shell}`);
    }
  }
  return out;
}

/** A secret is only ever `secrets.NAME` with an allowed name, inside the env or with of a step. */
export function secretUse(wf: Workflow, allowed: string[]): string[] {
  const out: string[] = [];
  if (secretsIn(wf.env).length > 0 || JSON.stringify(wf.env ?? {}).includes('secrets')) out.push('top-level env');
  for (const [id, j] of Object.entries(wf.jobs)) {
    if (j.secrets !== undefined) out.push(`${id}: secrets key (inherit)`);
    if (JSON.stringify(j.env ?? {}).includes('secrets')) out.push(`${id}: job env`);
    if (JSON.stringify(j.if ?? '').includes('secrets')) out.push(`${id}: job if`);
    const words = JSON.stringify(j).match(/\bsecrets\b/g)?.length ?? 0;
    const refs = secretsIn(j);
    if (words !== refs.length) out.push(`${id}: a secrets reference that is not secrets.NAME`);
    // Every reference must sit in a step's env or with: a valid-looking
    // expression anywhere else (outputs, concurrency, uses, ...) is a
    // location this guard never reviewed.
    const permitted = j.steps.flatMap((s) => [...secretsIn(s.env), ...secretsIn(s.with)]);
    if (permitted.length !== refs.length) out.push(`${id}: a secrets reference outside a step env or with`);
    for (const ref of refs) if (!allowed.includes(ref)) out.push(`${id}: unknown secret ${ref}`);
    for (const s of j.steps) {
      for (const field of ['run', 'if', 'name', 'shell'] as const) {
        if (JSON.stringify(s[field] ?? '').includes('secrets')) out.push(`${id}/${s.name ?? ''}: secrets in ${field}`);
      }
    }
    if (refs.length > 0 && !j.environment) out.push(`${id}: holds a secret but names no environment`);
  }
  return out;
}

/** A step that holds a secret in its env is listed, and its script is exactly the listed lines. */
export function secretSteps(wf: Workflow, rules: Record<string, string[]>): string[] {
  const out: string[] = [];
  for (const [id, j] of Object.entries(wf.jobs)) {
    for (const s of j.steps) {
      if (secretsIn(s.env).length === 0) continue;
      const lines = rules[s.name ?? ''];
      if (lines === undefined) {
        out.push(`${id}/${s.name ?? ''}: a secret in env of an unlisted step`);
        continue;
      }
      for (const raw of (s.run ?? '').split('\n')) {
        const line = raw.trim();
        if (line !== '' && !lines.includes(line)) out.push(`${id}/${s.name ?? ''}: unlisted line ${line}`);
      }
    }
  }
  return out;
}

export const FORBIDDEN: [string, RegExp][] = [
  ['set -x', /set\s+-[a-z]*x/],
  ['bash -x', /bash\s+-[a-z]*x/],
  ['xtrace', /xtrace/],
  ['export -p', /export\s+-p/],
  ['declare -p', /declare\s+-p/],
  ['/proc/self/environ', /\/proc\/self\/environ/],
  ['::add-mask', /::add-mask/],
  ['ACTIONS_RUNNER_DEBUG', /ACTIONS_RUNNER_DEBUG/],
  ['ACTIONS_STEP_DEBUG', /ACTIONS_STEP_DEBUG/],
  ['printenv', /\bprintenv\b/],
  ['env pipe', /\benv\s*\|/],
  ['bare env', /^\s*env\s*$/m],
  ['key block', /-----BEGIN/],
  ['long base64', /[A-Za-z0-9+/=]{80,}/],
];
export function forbiddenText(text: string): string[] {
  return FORBIDDEN.filter(([, re]) => re.test(text)).map(([name]) => name);
}

/** A script that calls the Gradle wrapper must not depend on the committed file mode. */
export function gradlew(wf: Workflow): string[] {
  const out: string[] = [];
  for (const [id, j] of Object.entries(wf.jobs)) {
    for (const s of j.steps) {
      let chmod = false;
      for (const raw of (s.run ?? '').split('\n')) {
        const line = raw.trim();
        if (line.startsWith('chmod +x ./gradlew')) chmod = true;
        else if (line.includes('gradlew') && !chmod && !/^(sh|bash) \.\/gradlew/.test(line)) out.push(`${id}/${s.name ?? ''}: ${line}`);
      }
    }
  }
  return out;
}

/** Every checkout drops the token, and a job that handles the signing key restores no cache. */
export function hygiene(wf: Workflow, signingJobs: string[]): string[] {
  const out: string[] = [];
  for (const [id, j] of Object.entries(wf.jobs)) {
    for (const s of j.steps) {
      if (s.uses?.startsWith('actions/checkout@') === true && s.with?.['persist-credentials'] !== false) out.push(`${id}: checkout keeps credentials`);
      if (signingJobs.includes(id) && s.uses?.startsWith('actions/setup-node@') === true && s.with?.cache !== undefined) out.push(`${id}: cache in a signing job`);
    }
  }
  return out;
}

/** Android: signing, its environment and the Release exist only for a tag; a dispatch from a branch builds unsigned and touches no signing secret. The build job's one value is the Firebase client configuration, from its own environment. */
export function androidGating(wf: Workflow): string[] {
  const out: string[] = [];
  const need = (label: string, ok: boolean) => {
    if (!ok) out.push(label);
  };
  need('sign if', job(wf, 'sign').if === "github.ref_type == 'tag'");
  need('sign environment', job(wf, 'sign').environment === 'android-release');
  need('sign needs build', job(wf, 'sign').needs === 'build');
  need('release if', job(wf, 'release').if === "github.event_name == 'push' && github.ref_type == 'tag'");
  need('release needs sign', job(wf, 'release').needs === 'sign');
  for (const id of ['verify', 'release']) {
    need(`${id} holds no secret`, secretsIn(job(wf, id)).length === 0);
    need(`${id} names no environment`, job(wf, id).environment === undefined);
  }
  need('build names the android-push environment', job(wf, 'build').environment === 'android-push');
  need(
    'build holds only the Firebase configuration',
    JSON.stringify(secretsIn(job(wf, 'build'))) === JSON.stringify([ANDROID_PUSH_SECRET]),
  );
  need(
    'build holds no signing secret',
    secretsIn(job(wf, 'build')).every((name) => !ANDROID_SIGNING_SECRETS.includes(name)),
  );
  need('only release writes', Object.entries(wf.jobs).every(([id, j]) => (id === 'release' ? j.permissions?.contents === 'write' : j.permissions === undefined)));
  return out;
}

/** iOS: only a tag ref reaches the signing job. */
export function iosGating(wf: Workflow): string[] {
  const out: string[] = [];
  if (job(wf, 'testflight').if !== "github.ref_type == 'tag'") out.push('testflight if');
  if (job(wf, 'testflight').environment !== 'ios-release') out.push('testflight environment');
  if (secretsIn(job(wf, 'verify')).length > 0) out.push('verify holds a secret');
  if (job(wf, 'verify').environment !== undefined) out.push('verify names an environment');
  return out;
}

/** The order inside the Android signing job. */
export function signOrder(wf: Workflow): string[] {
  const out: string[] = [];
  const j = job(wf, 'sign');
  const at = (name: string) => j.steps.findIndex((s) => s.name === name);
  const names = [
    'Select the pinned build tools',
    'Decode the signing keystore',
    'Align-check and sign the APK (v2 and v3 signatures)',
    'Verify the signature and the version',
    'Checksums',
  ];
  const indexes = names.map(at);
  if (indexes.some((i) => i < 0) || indexes.some((i, n) => n > 0 && i <= (indexes[n - 1] ?? 0))) out.push('step order');
  const last = j.steps[j.steps.length - 1];
  if (last?.name !== 'Delete the keystore' || last.if !== 'always()' || last.run !== 'rm -f "$RUNNER_TEMP/release-keystore.p12"') out.push('cleanup is not the last step with always()');
  const upload = j.steps.findIndex((s) => s.uses?.startsWith('actions/upload-artifact@') === true);
  if (upload < at('Checksums') || upload > j.steps.length - 2) out.push('upload position');
  return out;
}

/** The signed job uploads exactly the release directory. */
export function uploadPaths(wf: Workflow): string[] {
  const out: string[] = [];
  const uploads = job(wf, 'sign').steps.filter((s) => s.uses?.startsWith('actions/upload-artifact@') === true);
  if (uploads.length !== 1) out.push('expected one upload');
  for (const u of uploads) if (u.with?.path !== 'release/') out.push(`upload path ${String(u.with?.path)}`);
  return out;
}

/** The steps of a signing job, by name (or by action without its commit, or by first script line). Nothing may be added, removed or reordered unnoticed. */
export const label = (s: Step): string => s.name ?? (s.uses !== undefined ? s.uses.split('@')[0] ?? '' : `run: ${(s.run ?? '').split('\n')[0] ?? ''}`);
export const withAction = (s: Step): string => (s.name !== undefined && s.uses !== undefined ? `${s.name} | ${s.uses.split('@')[0] ?? ''}` : label(s));

export const EXPECTED_STEPS = {
  androidSign: [
    'actions/checkout',
    'actions/setup-node',
    'actions/download-artifact',
    'Select the pinned build tools',
    'Decode the signing keystore',
    'Align-check and sign the APK (v2 and v3 signatures)',
    'Verify the signature and the version',
    'Checksums',
    'actions/upload-artifact',
    'Delete the keystore',
  ],
  androidRelease: ['actions/download-artifact', 'Create the draft Release | softprops/action-gh-release'],
  iosTestflight: [
    'actions/checkout',
    'actions/setup-node',
    'Check the Apple credentials are present',
    'run: npm ci',
    'run: npm run build',
    'Set the iOS version from package.json and the build number from the run',
    'run: npx cap sync ios',
    'Require Xcode 27 or newer',
    'Warn when the encryption compliance code is not recorded',
    'Import the distribution certificate | apple-actions/import-codesign-certs',
    'Download the App Store provisioning profile | apple-actions/download-provisioning-profiles',
    'Fill in ExportOptions.plist',
    'Archive the app',
    'Export the IPA',
    'Check the IPA before upload',
    'Upload to TestFlight | apple-actions/upload-testflight-build',
  ],
  windowsSign: [
    'actions/checkout',
    'actions/setup-node',
    'run: npm ci',
    'run: npm run build',
    'run: npm run build -- electron',
    'Build the Windows HEIC helper',
    'Sign the HEIC helper with Azure Artifact Signing',
    'Calculate the final helper SHA-256',
    'actions/upload-artifact',
    'Build the signed unpacked Windows package',
    'run: npm run check -- electron-package',
    'Build the NSIS installer',
    'run: npm run check -- electron-package',
    'Verify Authenticode and record publisher',
    'Create Windows SHA-256 checksums',
    'actions/upload-artifact',
  ],
  windowsRelease: ['actions/download-artifact', 'Create the draft Release | softprops/action-gh-release'],
};

/** Per job, the only actions it may use (by owner/repo). A new action fails until this list is edited on purpose. */
export const ALLOWED_USES: Record<string, Record<string, string[]>> = {
  android: {
    verify: ['actions/checkout', 'actions/setup-node', 'actions/setup-go'],
    build: ['actions/checkout', 'actions/setup-node', 'actions/setup-java', 'actions/upload-artifact'],
    sign: ['actions/checkout', 'actions/setup-node', 'actions/download-artifact', 'actions/upload-artifact'],
    release: ['actions/download-artifact', 'softprops/action-gh-release'],
  },
  ios: {
    verify: ['actions/checkout', 'actions/setup-node', 'actions/setup-go'],
    testflight: ['actions/checkout', 'actions/setup-node', 'apple-actions/import-codesign-certs', 'apple-actions/download-provisioning-profiles', 'apple-actions/upload-testflight-build'],
  },
  windows: {
    verify: ['actions/checkout', 'actions/setup-node', 'actions/setup-go', 'actions/upload-artifact'],
    build: ['actions/checkout', 'actions/setup-node', 'actions/upload-artifact'],
    sign: ['actions/checkout', 'actions/setup-node', 'actions/upload-artifact'],
    release: ['actions/download-artifact', 'softprops/action-gh-release'],
  },
};

export function stepAllowlist(j: Job, expected: string[]): string[] {
  const got = j.steps.map(withAction);
  return JSON.stringify(got) === JSON.stringify(expected) ? [] : [`steps differ: ${got.join(' > ')}`];
}

export function usesAllowlist(wf: Workflow, allowed: Record<string, string[]>): string[] {
  const out: string[] = [];
  for (const [id, j] of Object.entries(wf.jobs)) {
    for (const s of j.steps) {
      const name = s.uses?.split('@')[0];
      if (name !== undefined && !(allowed[id] ?? []).includes(name)) out.push(`${id}: action ${name} is not allowed`);
    }
  }
  return out;
}

export const KEYSTORE_STEPS = ['Decode the signing keystore', 'Align-check and sign the APK (v2 and v3 signatures)', 'Delete the keystore'];
export const TOOLS = /\b(curl|wget|nc|ncat|scp|ssh|sftp|rsync|cp|mv|ln|tar|zip|openssl|keytool|python3?|perl|ruby)\b/;
export const ENV_FILES = /GITHUB_(ENV|OUTPUT|PATH)/;
export const PATH_STEP = 'Select the pinned build tools';
export const PATH_LINE = 'echo "$tools" >> "$GITHUB_PATH"';

/** A signing job may not move, send or smuggle anything: no copy or network tool, no keystore path outside three steps, no write to the environment files except the one build-tools step, no keys that change how steps run. */
export function signingJob(j: Job): string[] {
  const out: string[] = [];
  for (const key of ['continue-on-error', 'strategy', 'defaults', 'container', 'services']) if (key in j) out.push(`job key ${key}`);
  for (const s of j.steps) {
    const who = s.name ?? s.uses ?? '';
    if ('continue-on-error' in s) out.push(`${who}: continue-on-error`);
    // A step condition can silently skip verification or checksums. The
    // only reviewed conditions are the keystore cleanup's always() and
    // the Windows helper-signing mode switch.
    if (s.if !== undefined && !['always()', "env.OI_WINDOWS_SIGNING == 'azure'"].includes(s.if)) {
      out.push(`${who}: unreviewed step condition ${s.if}`);
    }
    const lines = (s.run ?? '').split('\n').map((l) => l.trim());
    for (const line of lines) {
      if (TOOLS.test(line) && !(s.name === 'Decode the signing keystore' && /^printf .* \| base64 -d > /.test(line))) out.push(`${who}: tool in ${line}`);
      if (/release-keystore|keystore\.p12/.test(line) && !KEYSTORE_STEPS.includes(s.name ?? '')) out.push(`${who}: keystore path outside its steps`);
      if (ENV_FILES.test(line) && !(s.name === PATH_STEP && line === PATH_LINE)) out.push(`${who}: write to an environment file`);
    }
    if (/base64/.test(s.run ?? '') && s.name !== 'Decode the signing keystore') out.push(`${who}: base64 outside the decode`);
  }
  return out;
}

/** The only lines of the Android signing job that mention the release directory, and the Release job's files. */
export function releaseDir(wf: Workflow): string[] {
  const out: string[] = [];
  const lines = job(wf, 'sign').steps.flatMap((s) => (s.run ?? '').split('\n').map((l) => l.trim())).filter((l) => l.includes('release/'));
  const expected = ['--out "release/InspectorHub-$version.apk" \\', 'apk="release/InspectorHub-$version.apk"'];
  if (JSON.stringify(lines) !== JSON.stringify(expected)) out.push(`release/ lines: ${lines.join(' | ')}`);
  const create = job(wf, 'release').steps.find((s) => s.uses?.startsWith('softprops/action-gh-release@'));
  if (create?.with?.files !== 'release/*.apk\nrelease/SHA256SUMS\n') out.push('release files');
  if (job(wf, 'sign').steps.find((s) => s.name === 'Checksums')?.run !== 'sha256sum *.apk > SHA256SUMS') out.push('checksums');
  return out;
}


// ---- the iOS preflight, the archive and the IPA checks: each checker returns violations so a mutated copy can be shown to be rejected ----

export const IOS_PREFLIGHT_NAMES = ['IOS_DISTRIBUTION_CERT_P12_BASE64', 'IOS_DISTRIBUTION_CERT_PASSWORD', 'APPSTORE_API_PRIVATE_KEY', 'APPSTORE_ISSUER_ID', 'APPSTORE_API_KEY_ID', 'APPLE_TEAM_ID'];
export const IOS_SECRET_ENV_NAMES = ['IOS_DISTRIBUTION_CERT_P12_BASE64', 'IOS_DISTRIBUTION_CERT_PASSWORD', 'APPSTORE_API_PRIVATE_KEY'];
export const stepIndex = (j: Job, name: string): number => j.steps.findIndex((s) => s.name === name);

/** The preflight runs the script with all six names, and runs before the certificate is imported. */
export function preflightBeforeImport(j: Job): string[] {
  const out: string[] = [];
  const at = stepIndex(j, IOS_PREFLIGHT_STEP);
  const imported = j.steps.findIndex((s) => s.uses?.startsWith('apple-actions/import-codesign-certs@') === true);
  if (at < 0) return ['no preflight step'];
  if (imported < 0) out.push('no certificate import step');
  if (imported >= 0 && at >= imported) out.push('the preflight does not run before the certificate import');
  const s = j.steps[at];
  if (s?.run?.trim() !== 'node scripts/ios-release-preflight.mjs') out.push('the preflight does not run the script');
  // Each name maps to its own secret or variable, exactly: validating
  // one value while the workflow later uses another is the failure this
  // step exists to prevent.
  for (const name of IOS_PREFLIGHT_NAMES) {
    const source = IOS_SECRET_ENV_NAMES.includes(name) ? 'secrets' : 'vars';
    if (s?.env?.[name] !== `\${{ ${source}.${name} }}`) out.push(`the preflight does not receive ${name}`);
  }
  return out;
}

/** No script mentions the secrets context at all (an expression in a script is shell text), and no script reads a secret by its environment name. */
export function runsHoldNoSecret(j: Job, exceptSteps: string[] = []): string[] {
  const out: string[] = [];
  for (const s of j.steps) {
    if (exceptSteps.includes(s.name ?? '')) continue;
    const run = s.run ?? '';
    if (/\bsecrets\b/.test(run)) out.push(`${s.name ?? run}: mentions secrets`);
    if (run.includes('${{')) out.push(`${s.name ?? run}: expression in run`);
  }
  return out;
}

/** Every `uses:` in the text is owner/repo@<40 hex>, whatever the loader makes of it. */
export function unpinnedUses(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => /^\s*-?\s*uses:/.test(line))
    .filter((line) => !/uses: [\w.-]+\/[\w.-]+@[0-9a-f]{40}(\s+#.*)?$/.test(line));
}

/** A step that archives or exports must hold no secret in its env and must not name one on its command line. */
export function archiveLeaks(j: Job): string[] {
  const out: string[] = [];
  for (const name of ['Archive the app', 'Export the IPA']) {
    const s = j.steps.find((x) => x.name === name);
    if (s === undefined) {
      out.push(`${name}: missing`);
      continue;
    }
    if (secretsIn(s).length > 0 || JSON.stringify(s.env ?? {}).includes('secrets')) out.push(`${name}: holds a secret`);
    for (const secret of IOS_SECRET_ENV_NAMES) if ((s.run ?? '').includes(secret)) out.push(`${name}: names ${secret}`);
    if (/\bsecrets\b/.test(s.run ?? '')) out.push(`${name}: mentions secrets`);
    if (!(s.run ?? '').includes('xcodebuild')) out.push(`${name}: runs no xcodebuild`);
  }
  return out;
}

export const IPA_PATH = '$RUNNER_TEMP/export/App.ipa';
/** The IPA is checked before the upload, the check fails on a missing file, and the upload reads the file the check read. */
export function ipaAsserted(j: Job): string[] {
  const out: string[] = [];
  const check = j.steps.find((s) => s.name === 'Check the IPA before upload');
  const upload = j.steps.findIndex((s) => s.uses?.startsWith('apple-actions/upload-testflight-build@') === true);
  const at = stepIndex(j, 'Check the IPA before upload');
  if (check === undefined || at < 0) return ['no IPA check step'];
  if (upload < 0 || at >= upload) out.push('the IPA is not checked before the upload');
  if (!(check.run ?? '').includes(`test -f "${IPA_PATH}"`)) out.push('the check does not require the file to exist');
  if (j.steps[upload]?.with?.['app-path'] !== '${{ runner.temp }}/export/App.ipa') out.push('the upload reads another path');
  return out;
}
