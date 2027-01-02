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

/**
 * The inline-link destinations on one line. A small scanner rather than one
 * regex, because the grammar defeats a regex: destinations may carry balanced
 * parentheses, titles may be double-quoted, single-quoted or parenthesized,
 * an angle-bracket destination may hold spaces, and link-shaped text inside
 * an inline code span is an example, not a link.
 */
function linkDestinations(line) {
    const destinations = [];
    let i = 0;
    while (i < line.length) {
        const char = line[i];
        if (char === '`') {
            // Skip the whole code span: a run of backticks closes on a run of
            // the same length; an unclosed run is literal text.
            let run = 0;
            while (line[i + run] === '`') run++;
            const close = line.indexOf('`'.repeat(run), i + run);
            i = close === -1 ? i + run : close + run;
            continue;
        }
        if (char !== '[') { i++; continue; }
        // Link text up to the matching bracket (nested brackets balance).
        let depth = 0;
        let j = i;
        for (; j < line.length; j++) {
            if (line[j] === '[') depth++;
            else if (line[j] === ']' && --depth === 0) break;
        }
        if (j >= line.length || line[j + 1] !== '(') { i++; continue; }
        let k = j + 2;
        while (k < line.length && /\s/.test(line[k])) k++;
        let destination = null;
        if (line[k] === '<') {
            const end = line.indexOf('>', k + 1);
            if (end === -1) { i = j + 1; continue; }
            destination = line.slice(k + 1, end);
            k = end + 1;
        } else {
            const start = k;
            let parens = 0;
            for (; k < line.length; k++) {
                const c = line[k];
                if (c === '(') parens++;
                else if (c === ')') { if (parens === 0) break; parens--; }
                else if (/\s/.test(c) && parens === 0) break;
            }
            destination = line.slice(start, k);
        }
        // Optional title, then the closing parenthesis.
        while (k < line.length && /\s/.test(line[k])) k++;
        const opener = line[k];
        if (opener === '"' || opener === "'") {
            const end = line.indexOf(opener, k + 1);
            if (end === -1) { i = j + 1; continue; }
            k = end + 1;
        } else if (opener === '(') {
            const end = line.indexOf(')', k + 1);
            if (end === -1) { i = j + 1; continue; }
            k = end + 1;
        }
        while (k < line.length && /\s/.test(line[k])) k++;
        if (line[k] !== ')') { i = j + 1; continue; }
        destinations.push(destination);
        i = k + 1;
    }
    return destinations;
}

export function extractClaims(text) {
    const claims = [];
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
    // The open fence's marker and length: a four-backtick block may contain
    // three-backtick lines, and only a closing fence of the same marker, at
    // least as long and with no info string, ends it.
    let fence = null;
    lines.forEach((line, i) => {
        const fenceMatch = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
        if (fenceMatch) {
            const [, marker, info] = fenceMatch;
            if (fence === null) {
                // A backtick fence's info string cannot itself hold backticks.
                if (marker[0] === '~' || !info.includes('`')) { fence = { char: marker[0], length: marker.length }; return; }
            } else if (marker[0] === fence.char && marker.length >= fence.length && info.trim() === '') {
                fence = null;
                return;
            }
        }
        if (fence !== null) {
            for (const match of line.matchAll(NPM_ANYWHERE)) {
                claims.push({ kind: 'npm-script', value: match[2], prefix: match[1] ?? null, line: i + 1 });
            }
            for (const match of line.matchAll(SCOPED_PACKAGE_ANYWHERE)) {
                claims.push({ kind: 'package', value: `@${match[1]}/${match[2]}`, prefix: null, line: i + 1 });
            }
            return;
        }
        for (const destination of linkDestinations(line)) {
            let target = destination.split('#')[0].split('?')[0];
            try { target = decodeURIComponent(target); } catch { /* a literal % in the name */ }
            // External, protocol-relative, root-relative and home-relative
            // targets name nothing in this repository (the backticked-path
            // logic below skips the same shapes).
            if (target === '' || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('/') || target.startsWith('~')) continue;
            claims.push({ kind: 'link', value: target, prefix: null, line: i + 1 });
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
        if (claim.kind === 'path' || claim.kind === 'link') {
            const insideRepo = (base) => {
                const target = resolve(base, claim.value);
                return isInsideRepo(repoRoot, target, canonicalize) && exists(target);
            };
            // A Markdown link resolves against its own document's directory
            // and nowhere else: a same-named file elsewhere in the tree does
            // not make the rendered link work. A backticked path claim is
            // prose shorthand, so the repository root and tracked suffixes
            // count for it.
            const ok = claim.kind === 'link'
                ? insideRepo(resolve(docFile, '..'))
                : insideRepo(repoRoot) || insideRepo(resolve(docFile, '..')) || suffixSet.has(claim.value);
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
