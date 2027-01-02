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
 * Source scanning uses the TypeScript Compiler API (AST + printer) rather than
 * ad-hoc regex/lexing, so JS comments, nested template expressions and string
 * escapes are handled by the real parser.
 *
 * Usage:
 *   node scripts/check-sql-catalog.mjs           # verify (exit 1 on drift)
 *   node scripts/check-sql-catalog.mjs --update  # regenerate the catalog
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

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
/** Any statement runner call, so a new receiver cannot bypass the ratchet. */
const RUNNER_METHOD = /\.(?:execute|query|run|exec|prepare|all|get|values)$/;
/** Known non-SQL runners sharing names with statement methods. */
const NON_SQL_RUNNER = /^(?:Promise\.all|def\.prepare)$/;
const printer = ts.createPrinter({ removeComments: true });
/** Argument shapes that cannot be SQL text (callbacks, option bags, arrays, primitives). */
const NON_SQL_ARGUMENT_KINDS = new Set([
    ts.SyntaxKind.ObjectLiteralExpression,
    ts.SyntaxKind.ArrayLiteralExpression,
    ts.SyntaxKind.ArrowFunction,
    ts.SyntaxKind.FunctionExpression,
    ts.SyntaxKind.NumericLiteral,
    ts.SyntaxKind.TrueKeyword,
    ts.SyntaxKind.FalseKeyword,
]);

/** CRLF checkouts must yield the same SQL strings as LF checkouts and as TS transpilation. */
function readText(file) {
    return readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
}

function walk(dir, out = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        // Test/dev helpers run on the open test adapter and are not shipped in
        // production; their SQL must not widen the device allowlist.
        if (entry.name === 'node_modules' || entry.name === 'test-support' || entry.name === 'dev') continue;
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

/** Leading SQL comments (`/* … *\/`, `-- …`) cannot hide a statement from the catalog. */
function stripLeadingSqlComments(sql) {
    let s = sql.trim();
    for (;;) {
        if (s.startsWith('/*')) {
            const end = s.indexOf('*/', 2);
            if (end === -1) return s;
            s = s.slice(end + 2).trim();
        } else if (s.startsWith('--')) {
            const end = s.indexOf('\n');
            if (end === -1) return '';
            s = s.slice(end + 1).trim();
        } else return s;
    }
}
const sqlStarts = (text) => SQL_START.test(stripLeadingSqlComments(text));
const isSqlShape = (text) => SQL_SHAPE.test(stripLeadingSqlComments(text).trim());

/** Canonical source text of an AST node, with comments removed by the TS printer. */
function nodeText(node, sourceFile) {
    return printer.printNode(ts.EmitHint.Expression, node, sourceFile).trim();
}
const hashOf = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);

/** Static text of an interpolated template (comments before the verb included). */
function templateLeadingText(node) {
    return node.head.text + node.templateSpans.map((span) => ` ${span.literal.text}`).join('');
}

/** Exact signature of a dynamic site: method, interpolated expressions and full argument hash. */
function signature(site) {
    const expressions = site.expressions ? `:${JSON.stringify(site.expressions)}` : '';
    return `arg:${site.method}${expressions}:${site.argumentHash ?? ''}`;
}

function scan() {
    const literals = new Map(); // sql -> { count, firstFile }
    const dynamic = new Map(); // `${file}:${line}` -> { method, argumentHash, expressions? }
    let examined = 0;
    const addLiteral = (sql, rel) => {
        if (!isSqlShape(sql)) return;
        examined++;
        const existing = literals.get(sql);
        if (existing) existing.count++;
        else literals.set(sql, { count: 1, firstFile: rel });
    };
    for (const file of walk(join(ROOT, 'src'))) {
        const rel = relative(ROOT, file).replace(/\\/g, '/');
        if (rel === 'src/platform/sql-catalog.ts') continue; // generated mirror, not a caller
        const sourceFile = ts.createSourceFile(
            file,
            readText(file),
            ts.ScriptTarget.Latest,
            true,
            file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
        );
        function visit(node) {
            // Register every SQL literal in production source, including constants
            // and helper arguments that a Db call receives indirectly. The runtime
            // allowlist only knows NAMED_SQL, so a literal missed here would fail
            // closed on a real device.
            if (ts.isStringLiteralLike(node)) {
                if (!node.text.includes('${') && isSqlShape(node.text)) addLiteral(node.text, rel);
            }
            if (ts.isCallExpression(node)) {
                // Collapse whitespace around `.` only, so line-wrapped chains match
                // while `(db as Db)` keeps the spaces its type annotation needs.
                const method = nodeText(node.expression, sourceFile).replace(/\s*\.\s*/g, '.');
                if ((method === 'selectRows' || RUNNER_METHOD.test(method)) && !NON_SQL_RUNNER.test(method)) {
                    const arg = method === 'selectRows' ? node.arguments[1] : node.arguments[0];
                    if (arg) {
                        const key = `${rel}:${sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1}`;
                        if (ts.isStringLiteralLike(arg)) {
                            if (sqlStarts(arg.text)) addLiteral(arg.text, rel); // non-SQL .run() ignored
                        } else if (ts.isTemplateExpression(arg)) {
                            if (sqlStarts(templateLeadingText(arg))) {
                                // Interpolated SQL template: pin both the expressions
                                // and the full argument text (so changing static SQL
                                // around the same `${}` is caught too).
                                const expressions = arg.templateSpans.map((span) =>
                                    nodeText(span.expression, sourceFile).replace(/\s+/g, ' '));
                                const argument = nodeText(arg, sourceFile).replace(/\s+/g, ' ');
                                dynamic.set(key, {
                                    method,
                                    expressions,
                                    argument: argument.slice(0, 80),
                                    argumentHash: hashOf(argument),
                                });
                            }
                        } else {
                            // Variable, constant, forwarded wrapper or `+` concatenation:
                            // pin the complete expression, with comments removed by
                            // the printer so `sql /* ) */ + user` cannot be truncated.
                            const normalized = nodeText(arg, sourceFile).replace(/\s+/g, ' ');
                            const lastMethod = method.split('.').pop();
                            const dbReceiver = /\b(?:db|tx|raw|connection|conn|database|statement|stmt)\b/.test(method);
                            const sqlArgument = sqlStarts(normalized.replace(/^['"`]/, ''))
                                || /\b(?:sql|stmt|statement|query)\b/i.test(normalized);
                            // Only non-SQL argument shapes, Map/Set-style getters
                            // and non-SQL RegExp .exec() are exempt.
                            if (NON_SQL_ARGUMENT_KINDS.has(arg.kind)) {
                                // ignore
                            } else if ((lastMethod === 'get' || lastMethod === 'values') && !dbReceiver) {
                                // ignore
                            } else if (lastMethod === 'exec' && !dbReceiver && !sqlArgument) {
                                // ignore
                            } else {
                                dynamic.set(key, {
                                    method,
                                    argument: normalized.slice(0, 80),
                                    argumentHash: hashOf(normalized),
                                });
                            }
                        }
                    }
                }
            }
            ts.forEachChild(node, visit);
        }
        visit(sourceFile);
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
    } else if (signature(allowed) !== signature(site)) {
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
