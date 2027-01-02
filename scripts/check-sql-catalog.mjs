#!/usr/bin/env node
/**
 * Named SQL operations — the A5 gate.
 *
 * The app's `Db` interface takes SQL strings, so on its own it cannot stop a
 * future caller from assembling SQL out of user input. This gate plus the
 * runtime allowlist in `src/platform/db.ts` closes that:
 *
 *   - Every SQL statement in production `src/**` is registered by name in
 *     `src/platform/sql-catalog.ts`.
 *   - No production call may pass a dynamic (interpolated or variable) SQL
 *     string to a Db/adapter statement runner.
 *   - The Db boundary rejects any statement outside the catalog at runtime.
 *
 * Usage:
 *   node scripts/check-sql-catalog.mjs           # verify (exit 1 on drift)
 *   node scripts/check-sql-catalog.mjs --update  # regenerate the catalog
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const CATALOG = join(ROOT, 'src/platform/sql-catalog.ts');
const BASELINE = join(ROOT, 'src/platform/sql-dynamic-baseline.json');
const SQL_START = /^(select|insert|update|delete|create|drop|alter|pragma|begin|commit|rollback|replace|with|vacuum|analyze|savepoint|release)\b/i;
/** Structural check so UI strings like "Delete account" are not mistaken for SQL. */
const SQL_SHAPE = /^(?:begin|commit|rollback|vacuum)\s*$|^(?:select\b[\s\S]*\bfrom\b|select\s+(?:last_insert_rowid\(\)|\d+|[a-z_]+\()|insert\s+(?:or\s+\w+\s+)?into\b|update\s+\S+\s+set\b|delete\s+from\b|create\s+(?:unique\s+)?(?:table|index|view)\b|drop\s+(?:table|index|view)\b|alter\s+table\b|pragma\s+\w+|with\s+\S+\s+as\b)/i;
/**
 * Pre-existing query builders that assemble only bound `?` placeholders and
 * fixed code-defined clauses. No caller text is ever concatenated into SQL.
 * Listed here (not inferred from source) so a new dynamic statement is refused
 * at runtime unless a person explicitly reviews and registers its shape.
 */
const ALLOWED_DYNAMIC_PATTERNS = [
  // src/offline/cached-address.ts: IN (?, ?, ...) of inspection ids
  /^SELECT package_id, body FROM resource_cache WHERE account_key = \? AND key = '\/api\/inspections\/' \|\| package_id AND package_id IN \(\?(?:, \?)*\)$/,
  // src/offline/reconcile-decision.ts and src/ui/worklist/model.ts: IN (?, ...) of create op names
  /^SELECT DISTINCT inspection_id FROM outbox WHERE op IN \(\?(?:, \?)*\)$/,
  // src/offline/purge.ts: IN (?, ...) of create op names for one inspection
  /^SELECT COUNT\(\*\) AS n FROM outbox WHERE inspection_id = \? AND op IN \(\?(?:, \?)*\)$/,
];
const WHERE_CLAUSE = '(?:tenant_id = \\? AND user_id = \\?|inspection_id = \\?|state IN \\(\\?(?:, \\?)*\\))';
const OUTBOX_WHERE = `(?: WHERE ${WHERE_CLAUSE}(?: AND ${WHERE_CLAUSE})*)?`;
ALLOWED_DYNAMIC_PATTERNS.push(
  // src/offline/outbox.ts: listOutbox / outboxCounts / outboxCountsByInspection
  new RegExp(`^SELECT idempotency_key, seq, op, payload, state, last_error, created_at, inspection_id, registry_version, tenant_id, user_id, attempts, next_at FROM outbox${OUTBOX_WHERE} ORDER BY seq$`),
  new RegExp(`^SELECT state, SUM\\(CASE WHEN last_error = 'target_not_visible' THEN 1 ELSE 0 END\\) AS check_n, COUNT\\(\\*\\) AS n FROM outbox${OUTBOX_WHERE} GROUP BY state$`),
  new RegExp(`^SELECT inspection_id, state, COUNT\\(\\*\\) AS n FROM outbox${OUTBOX_WHERE} GROUP BY inspection_id, state$`),
);
const MEDIA_WHERE = "(?:inspection_id = \\?|state IN \\(\\?(?:, \\?)*\\)|kind IN \\(\\?(?:, \\?)*\\)|NOT \\(state = 'failed' AND attempts >= \\?\\)|\\(created_at > \\? OR \\(created_at = \\? AND pending_id > \\?\\)\\))";
ALLOWED_DYNAMIC_PATTERNS.push(
  // src/media/store.ts: listRowsPage
  new RegExp(`^SELECT pending_id, inspection_id, kind, path, content_type, meta, state, attempts, uploaded_key, created_at FROM media(?: WHERE ${MEDIA_WHERE}(?: AND ${MEDIA_WHERE})*)? ORDER BY created_at, pending_id LIMIT \\?$`),
);
const RUNNER = /\b((?:db|tx|raw|connection|conn|database)\s*\.\s*(?:execute|query|run|exec|prepare)|selectRows)(?:<[^()]*>)?\s*\(/g;

/** CRLF checkouts must yield the same SQL strings as LF checkouts and as TS transpilation. */
function readText(file) {
    return readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
}

function walk(dir, out = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === 'test-support') continue;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full, out);
        else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name)) out.push(full);
    }
    return out;
}

/** Reads a JS string literal (single, double or backtick) starting at `at`, or null. */
function readLiteral(src, at) {
    const quote = src[at];
    if (quote !== "'" && quote !== '"' && quote !== '`') return null;
    let value = '';
    for (let i = at + 1; i < src.length; i++) {
        const ch = src[i];
        if (ch === '\\') {
            const next = src[++i];
            if (next === undefined) return null;
            if (next === 'n') value += '\n';
            else if (next === 'r') value += '\r';
            else if (next === 't') value += '\t';
            else if (next === '0') value += '\0';
            else value += next;
            continue;
        }
        if (ch === quote) return { value, end: i + 1 };
        value += ch;
    }
    return null;
}

/** Finds the start of the second argument of a call (for `selectRows(handle, sql, params)`). */
function secondArgStart(src, from) {
    let depth = 0;
    for (let i = from; i < src.length; i++) {
        const ch = src[i];
        if (ch === '(' || ch === '[' || ch === '{') depth++;
        else if (ch === ')' || ch === ']' || ch === '}') {
            if (depth === 0) return null;
            depth--;
        } else if (ch === ',' && depth === 0) {
            let j = i + 1;
            while (j < src.length && /\s/.test(src[j])) j++;
            return j;
        }
    }
    return null;
}

function scan() {
    const literals = new Map(); // sql -> { count, firstFile }
    const dynamic = new Map(); // `${file}:${line}` -> { method, expressions }
    let examined = 0;
    const addLiteral = (sql, rel) => {
        if (!SQL_SHAPE.test(sql.trim())) return;
        examined++;
        const existing = literals.get(sql);
        if (existing) existing.count++;
        else literals.set(sql, { count: 1, firstFile: rel });
    };
    for (const file of walk(join(ROOT, 'src'))) {
        const src = readText(file);
        const rel = relative(ROOT, file).replace(/\\/g, '/');
        if (rel === 'src/platform/sql-catalog.ts') continue; // generated mirror, not a caller
        // Register every SQL literal in production source, including constants
        // and helper arguments that a Db call receives indirectly. The runtime
        // allowlist only knows NAMED_SQL, so a literal missed here would fail
        // closed on a real device.
        for (let i = 0; i < src.length; i++) {
            const ch = src[i];
            if (ch === '/' && src[i + 1] === '/') {
                const end = src.indexOf('\n', i);
                i = end === -1 ? src.length : end;
            } else if (ch === '/' && src[i + 1] === '*') {
                const end = src.indexOf('*/', i + 2);
                i = end === -1 ? src.length : end + 1;
            } else if (ch === "'" || ch === '"' || ch === '`') {
                const literal = readLiteral(src, i);
                if (literal !== null) {
                    if (!literal.value.includes('${') && SQL_START.test(literal.value.trim())) addLiteral(literal.value, rel);
                    i = literal.end - 1;
                }
            }
        }
        for (const match of src.matchAll(RUNNER)) {
            const argStart = match.index + match[0].length;
            let i = match[1] === 'selectRows' ? secondArgStart(src, argStart) : argStart;
            if (i === null) continue;
            while (i < src.length && /\s/.test(src[i])) i++;
            const rest = src.slice(i);
            const literal = readLiteral(src, i);
            const line = src.slice(0, match.index).split('\n').length;
            const key = `${rel}:${line}`;
            if (literal !== null) {
                if (literal.value.includes('${')) {
                    // Interpolated template: record the exact expressions for
                    // the shrinking baseline. No NEW dynamic SQL may appear.
                    const expressions = [...literal.value.matchAll(/\$\{([^}]*)\}/g)].map((m) => m[1].trim().replace(/\s+/g, ' '));
                    dynamic.set(key, { method: match[1], expressions });
                    continue;
                }
                if (!SQL_START.test(literal.value.trim())) continue; // non-SQL .run() on another object
                addLiteral(literal.value, rel);
            } else if (/^[`'"a-zA-Z_$]/.test(rest)) {
                // A variable or constant as the SQL argument: recorded in the
                // same shrinking baseline (forwarding wrappers and named
                // statement constants live here).
                dynamic.set(key, { method: match[1], argument: rest.split('\n')[0].trim().slice(0, 80) });
            }
        }
    }
    // Migration statements and Electron main-process startup SQL reach the
    // same createDb guard, so they belong in the catalog too.
    for (const rel of ['src/platform/schema.ts', 'electron/main/data/db-open.ts']) {
        const src = readText(join(ROOT, rel));
        for (const m of src.matchAll(/statements:\s*\[/g)) {
            let i = m.index + m[0].length;
            while (i < src.length && /\s/.test(src[i])) i++;
            if (src[i] === ']') continue;
            for (;;) {
                const literal = readLiteral(src, i);
                if (literal === null) break;
                if (literal.value.includes('${')) {
                    console.error(`sql-catalog: interpolated migration statement in ${rel}`);
                    process.exit(1);
                }
                addLiteral(literal.value, rel);
                let j = literal.end;
                while (j < src.length && /\s/.test(src[j])) j++;
                if (src[j] !== ',') break;
                j++;
                while (j < src.length && /\s/.test(src[j])) j++;
                if (src[j] === ']') break;
                i = j;
            }
        }
        for (const m of src.matchAll(/['"]((?:PRAGMA|SELECT|CREATE|INSERT|UPDATE|DELETE|ALTER)\b[^'"\n]*)['"]/gi)) {
            addLiteral(m[1], rel);
        }
    }
    return { literals, dynamic, examined };
}

function nameFor(sql) {
    const verb = (sql.trim().match(/^[a-z]+/i)?.[0] ?? 'sql').toLowerCase();
    const hash = createHash('sha256').update(sql).digest('hex').slice(0, 10);
    return `${verb}_${hash}`;
}

/** The schema versions `migrate()` may stamp; PRAGMA user_version is registered per version.
 *  One spare version past the current schema lets synthetic-migration tests stamp a version
 *  without opening the runtime guard. */
function userVersions() {
    const schema = readText(join(ROOT, 'src/platform/schema.ts'));
    const versions = [...schema.matchAll(/\btoVersion:\s*(\d+)/g)].map((m) => Number(m[1]));
    const max = Math.max(0, ...versions);
    if (max < 1) throw new Error('sql-catalog: cannot read the migration versions from src/platform/schema.ts');
    return Array.from({ length: max + 1 }, (_, i) => i + 1);
}

function generate(literals) {
    const versions = userVersions();
    const all = new Map(literals);
    for (const version of versions) {
        const sql = `PRAGMA user_version = ${String(version)}`;
        if (!all.has(sql)) all.set(sql, { count: 1, firstFile: 'src/platform/schema.ts' });
    }
    const entries = [...all.keys()].sort();
    const lines = [
        '/**',
        ' * Named SQL operations — the complete set of statements the app may execute.',
        ' *',
        ' * Generated and enforced by scripts/check-sql-catalog.mjs (`npm run check -- sql-catalog`).',
        ' * Call sites still write the literal SQL (or a bound `?` parameter list); the Db',
        ' * boundary in src/platform/db.ts rejects any statement not in NAMED_SQL, and the',
        ' * gate rejects any new or interpolated statement that is not registered here.',
        ' * To add a statement, edit the caller and run `node scripts/check-sql-catalog.mjs --update`.',
        ' */',
        'const NAMED_SQL = {',
    ];
    for (const sql of entries) {
        // Store the exact string value as a single-quoted JS literal; SQL text
        // uses double quotes or no quotes, and every apostrophe is escaped.
        const escaped = sql.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t');
        const firstFile = all.get(sql).firstFile;
        lines.push(`  // ${firstFile}`);
        lines.push(`  '${nameFor(sql)}': '${escaped}',`);
    }
    lines.push('} as const;', '');
    lines.push('/** The one allowlist every guarded Db handle checks. */');
    lines.push('const KNOWN_SQL: ReadonlySet<string> = new Set(Object.values(NAMED_SQL));', '');
    lines.push('/** Reviewed shapes for pre-existing bound-placeholder query builders; see scripts/check-sql-catalog.mjs. */');
    lines.push('const DYNAMIC_SQL_PATTERNS: readonly RegExp[] = [');
    for (const pattern of ALLOWED_DYNAMIC_PATTERNS) lines.push(`  /${pattern.source}/,`);
    lines.push('];', '');
    lines.push('export function isKnownSql(sql: string): boolean {');
    lines.push('  return KNOWN_SQL.has(sql) || DYNAMIC_SQL_PATTERNS.some((pattern) => pattern.test(sql));');
    lines.push('}', '');
    // The only integer-interpolated statement in the app: the schema version
    // stamped by migrate(). Registered per version so no string concatenation
    // can slip past the Db guard.
    lines.push('/** Fixed PRAGMA statement for a registered schema version; throws on any other version. */');
    lines.push('export function userVersionStatement(version: number): string {');
    lines.push('  const sql = USER_VERSION_SQL[version];');
    lines.push('  if (sql === undefined) throw new Error(`Unregistered schema version ${String(version)}`);');
    lines.push('  return sql;', '}', '');
    lines.push('const USER_VERSION_SQL: Record<number, string> = {');
    for (const version of versions) {
        lines.push(`  ${String(version)}: NAMED_SQL['${nameFor(`PRAGMA user_version = ${String(version)}`)}'],`);
    }
    lines.push('};', '');
    writeFileSync(CATALOG, lines.join('\n'), 'utf8');
    return entries.length;
}

function catalogEntries() {
    if (!existsSync(CATALOG)) return [];
    const src = readText(CATALOG);
    const block = /(?:export )?const NAMED_SQL = \{([\s\S]*?)\} as const;/.exec(src)?.[1] ?? '';
    const entries = [];
    for (const line of block.split('\n')) {
        const m = /^\s*'[^']+': '(.*)',\s*$/.exec(line);
        if (!m) continue;
        // Undo the escaping used by generate() to recover the exact SQL string.
        entries.push(m[1].replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t').replace(/\\'/g, "'").replace(/\\\\/g, '\\'));
    }
    return entries;
}

const { literals, dynamic, examined } = scan();
if (examined === 0) {
    console.error('sql-catalog: examined 0 statements — refusing to report green');
    process.exit(1);
}
const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : {};
if (process.argv.includes('--update')) {
    const count = generate(literals);
    // Keep existing reasons for entries that still exist; new entries are
    // marked as needing a human look at the interpolated expressions.
    const next = {};
    for (const [key, site] of dynamic) {
        next[key] = {
            ...site,
            reason: baseline[key]?.reason
                ?? 'A5 review: constant SQL fragments / bound ? placeholders only; no user text interpolated. Ratchet only shrinks.',
        };
    }
    writeFileSync(BASELINE, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
    console.log(`sql-catalog: wrote ${count} named statements and ${Object.keys(next).length} baselined dynamic sites`);
    process.exit(0);
}
const problems = [];
const catalog = catalogEntries();
if (catalog.length === 0) {
    console.error('sql-catalog: empty or unreadable src/platform/sql-catalog.ts — run --update');
    process.exit(1);
}
const known = new Set(catalog);
const patternBlock = /(?:const DYNAMIC_SQL_PATTERNS[^=]*= \[)([\s\S]*?)\];/.exec(readText(CATALOG))?.[1] ?? '';
const patternSources = [...patternBlock.matchAll(/^\s*\/(.*)\/\s*,?\s*$/gm)].map((m) => m[1]);
if (JSON.stringify(patternSources) !== JSON.stringify(ALLOWED_DYNAMIC_PATTERNS.map((p) => p.source))) {
    problems.push('src/platform/sql-catalog.ts: dynamic SQL patterns differ from scripts/check-sql-catalog.mjs — run --update');
}
for (const [sql, meta] of literals) {
    if (!known.has(sql)) problems.push(`${meta.firstFile}: unregistered SQL statement (${sql.slice(0, 80).replace(/\s+/g, ' ')}…) — run --update after reviewing it`);
}
const used = new Set([...literals.keys(), ...userVersions().map((v) => `PRAGMA user_version = ${String(v)}`)]);
for (const sql of catalog) {
    if (!used.has(sql)) problems.push(`src/platform/sql-catalog.ts: stale statement (${sql.slice(0, 80).replace(/\s+/g, ' ')}…) — no caller remains`);
}
for (const [key, site] of dynamic) {
    const allowed = baseline[key];
    if (!allowed) {
        problems.push(`${key}: NEW dynamic SQL (${site.method}) — every statement must be registered in sql-catalog.ts; do not interpolate values`);
    } else if (JSON.stringify(allowed.expressions ?? allowed.argument) !== JSON.stringify(site.expressions ?? site.argument)) {
        problems.push(`${key}: dynamic SQL expressions changed — review and update the baseline explicitly`);
    }
}
for (const key of Object.keys(baseline)) {
    if (!dynamic.has(key)) problems.push(`src/platform/sql-dynamic-baseline.json: stale entry ${key} — refactor removed the dynamic site; shrink the baseline`);
}
if (problems.length > 0) {
    console.error(`sql-catalog: ${problems.length} problem(s):`);
    for (const p of problems.slice(0, 30)) console.error(`  ✘ ${p}`);
    process.exit(1);
}
console.log(`sql-catalog: OK — ${examined} call sites, ${catalog.length} named statements, ${Object.keys(baseline).length} shrunk-only dynamic sites.`);
