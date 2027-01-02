/**
 * Extract and resolve repository path, npm script and package claims from
 * Markdown. Keep this small repository-local copy in sync with the
 * InspectorHub superproject's documentation claim checker. Public
 * documentation resolves against this repository only.
 *
 * Claims come from backticked tokens and Markdown link targets in prose, and
 * from the commands inside fenced blocks: a fenced `npm run` names a script
 * that must exist, and a scoped package name (`@scope/name`) anywhere must be
 * a dependency in package.json. Other fenced text is not checked: shell
 * examples carry placeholders and paths outside this repository.
 */
import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';

const KNOWN_ROOTS = /^(?:\.?[A-Za-z0-9_-]+\/)*(?:docs|apps|scripts|server|app|packages|tests|\.githooks|\.github|migrations|workers|public)\//;
const HAS_EXT = /\.[A-Za-z0-9]{1,8}$/;
const PATHISH = /^[\w.@/-]+$/;
const UNTRACKED_ROOTS = /^(?:node_modules|dist(?:-[^/]+)?|build|coverage|test-results|playwright-report|\.wrangler|\.types)\//;
const NPM = /^npm\s+(?:--prefix[ =](\S+)\s+)?run\s+([A-Za-z0-9:_.-]+)/;
const NPM_ANYWHERE = /\bnpm\s+(?:--prefix[ =](\S+)\s+)?run\s+([A-Za-z0-9:_.-]+)/g;
const SCOPED_PACKAGE = /^@([a-z0-9][a-z0-9._-]*)\/([a-z0-9][a-z0-9._-]*)(?:\/.*)?$/;
const SCOPED_PACKAGE_ANYWHERE = /@([a-z0-9][a-z0-9._-]*)\/([a-z0-9][a-z0-9._-]*)/g;
const MARKDOWN_LINK = /!?\[[^\]]*\]\((<[^>\s]+>|[^)\s]+)(?:\s+"[^"]*")?\)/g;

function canonicalizeWithMissingPath(candidate) {
    let probe = resolve(candidate);
    const suffix = [];
    while (true) {
        try {
            return resolve(realpathSync(probe), ...suffix);
        } catch (error) {
            if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') return null;
            const parent = dirname(probe);
            if (parent === probe) return null;
            suffix.unshift(basename(probe));
            probe = parent;
        }
    }
}

function isInsideRepo(repoRoot, target, canonicalize) {
    const realRoot = canonicalize(repoRoot);
    const realTarget = canonicalize(target);
    if (!realRoot || !realTarget) return false;
    const rel = relative(realRoot, realTarget);
    return !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`);
}

export function extractClaims(text) {
    const claims = [];
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
    let inFence = false;
    lines.forEach((line, i) => {
        if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; return; }
        if (inFence) {
            for (const match of line.matchAll(NPM_ANYWHERE)) {
                claims.push({ kind: 'npm-script', value: match[2], prefix: match[1] ?? null, line: i + 1 });
            }
            for (const match of line.matchAll(SCOPED_PACKAGE_ANYWHERE)) {
                claims.push({ kind: 'package', value: `@${match[1]}/${match[2]}`, prefix: null, line: i + 1 });
            }
            return;
        }
        for (const match of line.matchAll(MARKDOWN_LINK)) {
            const target = match[1].replace(/^<|>$/g, '').split('#')[0].split('?')[0];
            if (target === '' || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//')) continue;
            claims.push({ kind: 'path', value: target, prefix: null, line: i + 1 });
        }
        for (const match of line.matchAll(/`([^`\n]+)`/g)) {
            const token = match[1].trim();
            const npm = token.match(NPM);
            if (npm) {
                claims.push({ kind: 'npm-script', value: npm[2], prefix: npm[1] ?? null, line: i + 1 });
                continue;
            }
            const scoped = token.match(SCOPED_PACKAGE);
            if (scoped) {
                claims.push({ kind: 'package', value: `@${scoped[1]}/${scoped[2]}`, prefix: null, line: i + 1 });
                continue;
            }
            if (token.includes('://') || token.startsWith('/') || token.startsWith('~') || token.startsWith('@')) continue;
            if (/[ *<>{}$|\s]/.test(token)) continue;
            const value = token.replace(/:\d+(?:-\d+)?$/, '').replace(/#[\w-]+$/, '');
            if (/^(?:\.[A-Za-z0-9]+\/?)+$/.test(value)) continue;
            if (!value.includes('/') || !PATHISH.test(value) || UNTRACKED_ROOTS.test(value)) continue;
            if (!(KNOWN_ROOTS.test(value) || HAS_EXT.test(value))) continue;
            claims.push({ kind: 'path', value, prefix: null, line: i + 1 });
        }
    });
    return claims;
}

export function buildSuffixSet(trackedFiles) {
    const set = new Set();
    for (const file of trackedFiles) {
        const segments = file.split('/');
        for (let i = 0; i < segments.length; i++) {
            set.add(segments.slice(i).join('/'));
            for (let j = i + 1; j < segments.length; j++) set.add(`${segments.slice(i, j).join('/')}/`);
        }
    }
    return set;
}

export function resolveClaims(claims, { repoRoot, docFile, packageScripts, packageDeps = null, suffixSet, exists = existsSync, canonicalize = canonicalizeWithMissingPath }) {
    return claims.map((claim) => {
        if (claim.kind === 'path') {
            const insideRepo = (base) => {
                const target = resolve(base, claim.value);
                return isInsideRepo(repoRoot, target, canonicalize) && exists(target);
            };
            const ok = insideRepo(repoRoot) || insideRepo(resolve(docFile, '..')) || suffixSet.has(claim.value);
            return { claim, ok };
        }
        if (claim.kind === 'package') {
            return { claim, ok: packageDeps?.has(claim.value) ?? false };
        }
        const packageRoot = claim.prefix ? resolve(repoRoot, claim.prefix) : repoRoot;
        if (!isInsideRepo(repoRoot, packageRoot, canonicalize)) {
            return { claim, ok: false };
        }
        return { claim, ok: packageScripts(packageRoot)?.has(claim.value) ?? false };
    });
}
