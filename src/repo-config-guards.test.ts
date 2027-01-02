import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/**
 * Guards over the repository's own configuration, kept out of
 * release-workflows.test.ts so that file stops growing: every tracked
 * TypeScript file is type-checked by some tsconfig, the lint and typecheck
 * scripts cover the whole tree, Dependabot ignores only real dependencies,
 * one action SHA carries one version comment, the lockfile resolves only
 * from the npm registry, and no internal plan path is baked into the tree.
 */
const ROOT = join(import.meta.dirname, '..');
const read = (...parts: string[]): string => readFileSync(join(ROOT, ...parts), 'utf8');

function trackedFiles(): string[] {
  return execFileSync('git', ['-C', ROOT, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);
}

/**
 * The repository file a relative import specifier names, or null. Covers the
 * spellings this tree uses: extensionless, an explicit `.ts`/`.tsx`, a `.js`
 * specifier for a TypeScript file, and a directory's index file.
 */
function resolveImport(fromFile: string, specifier: string, exists: (file: string) => boolean): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = posix.normalize(posix.join(posix.dirname(fromFile), specifier));
  const candidates = [
    base,
    `${base}.ts`, `${base}.tsx`, `${base}.d.ts`,
    base.replace(/\.jsx?$/, '.ts'), base.replace(/\.jsx?$/, '.tsx'), base.replace(/\.jsx?$/, '.d.ts'),
    `${base}/index.ts`, `${base}/index.tsx`, `${base}/index.d.ts`,
  ];
  return candidates.find((candidate) => /\.tsx?$/.test(candidate) && exists(candidate)) ?? null;
}

/**
 * Every repository file some typecheck program holds, across the three
 * configs the typecheck script runs: each config's root files as the
 * compiler itself resolves include/exclude, plus every file reachable from
 * them by relative imports. Reachability matters because an excluded file
 * that an included file imports is still in the program (exclude only
 * filters the root set), so include/exclude pattern matching alone would
 * call it uncovered while tsc checks it. Building the three programs to
 * read their file lists costs tens of seconds; the scanner-based graph
 * answers the same question for this tree, which uses no path aliases
 * (asserted below, so adding one fails loudly instead of silently
 * under-counting).
 */
function typecheckedFiles(): Set<string> {
  const files = new Set<string>();
  const queue: string[] = [];
  const add = (file: string): void => {
    if (!files.has(file)) {
      files.add(file);
      queue.push(file);
    }
  };
  for (const config of ['tsconfig.json', join('electron', 'tsconfig.json'), 'tsconfig.tools.json']) {
    const configPath = join(ROOT, config);
    const readConfig = ts.readConfigFile(configPath, ts.sys.readFile);
    expect(readConfig.error, config).toBeUndefined();
    const parsed = ts.parseJsonConfigFileContent(readConfig.config, ts.sys, join(configPath, '..'));
    expect(parsed.errors, config).toEqual([]);
    expect(parsed.options.paths, config).toBeUndefined();
    expect(parsed.options.baseUrl, config).toBeUndefined();
    for (const fileName of parsed.fileNames) {
      const rel = relative(ROOT, fileName).split(sep).join('/');
      if (!rel.startsWith('../') && !rel.includes('node_modules/')) add(rel);
    }
  }
  const exists = (file: string): boolean => existsSync(join(ROOT, file));
  while (queue.length > 0) {
    const file = queue.pop() ?? '';
    let text: string;
    try {
      text = read(file);
    } catch {
      continue;
    }
    const pre = ts.preProcessFile(text, true, true);
    for (const imported of [...pre.importedFiles, ...pre.referencedFiles]) {
      const resolved = resolveImport(file, imported.fileName, exists);
      if (resolved !== null) add(resolved);
    }
  }
  return files;
}

describe('typecheck and lint cover the whole tree', () => {
  it('every tracked TypeScript file is in some tsconfig program (control: the known trees are found)', () => {
    const tsFiles = trackedFiles().filter((file) => /\.tsx?$/.test(file));
    expect(tsFiles.length).toBeGreaterThan(500);
    for (const known of ['src/main.tsx', 'electron/main/index.ts', 'e2e-electron/playwright.config.ts', 'vite.electron.config.ts', 'electron/builder/config-factory.test.ts']) {
      expect(tsFiles, known).toContain(known);
    }
    const covered = typecheckedFiles();
    expect(covered.has('electron/shared/ipc-contract.ts')).toBe(true);
    expect(covered.has('src/no-such-file.ts')).toBe(false);
    // Controls: import reachability really is counted, so an excluded file
    // an included file imports resolves as covered, while a specifier
    // naming nothing (or a package) does not. Without this the empty list
    // below could be vacuous for exactly the excluded-but-imported case.
    const onlyExcluded = (file: string): boolean => file === 'src/excluded.ts';
    expect(resolveImport('src/main.tsx', './excluded', onlyExcluded)).toBe('src/excluded.ts');
    expect(resolveImport('src/main.tsx', './excluded.js', onlyExcluded)).toBe('src/excluded.ts');
    expect(resolveImport('src/main.tsx', './gone', onlyExcluded)).toBeNull();
    expect(resolveImport('src/main.tsx', 'react', onlyExcluded)).toBeNull();
    const uncovered = tsFiles.filter((file) => !covered.has(file));
    expect(uncovered).toEqual([]);
  });

  it('the typecheck script runs all three configs and lint runs over the whole tree', () => {
    const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
    expect(pkg.scripts.typecheck).toContain('tsc --noEmit -p electron');
    expect(pkg.scripts.typecheck).toContain('tsc --noEmit -p tsconfig.tools.json');
    expect(pkg.scripts.lint).toBe('eslint .');
  });
});

/** A `runs-on:` line naming this runner, quoted or not, with an optional inline comment. */
const runnerLine = (runner: string): RegExp => new RegExp(`^\\s*runs-on:\\s*['"]?${runner}['"]?\\s*(#.*)?$`);

/**
 * Lines mentioning windows-latest that are not a job really running on it.
 * A quoted value or an inline comment on the runner line is still that job;
 * a mention anywhere else describes the pinned job as something it is not.
 */
function windowsLatestMentions(text: string): string[] {
  return text.split('\n').filter((line) => line.includes('windows-latest') && !runnerLine('windows-latest').test(line));
}

describe('Dependabot and workflow pins name only what exists', () => {
  it('every Dependabot ignore names a dependency of this repository', () => {
    const pkg = JSON.parse(read('package.json')) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
    const deps = new Set([...Object.keys(pkg.dependencies), ...Object.keys(pkg.devDependencies)]);
    const dependabot = parse(read('.github', 'dependabot.yml')) as {
      updates: Array<{ 'package-ecosystem': string; ignore?: Array<{ 'dependency-name': string }> }>;
    };
    const ignored = dependabot.updates
      .filter((update) => update['package-ecosystem'] === 'npm')
      .flatMap((update) => (update.ignore ?? []).map((entry) => entry['dependency-name']));
    expect(ignored.length).toBeGreaterThan(0); // control: the typescript ignore is read
    for (const name of ignored) expect(deps.has(name), name).toBe(true);
  });

  it('one action SHA carries one version comment across every workflow', () => {
    const comments = new Map<string, Set<string>>();
    for (const file of trackedFiles().filter((name) => name.startsWith('.github/workflows/') && name.endsWith('.yml'))) {
      for (const match of read(file).matchAll(/uses:\s*([\w.-]+\/[\w.-]+)@([0-9a-f]{40})\s*#\s*(\S+)/g)) {
        const key = `${match[1]}@${match[2]}`;
        comments.set(key, (comments.get(key) ?? new Set()).add(match[3] ?? ''));
      }
    }
    expect(comments.size).toBeGreaterThan(3); // control: pinned actions were found
    for (const [pin, versions] of comments) expect([...versions], pin).toHaveLength(1);
  });

  it('a workflow pinned to windows-2025 does not describe itself as windows-latest', () => {
    for (const file of trackedFiles().filter((name) => name.startsWith('.github/workflows/') && name.endsWith('.yml'))) {
      const text = read(file);
      if (text.split('\n').some((line) => runnerLine('windows-2025').test(line))) {
        expect(windowsLatestMentions(text), file).toEqual([]);
      }
    }
    // Control: the visual-baselines workflow is the pinned one this guards.
    expect(read('.github', 'workflows', 'visual-baselines.yml')).toContain('runs-on: windows-2025');
    // Controls: a second job really on windows-latest is honest however YAML
    // spells it (quoted value, inline comment), and the pinned line itself
    // may be quoted too; a mention in prose still counts.
    const honest = ['    runs-on: "windows-2025"', "    runs-on: 'windows-latest' # the unpinned job", '    runs-on: windows-latest # comment'].join('\n');
    expect(windowsLatestMentions(honest)).toEqual([]);
    expect(honest.split('\n').some((line) => runnerLine('windows-2025').test(line))).toBe(true);
    expect(windowsLatestMentions('# runs on windows-latest\n    runs-on: windows-2025')).toEqual(['# runs on windows-latest']);
  });
});

describe('the lockfile resolves only from the npm registry', () => {
  it('every resolved tarball URL is on registry.npmjs.org (control: hundreds are checked)', () => {
    const lock = JSON.parse(read('package-lock.json')) as { packages: Record<string, { resolved?: string }> };
    const resolved = Object.values(lock.packages).flatMap((entry) => (entry.resolved === undefined ? [] : [entry.resolved]));
    expect(resolved.length).toBeGreaterThan(100);
    const hosts = new Set(resolved.map((url) => new URL(url).host));
    expect([...hosts]).toEqual(['registry.npmjs.org']);
  });

  it('no workflow sets SKIP_ADVISORY_AUDIT, and the deps gates run on Dependabot pull requests', () => {
    for (const file of trackedFiles().filter((name) => name.startsWith('.github/workflows/') && /\.ya?ml$/.test(name))) {
      expect(read(file), file).not.toMatch(/SKIP_ADVISORY_AUDIT\s*[:=]\s*['"]?1\b/);
    }
    const ci = read('.github', 'workflows', 'ci.yml');
    const deps = /^ {2}deps:\r?\n(?: {4}.*\r?\n|\r?\n)+/m.exec(ci)?.[0] ?? '';
    expect(deps).toContain('check -- lockfile-registry');
    expect(deps).toContain('check -- advisories');
    // No dependabot/docs-only gate on this job: a dependency bump is the
    // change these gates exist to examine.
    expect(deps).not.toContain('dependabot');
    expect(deps).not.toContain('docs-only');
  });

  it('the dead openapi-fetch dependency stays removed from package.json and the lockfile', () => {
    expect(read('package.json')).not.toContain('"openapi-fetch"');
    expect(read('package-lock.json')).not.toContain('node_modules/openapi-fetch');
  });
});

describe('no internal plan path is baked into the tree', () => {
  it('no tracked text file names the old internal directory, and test-results/ is gitignored', () => {
    const needle = `.super${'powers'}`;
    const offenders = trackedFiles()
      .filter((file) => /\.(ts|tsx|js|mjs|md|yml|yaml|json|sh|ps1|html|css)$/.test(file))
      .filter((file) => read(file).includes(needle));
    expect(offenders).toEqual([]);
    expect(read('.gitignore')).toMatch(/^test-results\/$/m);
  });
});
