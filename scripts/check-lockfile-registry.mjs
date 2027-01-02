#!/usr/bin/env node
/**
 * Lockfile registry guard.
 *
 * Fails (exit 1) unless every entry in `package-lock.json` has provenance
 * this repository chose:
 *
 *   - registry packages: `resolved` is an https URL on registry.npmjs.org
 *     AND an `integrity` hash is recorded;
 *   - the root project and workspace links: no `resolved`, by construction;
 *   - anything else (git+*, file:, another host, plaintext http, a registry
 *     package with no resolved/integrity at all): a finding, unless the
 *     exact path + resolved pair is registered in REGISTERED_NON_REGISTRY
 *     below with a reason.
 *
 * ## Why this is a gate and not a note
 *
 * Whichever registry you install from is the one npm writes into every
 * `resolved` field, and it does so silently. A contributor behind a regional
 * mirror produces a correct, working lockfile whose URLs point at that mirror,
 * and nothing in the normal loop complains -- the install succeeded, the tests
 * pass, the diff looks like noise in a file nobody reads line by line.
 *
 * This lockfile is what CI installs from, and CI runs on GitHub's hosted
 * runners. A regional mirror committed here points those runners at an origin
 * nobody chose for them, on every job. Measured 2026-09-09: ALL 260 entries had
 * drifted onto one — this repository had no entry left on the public registry
 * at all — and the only reason it surfaced was the same fix landing in the
 * engine repository, where the lockfile is also public.
 *
 * Entries with NO resolved/integrity are the same hole in another shape:
 * `npm ci` falls back to whatever registry is configured on the machine and
 * verifies nothing. Measured 2027-01-02: 6 bundled entries under
 * @tailwindcss/oxide-wasm32-wasi sat in this lockfile with neither field and
 * no gate existed here at all. They now carry official resolved + integrity,
 * and the gate fails if any entry regresses.
 *
 * A future legitimate git dependency is not blanket-exempt: register its
 * exact path and resolved URL (commit-pinned, `#<40-hex>`) in
 * REGISTERED_NON_REGISTRY with the reason, so the allowance is reviewed
 * like code instead of inferred from a URL scheme.
 *
 * Do not "fix" a failure by deleting the lockfile and reinstalling. On Windows
 * that re-resolves optional dependencies for the host platform only and drops
 * the linux binaries the ubuntu CI runner needs -- swapping a cosmetic problem
 * for a broken build.
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The one host a published lockfile may name. */
export const OFFICIAL_HOST = 'registry.npmjs.org';

/**
 * Reviewed non-registry allowances, exact path + resolved. Empty today:
 * every entry resolves to the official registry.
 */
export const REGISTERED_NON_REGISTRY = [];

/**
 * Classify every lockfile entry. `allowances` is a list of
 * { path, resolved, reason } exact pairs (registered git/file deps and the
 * vendored tarball). Returns buckets; every bucket but `ok`/`exempt`/
 * `allowed` is a finding.
 */
const SRI = /^sha(256|384|512)-[A-Za-z0-9+/]+={0,2}(\s+sha(256|384|512)-[A-Za-z0-9+/]+={0,2})*$/;
export function isSriHash(value) {
    return typeof value === 'string' && SRI.test(value.trim());
}

const GIT_SOURCE = /^(git\+|git:|github:|gitlab:|bitbucket:)/;

export function classifyLockfile(lock, allowances = REGISTERED_NON_REGISTRY) {
    const packages = (lock && lock.packages) || {};
    const out = {
        ok: [], exempt: [], allowed: [],
        otherHost: [], insecure: [], missingProvenance: [], unregistered: [],
        staleAllowances: [],
    };
    const usedAllowances = new Set();
    for (const [path, pkg] of Object.entries(packages)) {
        const entry = { path, resolved: pkg?.resolved, integrity: pkg?.integrity };
        if (path === '' || pkg?.link === true) { out.exempt.push(entry); continue; }
        const allowance = allowances.findIndex(
            (a) => a.path === path && typeof a.resolved === 'string' && a.resolved !== ''
                && typeof a.reason === 'string' && a.reason !== ''
                && a.resolved === entry.resolved);
        if (allowance !== -1) {
            usedAllowances.add(allowance);
            out.allowed.push({ ...entry, reason: allowances[allowance].reason });
            continue;
        }
        if (typeof entry.resolved !== 'string' || entry.resolved === '') {
            // A real package with no provenance: npm ci re-resolves it from
            // the machine's configured registry with no integrity check.
            out.missingProvenance.push(entry);
            continue;
        }
        let url;
        try { url = new URL(entry.resolved); } catch { url = null; }
        if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
            // git+ssh://, file:, github: shorthand, unparseable: not the
            // registry, and not registered above.
            out.unregistered.push(entry);
            continue;
        }
        if (url.username || url.password) {
            out.unregistered.push({ ...entry, note: 'resolved URL carries credentials' });
            continue;
        }
        if (url.protocol !== 'https:' || !isSriHash(entry.integrity)) {
            out.insecure.push({ ...entry, host: url.host, protocol: url.protocol });
            continue;
        }
        if (url.host !== OFFICIAL_HOST) {
            out.otherHost.push({ ...entry, host: url.host });
            continue;
        }
        out.ok.push(entry);
    }
    allowances.forEach((a, i) => {
        if (!usedAllowances.has(i)) out.staleAllowances.push(a);
        // A registered git allowance must be commit-pinned, or it is a
        // floating branch wearing a reviewed costume.
        if (GIT_SOURCE.test(a.resolved ?? '') && !/#[0-9a-f]{40}$/.test(a.resolved)) {
            out.unregistered.push({
                path: a.path, resolved: a.resolved,
                note: 'registered git allowance is not pinned to a full commit sha',
            });
        }
    });
    return out;
}

/**
 * Reviewed npm overrides, exact key + value + reason. An override forces a
 * version the dependent did not declare; each one is a deliberate deviation
 * and is registered here so adding one is reviewed like code. Values must
 * be caret ranges: an open `>=` range re-resolves across majors whenever
 * anyone runs a plain install.
 */
export const REGISTERED_OVERRIDES = [
    { key: 'tar@<8.0.0', value: '^8.1.8', reason: 'security bump past the declared range' },
    { key: 'minimatch@>=7.0.0 <11.0.8', value: '^11.0.13', reason: 'security bump past the declared range' },
    { key: 'semver@>=7.0.0 <7.8.6', value: '^7.8.6', reason: 'security bump past the declared range' },
    { key: 'node-gyp@<13.0.0', value: '^13.2.0', reason: 'security bump past the declared range' },
];

export function overrideProblemsFor(overrides, registered = REGISTERED_OVERRIDES) {
    const problems = [];
    for (const [key, value] of Object.entries(overrides)) {
        if (typeof value !== 'string' || !/^\^\d+\.\d+\.\d+$/.test(value)) {
            problems.push({ key, value, note: 'not a caret range' });
            continue;
        }
        if (!registered.some((r) => r.key === key && r.value === value)) {
            problems.push({ key, value, note: 'not in REGISTERED_OVERRIDES' });
        }
    }
    for (const r of registered) {
        if (overrides[r.key] !== r.value) {
            problems.push({ key: r.key, value: r.value, note: 'registered but no longer in package.json — delete it' });
        }
    }
    return problems;
}

function main() {
    const lockPath = join(ROOT, 'package-lock.json');
    if (!existsSync(lockPath)) {
        console.error('[lockfile-registry] package-lock.json not found — refusing to report a pass.');
        process.exit(1);
    }
    let lock;
    try {
        lock = JSON.parse(readFileSync(lockPath, 'utf8'));
    } catch (e) {
        console.error(`[lockfile-registry] could not parse package-lock.json: ${e.message}`);
        process.exit(1);
    }
    const allowances = REGISTERED_NON_REGISTRY;
    const c = classifyLockfile(lock, allowances);
    const examined = c.ok.length + c.allowed.length + c.otherHost.length
        + c.insecure.length + c.missingProvenance.length + c.unregistered.length;
    if (examined === 0) {
        console.error('[lockfile-registry] no package entries examined — the lockfile shape is not what '
            + 'this gate knows how to read. Refusing to report a pass on a file it did not measure.');
        process.exit(1);
    }
    console.log('[lockfile-registry]');
    console.log(`  entries examined       : ${examined}`);
    console.log(`  on ${OFFICIAL_HOST}   : ${c.ok.length}`);
    console.log(`  registered non-registry: ${c.allowed.length} (${c.allowed.map((e) => e.path).join(', ') || 'none'})`);
    console.log(`  root / workspace links : ${c.exempt.length}`);
    console.log(`  on another host        : ${c.otherHost.length}`);
    console.log(`  http / no integrity    : ${c.insecure.length}`);
    console.log(`  no resolved/integrity  : ${c.missingProvenance.length}`);
    console.log(`  unregistered source    : ${c.unregistered.length}`);

    let failed = false;
    const report = (title, list, fmt) => {
        if (!list.length) return;
        failed = true;
        console.error(`\n  ✘ ${title}:`);
        for (const e of list.slice(0, 10)) console.error(`      ${fmt(e)}`);
        if (list.length > 10) console.error(`      … and ${list.length - 10} more`);
    };
    report('registry packages with no resolved/integrity (npm ci would re-resolve '
        + 'them from the configured registry, unverified)', c.missingProvenance, (e) => e.path);
    report('resolved entries that are plaintext http or carry no integrity hash',
        c.insecure, (e) => `${e.path}  ${e.resolved}${e.integrity ? '' : '  (no integrity)'}`);
    report('non-registry sources that are not registered in REGISTERED_NON_REGISTRY '
        + '(exact path + resolved + reason; git deps must be commit-pinned)',
        c.unregistered, (e) => `${e.path}  ${e.resolved}${e.note ? `  (${e.note})` : ''}`);
    report('stale allowances (registered but no longer in the lockfile — delete them)',
        c.staleAllowances, (a) => `${a.path}  ${a.resolved}`);
    if (c.otherHost.length) {
        failed = true;
        const byHost = new Map();
        for (const e of c.otherHost) {
            if (!byHost.has(e.host)) byHost.set(e.host, []);
            byHost.get(e.host).push(e.path);
        }
        console.error('\n  ✘ this lockfile is what CI installs from, on runners that did not choose this origin.');
        for (const [host, paths] of byHost) {
            console.error(`\n  ${host} — ${paths.length} entr${paths.length === 1 ? 'y' : 'ies'}, first few:`);
            for (const p of paths.slice(0, 5)) console.error(`      ${p}`);
            if (paths.length > 5) console.error(`      … and ${paths.length - 5} more`);
        }
        console.error(`\n  Fix — a textual substitution, NOT a reinstall. The tarballs are byte-identical,`);
        console.error(`  so only the host changes and every integrity hash still verifies:`);
        for (const host of byHost.keys()) {
            console.error(`      sed -i 's|https://${host}/|https://${OFFICIAL_HOST}/|g' package-lock.json`);
        }
        console.error(`\n  Then confirm with \`npm ci\`. Do NOT delete the lockfile and reinstall: on Windows`);
        console.error('  that re-resolves optional deps for the host platform and drops the linux binaries CI needs.');
    }
    const overrideProblems = overrideProblemsFor(
        JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).overrides ?? {});
    report('overrides that are not registered, or not caret-ranged '
        + '(an open range re-resolves across majors on the next install)',
        overrideProblems, (e) => `${e.key} -> ${e.value} (${e.note})`);
    if (failed) process.exit(1);
    console.log(`  OK — every entry names ${OFFICIAL_HOST} with integrity, or is registered.`);
}

import { pathToFileURL } from 'node:url';
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
