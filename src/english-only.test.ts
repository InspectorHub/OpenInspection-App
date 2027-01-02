import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

// This repository is public and English-only. The ranges are numeric code points so this file
// itself stays free of the characters it hunts for.
const RANGES: [number, number][] = [
  [0x3000, 0x30ff], // CJK punctuation, Hiragana, Katakana
  [0x3400, 0x4dbf], // CJK extension A
  [0x4e00, 0x9fff], // CJK unified ideographs
  [0xf900, 0xfaff], // CJK compatibility ideographs
  [0xff00, 0xffef], // half- and full-width forms
  [0xac00, 0xd7af], // Hangul syllables
];
const ROOT = join(import.meta.dirname, '..');
const EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.css', '.html', '.json', '.yml', '.yaml', '.swift', '.sh',
  '.plist', '.strings', '.storyboard', '.xcprivacy', '.xcconfig', '.md', '.pbxproj',
  '.java', '.xml', '.gradle', '.ps1', '.py', '.cpp', '.toml', '.txt', '.svg', '.properties', '.pro', '.nsh', '.bat',
  '.entitlements', '.example',
]);
// Text files with no extension (or only a dotfile name) that are ours. The generated
// android/gradlew wrapper is not: it is vendored, like the trees below.
const EXTENSIONLESS = new Set(['LICENSE', '.gitignore', '.gitattributes', '.npmrc', '.nvmrc']);
// Generated or vendored trees: not ours to police, and large.
const EXCLUDED_DIRS = new Set(['Pods', 'DerivedData', 'build', '.build', 'public', 'node_modules', '.git', 'dist',
  'dist-electron', 'test-results', 'release-win', '.gradle', 'capacitor-cordova-android-plugins', '.vitest',
]);

function isScanned(path: string): boolean {
  const name = path.split('/').at(-1) ?? path;
  return EXTENSIONS.has(name.slice(name.lastIndexOf('.'))) || EXTENSIONLESS.has(name) || path.startsWith('.githooks/');
}

/**
 * Every tracked or untracked-but-not-ignored text file in the repository, from the
 * root: docs, Android, Maestro, both e2e trees and the root files included, not only
 * the source trees. Git decides what is ignored, so generated output stays out.
 */
function repositoryFiles(): string[] {
  return execFileSync('git', ['-C', ROOT, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
    .split('\0')
    .filter((file) => file !== '' && isScanned(file))
    .map((file) => join(ROOT, file));
}

function hasCjk(text: string): boolean {
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (RANGES.some(([lo, hi]) => cp >= lo && cp <= hi)) return true;
  }
  return false;
}

function walk(dir: string, out: string[]): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (!EXCLUDED_DIRS.has(name)) walk(full, out);
    }
    else if (isScanned(name)) out.push(full);
  }
  return out;
}

function offenders(files: string[]): string[] {
  const found: string[] = [];
  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, index) => {
      if (hasCjk(line)) found.push(`${relative(ROOT, file).split(sep).join('/')}:${String(index + 1)}`);
    });
  }
  return found;
}

describe('the public repository stays English-only', () => {
  const files = repositoryFiles();
  const rel = files.map((file) => relative(ROOT, file).split(sep).join('/'));

  it('scans a real set of files (the scan is not vacuously empty)', () => {
    expect(files.length).toBeGreaterThan(1000);
  });

  it('the scan starts at the root: docs, Android, Maestro, e2e, branding, native and root files are visited', () => {
    for (const prefix of ['docs/', 'android/', 'maestro/', 'e2e/', 'e2e-electron/', 'branding/', 'native/', 'src/', 'scripts/', 'electron/', 'ios/', '.github/', '.githooks/']) {
      expect(rel.some((f) => f.startsWith(prefix)), prefix).toBe(true);
    }
    for (const rootFile of ['README.md', 'DESIGN.md', 'AGENTS.md', 'package.json', 'index.html', 'capacitor.config.ts', 'LICENSE', '.gitignore']) {
      expect(rel, rootFile).toContain(rootFile);
    }
    // The extensions the old scan missed, each with a real file behind it.
    for (const ext of ['.java', '.xml', '.gradle', '.ps1', '.py', '.cpp', '.toml', '.txt']) {
      expect(rel.some((f) => f.endsWith(ext)), ext).toBe(true);
    }
    // Generated output stays out even though it is on disk.
    expect(rel.some((f) => f.startsWith('node_modules/') || f.startsWith('dist/') || f.startsWith('test-results/'))).toBe(false);
  });

  it('english-only scan visits .github/ and ios/ Swift sources, and covers shell scripts by extension', () => {
    expect(rel.some((f) => f.startsWith('.github/workflows/') && f.endsWith('.yml'))).toBe(true);
    expect(rel.some((f) => f.startsWith('ios/') && f.endsWith('.swift'))).toBe(true);
    expect(rel.some((f) => f.startsWith('ios/') && f.endsWith('Info.plist'))).toBe(true);
    expect(rel.some((f) => f.startsWith('ios/') && f.endsWith('project.pbxproj'))).toBe(true);
  });

  it('walk flags CJK in a shell script and a plist, and skips excluded directories but not normal ones', () => {
    const dir = mkdtempSync(join(tmpdir(), 'english-only-'));
    try {
      const cjk = `# ${String.fromCodePoint(0x4e2d)}
`;
      mkdirSync(join(dir, 'normal'));
      mkdirSync(join(dir, 'Pods'));
      mkdirSync(join(dir, 'App', 'public'), { recursive: true });
      writeFileSync(join(dir, 'normal', 'run.sh'), cjk);
      writeFileSync(join(dir, 'normal', 'Info.plist'), cjk);
      writeFileSync(join(dir, 'normal', 'MainActivity.java'), cjk);
      writeFileSync(join(dir, 'normal', 'run.ps1'), cjk);
      writeFileSync(join(dir, 'Pods', 'vendored.swift'), cjk);
      writeFileSync(join(dir, 'App', 'public', 'bundle.js'), cjk);
      const found = walk(dir, []).map((f) => relative(dir, f).split(sep).join('/')).sort();
      expect(found).toEqual(['normal/Info.plist', 'normal/MainActivity.java', 'normal/run.ps1', 'normal/run.sh']);
      expect(offenders(walk(dir, [])).length).toBe(4);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('english-only scan visits electron/ and e2e-electron/', () => {
    const visited = new Set(files.map((file) => relative(ROOT, file).split(sep)[0]));
    expect(visited.has('electron')).toBe(true);
    expect(visited.has('e2e-electron')).toBe(true);
  });

  it('positive control: the first and last code point of every range is recognised', () => {
    for (const [lo, hi] of RANGES) {
      expect(hasCjk(`a ${String.fromCodePoint(lo)} b`), lo.toString(16)).toBe(true);
      expect(hasCjk(`a ${String.fromCodePoint(hi)} b`), hi.toString(16)).toBe(true);
    }
  });

  it('negative control: code points just outside the ranges, Latin accents and emoji are not flagged', () => {
    for (const [lo, hi] of RANGES) {
      expect(hasCjk(String.fromCodePoint(lo - 1)), `before ${lo.toString(16)}`).toBe(false);
      expect(hasCjk(String.fromCodePoint(hi + 1)), `after ${hi.toString(16)}`).toBe(false);
    }
    expect(hasCjk('Zażółć café 😀 — →')).toBe(false);
  });

  it('no tracked text file contains CJK text', () => {
    expect(offenders(files)).toEqual([]);
  });

  it('a documentation-only pull request still gets the English-only check, with these ranges', () => {
    // The verify job (and this test) is skipped for documentation-only changes, so
    // ci.yml's changes job greps the changed files itself. Pin the step and its
    // pattern to the ranges above, so the two cannot drift apart.
    const ci = readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
    expect(ci).toContain('Check documentation is English-only (documentation-only pull requests)');
    const pattern = `[${RANGES.map(([lo, hi]) => `\\x{${lo.toString(16)}}-\\x{${hi.toString(16)}}`).join('')}]`;
    expect(ci).toContain(pattern);
  });
});
