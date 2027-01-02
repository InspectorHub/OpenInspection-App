import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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

/** The include patterns of a tsconfig, made repository-relative. Comments are stripped first: the configs carry them. */
function tsconfigIncludes(file: string, base: string): string[] {
  const text = read(file).replace(/^\s*\/\/.*$/gm, '');
  const parsed = JSON.parse(text) as { include?: string[] };
  return (parsed.include ?? []).map((pattern) => (base === '' ? pattern : `${base}/${pattern}`));
}

/** Does an include pattern (a directory, an exact file, or a `**` glob) cover a repository-relative path? */
function covers(pattern: string, file: string): boolean {
  if (!pattern.includes('*')) return file === pattern || file.startsWith(`${pattern}/`);
  const regex = new RegExp(`^${pattern.split('**/').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')).join('(?:.*/)?')}$`);
  return regex.test(file);
}

describe('typecheck and lint cover the whole tree', () => {
  it('every tracked TypeScript file is included by some tsconfig (control: the known trees are found)', () => {
    const patterns = [
      ...tsconfigIncludes('tsconfig.json', ''),
      ...tsconfigIncludes('electron/tsconfig.json', 'electron'),
      ...tsconfigIncludes('tsconfig.tools.json', ''),
    ];
    const tsFiles = trackedFiles().filter((file) => /\.tsx?$/.test(file));
    expect(tsFiles.length).toBeGreaterThan(500);
    for (const known of ['src/main.tsx', 'electron/main/index.ts', 'e2e-electron/playwright.config.ts', 'vite.electron.config.ts', 'electron/builder/config-factory.test.ts']) {
      expect(tsFiles, known).toContain(known);
    }
    const uncovered = tsFiles.filter((file) => !patterns.some((pattern) => covers(pattern, file)));
    expect(uncovered).toEqual([]);
    // Control: a pattern really can fail to cover, so the empty list above is not vacuous.
    expect(covers('src', 'e2e-electron/playwright.config.ts')).toBe(false);
    expect(covers('scripts/**/*.test.ts', 'scripts/lib/doc-claims.mjs')).toBe(false);
  });

  it('the typecheck script runs all three configs and lint runs over the whole tree', () => {
    const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
    expect(pkg.scripts.typecheck).toContain('tsc --noEmit -p electron');
    expect(pkg.scripts.typecheck).toContain('tsc --noEmit -p tsconfig.tools.json');
    expect(pkg.scripts.lint).toBe('eslint .');
  });
});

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
      if (/runs-on:\s*windows-2025/.test(text) && !/runs-on:\s*windows-latest/.test(text)) {
        expect(text, file).not.toContain('windows-latest');
      }
    }
    // Control: the visual-baselines workflow is the pinned one this guards.
    expect(read('.github', 'workflows', 'visual-baselines.yml')).toContain('runs-on: windows-2025');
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
