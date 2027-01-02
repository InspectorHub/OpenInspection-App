import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * Dead-export ratchet for production value exports under `src/`.
 *
 * A value export is used when production code (`src/` or `electron/`
 * outside tests), a script, or an e2e harness imports it. Imports are
 * resolved from the syntax tree, so a same-named word in a comment, a
 * string, or another module does not count, and `import type` does not
 * keep a value alive. Namespace, dynamic, and `require` references count
 * for every export of the target module because the syntax cannot say
 * which members are read.
 *
 * Type-only exports are out of scope: props and port interfaces are the
 * documented surface of a module even when only the defining file names
 * them. Everything else with no production/script/e2e importer must be
 * listed in `dead-exports.baseline.txt` as `test-only` (a deliberate
 * test seam or copy/timing constant) or `unused` (internal-only export
 * awaiting cleanup). Adding an entry needs a reason in review; removing
 * one is always welcome, and a stale entry fails so the list only shrinks.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCAN_ROOTS = ['src', 'electron', 'e2e', 'e2e-electron', 'scripts'];
const EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];

type Category = 'production' | 'script' | 'e2e' | 'test';

function toPosix(path: string): string {
  return path.split(sep).join('/');
}

function collect(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('dist-')) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) collect(path, out);
    else if (EXTENSIONS.some((extension) => entry.name.endsWith(extension))) out.push(path);
  }
  return out;
}

function categoryOf(rel: string): Category {
  if (rel.startsWith('e2e/') || rel.startsWith('e2e-electron/')) return 'e2e';
  if (
    rel.includes('.test.') ||
    rel.includes('.spec.') ||
    rel.includes('/test-support/') ||
    rel.includes('/test-fixtures/') ||
    rel.includes('/fixtures/')
  ) {
    return 'test';
  }
  if (rel.startsWith('scripts/')) return 'script';
  return 'production';
}

function isDefiningFile(rel: string): boolean {
  return rel.startsWith('src/') && categoryOf(rel) === 'production' && !rel.endsWith('.d.ts') && !rel.includes('test-support') && !rel.includes('test-fixtures');
}

const parsed = new Map<string, ts.SourceFile>();

function parse(path: string): ts.SourceFile {
  const cached = parsed.get(path);
  if (cached !== undefined) return cached;
  const kind = path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(path, readFileSync(path, 'utf-8'), ts.ScriptTarget.Latest, true, kind);
  parsed.set(path, source);
  return source;
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node)?.some((modifier) => modifier.kind === kind) ?? false);
}

function bindingNames(name: ts.BindingName, out: string[]): void {
  if (ts.isIdentifier(name)) out.push(name.text);
  else for (const element of name.elements) if (!ts.isOmittedExpression(element)) bindingNames(element.name, out);
}

/** Value exports of one module; type-only exports are deliberately excluded. */
function valueExports(source: ts.SourceFile): string[] {
  const typeNames = new Set<string>();
  for (const statement of source.statements) {
    if ((ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) && statement.name !== undefined) {
      typeNames.add(statement.name.text);
    }
  }
  const names: string[] = [];
  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement) && hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
      for (const declaration of statement.declarationList.declarations) bindingNames(declaration.name, names);
    } else if (
      (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement)) &&
      hasModifier(statement, ts.SyntaxKind.ExportKeyword)
    ) {
      names.push(hasModifier(statement, ts.SyntaxKind.DefaultKeyword) ? 'default' : (statement.name?.text ?? 'default'));
    } else if (ts.isExportDeclaration(statement) && !statement.isTypeOnly) {
      const clause = statement.exportClause;
      if (clause !== undefined && ts.isNamedExports(clause)) {
        for (const element of clause.elements) {
          if (element.isTypeOnly) continue;
          const local = element.propertyName?.text ?? element.name.text;
          if (statement.moduleSpecifier === undefined && typeNames.has(local)) continue;
          names.push(element.name.text);
        }
      } else if (clause !== undefined && ts.isNamespaceExport(clause)) {
        names.push(clause.name.text);
      }
    } else if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      names.push('default');
    }
  }
  return [...new Set(names)];
}

function resolveSpecifier(fromFile: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = resolve(dirname(fromFile), specifier);
  const candidates = [
    base,
    ...EXTENSIONS.map((extension) => `${base}${extension}`),
    `${base}.d.ts`,
    ...EXTENSIONS.map((extension) => join(base, `index${extension}`)),
  ];
  if (base.endsWith('.js')) {
    const stem = base.slice(0, -'.js'.length);
    candidates.push(`${stem}.ts`, `${stem}.tsx`, `${stem}.d.ts`);
  }
  // A directory candidate (`./checks`) must not win over its `index.ts`:
  // only a regular file is the module the specifier resolves to.
  for (const candidate of candidates) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // Not there; try the next candidate.
    }
  }
  return null;
}

function literalText(node: ts.Node | undefined): string | null {
  return node !== undefined && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : null;
}

interface Scan {
  definingFiles: number;
  exportCount: number;
  /** `path#name category` for every export with no production/script/e2e importer. */
  unreferenced: string[];
}

function scan(): Scan {
  const files = SCAN_ROOTS.flatMap((root) => collect(join(ROOT, root)));
  const exportsByFile = new Map<string, string[]>();
  for (const file of files) {
    const rel = toPosix(relative(ROOT, file));
    if (isDefiningFile(rel)) exportsByFile.set(rel, valueExports(parse(file)));
  }

  const namedRefs = new Map<string, Set<Category>>();
  const starRefs = new Map<string, Set<Category>>();
  const addRef = (target: string | null, name: string | '*', category: Category, fromRel: string): void => {
    if (target === null) return;
    const rel = toPosix(relative(ROOT, target));
    if (rel === fromRel || !exportsByFile.has(rel)) return;
    const map = name === '*' ? starRefs : namedRefs;
    const key = name === '*' ? rel : `${rel}#${name}`;
    const categories = map.get(key) ?? new Set<Category>();
    categories.add(category);
    map.set(key, categories);
  };

  for (const file of files) {
    const rel = toPosix(relative(ROOT, file));
    const category = categoryOf(rel);
    const visit = (node: ts.Node): void => {
      if (ts.isImportDeclaration(node) && node.importClause?.isTypeOnly !== true) {
        const target = resolveSpecifier(file, literalText(node.moduleSpecifier) ?? '');
        const clause = node.importClause;
        if (clause?.name !== undefined) addRef(target, 'default', category, rel);
        const bindings = clause?.namedBindings;
        if (bindings !== undefined && ts.isNamespaceImport(bindings)) addRef(target, '*', category, rel);
        else if (bindings !== undefined) {
          for (const element of bindings.elements) {
            if (!element.isTypeOnly) addRef(target, (element.propertyName ?? element.name).text, category, rel);
          }
        }
      } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined && !node.isTypeOnly) {
        const target = resolveSpecifier(file, literalText(node.moduleSpecifier) ?? '');
        const clause = node.exportClause;
        if (clause !== undefined && ts.isNamedExports(clause)) {
          for (const element of clause.elements) {
            if (!element.isTypeOnly) addRef(target, (element.propertyName ?? element.name).text, category, rel);
          }
        } else {
          addRef(target, '*', category, rel);
        }
      } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
        addRef(resolveSpecifier(file, literalText(node.moduleReference.expression) ?? ''), '*', category, rel);
      } else if (ts.isCallExpression(node)) {
        const dynamic = node.expression.kind === ts.SyntaxKind.ImportKeyword;
        const requireCall = ts.isIdentifier(node.expression) && node.expression.text === 'require';
        if (dynamic || requireCall) addRef(resolveSpecifier(file, literalText(node.arguments[0]) ?? ''), '*', category, rel);
      }
      ts.forEachChild(node, visit);
    };
    visit(parse(file));
  }

  const unreferenced: string[] = [];
  let exportCount = 0;
  for (const [rel, names] of exportsByFile) {
    exportCount += names.length;
    for (const name of names) {
      const categories = new Set<Category>([...(namedRefs.get(`${rel}#${name}`) ?? []), ...(starRefs.get(rel) ?? [])]);
      if (categories.has('production') || categories.has('script') || categories.has('e2e')) continue;
      unreferenced.push(`${rel}#${name} ${categories.has('test') ? 'test-only' : 'unused'}`);
    }
  }
  return { definingFiles: exportsByFile.size, exportCount, unreferenced: unreferenced.sort() };
}

const result = scan();
const baseline = readFileSync(join(ROOT, 'src', 'dead-exports.baseline.txt'), 'utf-8')
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line !== '' && !line.startsWith('#'))
  .sort();

describe('dead exports', () => {
  it('the scan sees the tree it is meant to see', () => {
    expect(result.definingFiles).toBeGreaterThan(250);
    expect(result.exportCount).toBeGreaterThan(1000);
    // A widely used component is used; the one deliberate test seam named
    // in the review is test-only; the deleted helper is gone entirely.
    expect(result.unreferenced).not.toContain('src/ui/kit.tsx#Button unused');
    expect(result.unreferenced).not.toContain('src/ui/kit.tsx#Button test-only');
    expect(result.unreferenced).toContain('src/ui/escape-layer.ts#escapeLayerCount test-only');
    expect(result.unreferenced.some((entry) => entry.includes('isPhotoPlaceholder'))).toBe(false);
    expect(result.unreferenced.some((entry) => entry.includes('bannedWordsIn'))).toBe(false);
  });

  it('every export without a production, script, or e2e importer is baselined, and no baseline entry is stale', () => {
    expect(result.unreferenced).toEqual(baseline);
  });
});
