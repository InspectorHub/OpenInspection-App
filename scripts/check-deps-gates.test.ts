// Negative controls for the dependency gates: each gate must fail on the
// shapes it exists to catch, not only pass on the current tree.
import { describe, expect, it } from 'vitest';
import { classifyLockfile, overrideProblemsFor } from './check-lockfile-registry.mjs';
import { auditCountProblem, registryProblem, vulnerabilityTallyProblem } from './check-advisories.mjs';

const ok = {
  version: '1.0.0',
  resolved: 'https://registry.npmjs.org/left-pad/-/left-pad-1.0.0.tgz',
  integrity: 'sha512-abc',
};

describe('lockfile registry gate', () => {
  it('passes an official entry and exempts root and links', () => {
    const c = classifyLockfile({ packages: { '': {}, 'node_modules/a': ok, 'node_modules/b': { link: true } } });
    expect(c.ok).toHaveLength(1);
    expect(c.exempt).toHaveLength(2);
    expect(c.missingProvenance).toHaveLength(0);
  });

  it('flags a registry package with no resolved or integrity', () => {
    const c = classifyLockfile({ packages: { 'node_modules/a': { version: '1.0.0' } } });
    expect(c.missingProvenance).toHaveLength(1);
  });

  it('flags git+, file: and other non-registry sources unless registered', () => {
    const lock = {
      packages: {
        'node_modules/a': { resolved: 'git+ssh://git@example.com/a.git#abc' },
        'node_modules/b': { resolved: 'file:../b.tgz' },
        'node_modules/c': { resolved: 'github:owner/repo' },
      },
    };
    expect(classifyLockfile(lock).unregistered).toHaveLength(3);
    const registered = classifyLockfile(lock, [
      { path: 'node_modules/b', resolved: 'file:../b.tgz', reason: 'test' },
    ]);
    expect(registered.allowed).toHaveLength(1);
    expect(registered.unregistered).toHaveLength(2);
  });

  it('flags a mirror host, plaintext http, and a missing integrity hash', () => {
    const c = classifyLockfile({
      packages: {
        'node_modules/a': { ...ok, resolved: 'https://registry.npmmirror.com/a/-/a-1.0.0.tgz' },
        'node_modules/b': { ...ok, resolved: 'http://registry.npmjs.org/b/-/b-1.0.0.tgz' },
        'node_modules/c': { version: '1.0.0', resolved: ok.resolved },
      },
    });
    expect(c.otherHost).toHaveLength(1);
    expect(c.insecure).toHaveLength(2);
  });

  it('flags stale allowances and unpinned registered git deps', () => {
    const c = classifyLockfile({ packages: {} }, [
      { path: 'node_modules/gone', resolved: 'file:../gone.tgz', reason: 'test' },
      { path: 'node_modules/a', resolved: 'git+https://example.com/a.git#main', reason: 'test' },
    ]);
    expect(c.staleAllowances).toHaveLength(2);
    expect(c.unregistered).toHaveLength(1);
  });

  it('flags credentialed URLs, malformed integrity, and reasonless allowances', () => {
    const c = classifyLockfile({
      packages: {
        'node_modules/a': { ...ok, resolved: 'https://user:pass@registry.npmjs.org/a/-/a-1.0.0.tgz' },
        'node_modules/b': { ...ok, integrity: 'not-a-hash' },
        'node_modules/c': { version: '1.0.0' },
      },
    }, [{ path: 'node_modules/c', resolved: undefined, reason: '' }]);
    expect(c.unregistered).toHaveLength(1);
    expect(c.insecure).toHaveLength(1);
    expect(c.missingProvenance).toHaveLength(1);
    expect(c.allowed).toHaveLength(0);
  });

  it('requires commit pinning for shorthand git allowances too', () => {
    const c = classifyLockfile({ packages: {} }, [
      { path: 'node_modules/a', resolved: 'github:owner/repo#main', reason: 'test' },
    ]);
    expect(c.unregistered).toHaveLength(1);
  });
});

describe('override registry', () => {
  it('accepts the registered caret overrides', () => {
    expect(overrideProblemsFor({
      'tar@<8.0.0': '^8.1.8',
      'minimatch@>=7.0.0 <11.0.8': '^11.0.13',
      'semver@>=7.0.0 <7.8.6': '^7.8.6',
      'node-gyp@<13.0.0': '^13.2.0',
    })).toEqual([]);
  });

  it('flags open ranges, unregistered overrides and stale registrations', () => {
    const problems = overrideProblemsFor({ 'tar@<8.0.0': '>=8.1.8', 'ws@<8.0.0': '^8.0.0' });
    expect(problems.map((p: { note: string }) => p.note)).toContain('not a caret range');
    expect(problems.map((p: { note: string }) => p.note)).toContain('not in REGISTERED_OVERRIDES');
    expect(problems.some((p: { note: string }) => p.note.includes('no longer in package.json'))).toBe(true);
  });
});

describe('advisory gate guards', () => {
  it('refuses a non-official or metacharacter registry', () => {
    expect(registryProblem('https://registry.npmjs.org')).toBeNull();
    expect(registryProblem('https://registry.npmmirror.com')).toMatch(/must be/);
    expect(registryProblem('https://registry.npmjs.org/%PATH%')).toMatch(/metacharacters/);
    expect(registryProblem('https://registry.npmjs.org/^x')).toMatch(/metacharacters/);
    expect(registryProblem('not a url')).toMatch(/metacharacters|must be a URL/);
  });

  it('refuses a malformed vulnerability tally', () => {
    expect(vulnerabilityTallyProblem({ info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 })).toBeNull();
    expect(vulnerabilityTallyProblem({ total: 3 })).toMatch(/not a nonnegative integer/);
    expect(vulnerabilityTallyProblem({ info: 0, low: 0, moderate: 0, high: 1, critical: 0, total: 3 })).toMatch(/sum/);
    expect(vulnerabilityTallyProblem(undefined)).toMatch(/no tally/);
  });

  it('refuses an audit report that examined zero or a different tree', () => {
    expect(auditCountProblem(0, 665)).toMatch(/zero/);
    expect(auditCountProblem(12, 665)).toMatch(/different tree/);
    expect(auditCountProblem(665, 665)).toBeNull();
    expect(auditCountProblem(666, 665)).toBeNull();
  });
});
