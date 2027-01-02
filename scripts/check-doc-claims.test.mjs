import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { buildSuffixSet, extractClaims, resolveClaims } from './lib/doc-claims.mjs';

const sourceRoot = dirname(fileURLToPath(import.meta.url));

function fixtureRepo(markdown = null, baseline = null) {
    const root = mkdtempSync(join(tmpdir(), 'app-doc-claims-'));
    mkdirSync(join(root, 'scripts', 'lib'), { recursive: true });
    cpSync(join(sourceRoot, 'check-doc-claims.mjs'), join(root, 'scripts', 'check-doc-claims.mjs'));
    cpSync(join(sourceRoot, 'lib', 'doc-claims.mjs'), join(root, 'scripts', 'lib', 'doc-claims.mjs'));
    writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));
    if (markdown !== null) writeFileSync(join(root, 'README.md'), markdown);
    if (baseline !== null) writeFileSync(join(root, 'scripts', 'doc-claims-baseline.json'), JSON.stringify(baseline));
    execFileSync('git', ['init', root], { stdio: 'ignore' });
    return root;
}

test('extracts repository paths and npm scripts but ignores prose and URLs', () => {
    const text = [
        'See `docs/development.md` and run `npm run test`.',
        '`https://example.com/docs/a.md` `client/server`',
    ].join('\n');
    assert.deepEqual(extractClaims(text).map(({ kind, value }) => `${kind}:${value}`), [
        'path:docs/development.md', 'npm-script:test',
    ]);
});

test('fenced command blocks are checked for npm scripts and package names, not for shell paths', () => {
    const text = [
        '```',
        'npm ci',
        'npm run build; npm run missing-task',
        'npm install @scope/real-package',
        'cp ../outside/secret.md docs/missing.md',
        '```',
    ].join('\n');
    assert.deepEqual(extractClaims(text).map(({ kind, value, line }) => `${kind}:${value}@${line}`), [
        'npm-script:build@3', 'npm-script:missing-task@3', 'package:@scope/real-package@4',
    ]);
});

test('extracts Markdown link targets and backticked scoped packages, ignoring external links and anchors', () => {
    const text = [
        'See [the guide](docs/guides/development.md#setup), [the licence](LICENSE) and [outside](https://example.com/x.md).',
        'The bar is `@capacitor/native-tabs`; a subpath still names its package: `@inspectorhub/field-ui/dist/index.js`.',
        'A same-page [anchor](#setup) and a [mail link](mailto:a@example.com) claim nothing.',
    ].join('\n');
    assert.deepEqual(extractClaims(text).map(({ kind, value }) => `${kind}:${value}`), [
        'link:docs/guides/development.md', 'link:LICENSE',
        'package:@capacitor/native-tabs', 'package:@inspectorhub/field-ui',
    ]);
});

test('resolves package claims against the dependency set and link claims against the document directory', () => {
    const claims = extractClaims('`@scope/real` `@scope/missing` [up](../README.md) [gone](missing.md)');
    const results = resolveClaims(claims, {
        repoRoot: '/repo',
        docFile: '/repo/docs/guide.md',
        packageScripts: () => new Set(),
        packageDeps: new Set(['@scope/real']),
        suffixSet: buildSuffixSet(['README.md']),
        // Exactly the document-relative target: a root-relative reading of
        // ../README.md would land outside the repository and fail here.
        exists: (path) => resolve(path) === resolve('/repo/README.md'),
        canonicalize: (path) => resolve(path),
    });
    assert.deepEqual(results.map(({ ok }) => ok), [true, false, true, false]);
});

test('records source line and npm prefix', () => {
    const [claim] = extractClaims('line one\n`npm --prefix tools run lint`');
    assert.deepEqual([claim.prefix, claim.line], ['tools', 2]);
});

test('resolves tracked path suffixes and real scripts, and reports missing claims', () => {
    const files = ['docs/development.md', 'scripts/check.mjs'];
    const results = resolveClaims(extractClaims('`docs/development.md` `scripts/missing.mjs` `npm run test` `npm run absent`'), {
        repoRoot: 'C:/repo',
        docFile: 'C:/repo/README.md',
        packageScripts: () => new Set(['test']),
        suffixSet: buildSuffixSet(files),
        exists: () => false,
        canonicalize: (path) => resolve(path),
    });
    assert.deepEqual(results.map(({ ok }) => ok), [true, false, true, false]);
});

test('a public repository path cannot resolve outside the repository', () => {
    const [result] = resolveClaims(extractClaims('`../../private/docs/secret.md`'), {
        repoRoot: 'C:/repo', docFile: 'C:/repo/README.md',
        packageScripts: () => null, suffixSet: new Set(), exists: () => true,
    });
    assert.equal(result.ok, false);
});

test('an npm prefix outside the repository cannot resolve an external package script', () => {
    const consulted = [];
    const [result] = resolveClaims(extractClaims('`npm --prefix ../../outside run secret-task`'), {
        repoRoot: 'C:/repo', docFile: 'C:/repo/README.md',
        packageScripts: (dir) => { consulted.push(dir); return new Set(['secret-task']); },
        suffixSet: new Set(),
        canonicalize: (path) => resolve(path),
    });
    assert.equal(result.ok, false);
    assert.deepEqual(consulted, []);
});

test('an in-repository symlink or junction cannot resolve an external package script', () => {
    const root = mkdtempSync(join(tmpdir(), 'app-doc-claims-root-'));
    const outside = mkdtempSync(join(tmpdir(), 'app-doc-claims-outside-'));
    const redirect = join(root, 'redirect');
    const consulted = [];
    const canonicalize = (path) => resolve(path) === resolve(redirect) ? resolve(outside) : resolve(path);
    const [result] = resolveClaims(extractClaims('`npm --prefix redirect run external-task`'), {
        repoRoot: root,
        docFile: join(root, 'README.md'),
        packageScripts: (dir) => { consulted.push(dir); return new Set(['external-task']); },
        suffixSet: new Set(),
        canonicalize,
    });
    assert.equal(result.ok, false);
    assert.deepEqual(consulted, []);
});

test('production realpath containment rejects a real junction to an external package', (t) => {
    const root = mkdtempSync(join(tmpdir(), 'app-doc-claims-junction-root-'));
    const outside = mkdtempSync(join(tmpdir(), 'app-doc-claims-junction-outside-'));
    writeFileSync(join(outside, 'package.json'), JSON.stringify({ scripts: { externalTask: 'node outside.js' } }));
    const junction = join(root, 'redirect');
    try {
        symlinkSync(outside, junction, process.platform === 'win32' ? 'junction' : 'dir');
    } catch (error) {
        if (process.platform === 'win32' && ['EPERM', 'EACCES'].includes(error?.code)) {
            t.skip(`Windows denied creation of a temporary directory junction (${error.code})`);
            return;
        }
        throw error;
    }

    const consulted = [];
    const [result] = resolveClaims(extractClaims('`npm --prefix redirect run externalTask`'), {
        repoRoot: root,
        docFile: join(root, 'README.md'),
        packageScripts: (dir) => {
            consulted.push(dir);
            const file = join(dir, 'package.json');
            return existsSync(file) ? new Set(Object.keys(JSON.parse(readFileSync(file, 'utf8')).scripts ?? {})) : null;
        },
        suffixSet: new Set(),
    });
    assert.equal(result.ok, false);
    assert.deepEqual(consulted, []);
});

test('the checker rejects an empty documentation inventory', () => {
    const root = fixtureRepo();
    const result = spawnSync(process.execPath, [join(root, 'scripts', 'check-doc-claims.mjs')], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /examined 0 Markdown files/);
});

test('the numeric baseline fails when dead claims rise above its ceiling', () => {
    const root = fixtureRepo('See `docs/missing.md`.\n', { maxDead: 0 });
    const result = spawnSync(process.execPath, [join(root, 'scripts', 'check-doc-claims.mjs'), '--baseline'], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /dead claims 1 exceed ceiling 0/);
});

test('the checker reports a documented package that is not a dependency', () => {
    const root = fixtureRepo('The bar is `@capawesome/capacitor-tab-bar`.\n', { maxDead: 0 });
    const result = spawnSync(process.execPath, [join(root, 'scripts', 'check-doc-claims.mjs'), '--baseline'], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /package\t@capawesome\/capacitor-tab-bar/);
});

test('the checker rejects a numeric baseline raised above the base revision', () => {
    const root = fixtureRepo('No references here.\n', { maxDead: 0 });
    execFileSync('git', ['-C', root, 'add', '.']);
    execFileSync('git', ['-C', root, '-c', 'user.name=Docs test', '-c', 'user.email=docs-test@example.invalid', 'commit', '-m', 'seed baseline'], { stdio: 'ignore' });
    writeFileSync(join(root, 'scripts', 'doc-claims-baseline.json'), JSON.stringify({ maxDead: 1 }));
    const result = spawnSync(process.execPath, [join(root, 'scripts', 'check-doc-claims.mjs'), '--baseline', '--against', 'HEAD'], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /baseline ceiling 1 exceeds base ceiling 0/);
});

test('a Markdown link resolves only against its document directory, never a same-named file elsewhere', () => {
    const claims = extractClaims('[readme](README.md) [sibling](guide.md) `docs/testing/guide.md`');
    const results = resolveClaims(claims, {
        repoRoot: '/repo',
        docFile: '/repo/docs/testing/contract.md',
        packageScripts: () => new Set(),
        suffixSet: buildSuffixSet(['README.md', 'docs/testing/guide.md']),
        exists: (path) => [resolve('/repo/README.md'), resolve('/repo/docs/testing/guide.md')].includes(resolve(path)),
        canonicalize: (path) => resolve(path),
    });
    // The link to README.md is dead (docs/testing/README.md does not exist)
    // even though the root README does; the backticked shorthand still counts.
    assert.deepEqual(results.map(({ ok }) => ok), [false, true, true]);
});

test('link titles in every form, parenthesized destinations, and code-span examples', () => {
    const text = [
        '[a](docs/a.md "double") [b](docs/b.md \'single\') [c](docs/c.md (paren title))',
        '[d](docs/file(1).md) [e](<docs/with space.md>) ![img](docs/pic.png)',
        'An example in code: `[x](docs/missing.md)` claims nothing.',
        '[root](/docs/a.md) [home](~/docs/a.md) [proto](//example.com/a.md) claim nothing.',
    ].join('\n');
    assert.deepEqual(extractClaims(text).map(({ kind, value }) => `${kind}:${value}`), [
        'link:docs/a.md', 'link:docs/b.md', 'link:docs/c.md',
        'link:docs/file(1).md', 'link:docs/with space.md', 'link:docs/pic.png',
    ]);
});

test('a longer fence is not closed by a shorter inner fence', () => {
    const text = [
        '````markdown',
        '```',
        'npm run missing-task',
        '```',
        '````',
        'npm run also-missing is prose here, not a fenced command',
    ].join('\n');
    assert.deepEqual(extractClaims(text).map(({ kind, value, line }) => `${kind}:${value}@${line}`), [
        'npm-script:missing-task@3',
    ]);
    const tilde = ['~~~', 'npm run missing-task', '~~~~', 'done'].join('\n');
    assert.deepEqual(extractClaims(tilde).map(({ value }) => value), ['missing-task']);
});
