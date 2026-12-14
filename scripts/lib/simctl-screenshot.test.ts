import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * scripts/lib/simctl-screenshot.sh picks which simulator display to screenshot. It is run here with a stand-in xcrun that
 * answers the multi-display ambiguity error, so what is checked is WHICH display id the retry asks for. The app renders
 * on the plain "(primary)" display; "(primary-1)" is the other screen of the iPhone Duo and screenshots black, which is
 * how the first version of the helper silently produced black evidence. What this cannot show: that a real simulator
 * prints the error in this exact shape — the shape is copied from the helper's own header, recorded from CI.
 */
const SCRIPT = join(__dirname, 'simctl-screenshot.sh').replace(/\\/g, '/');
const bashAvailable = (() => { try { return spawn('bash', ['-c', 'true']).pid !== undefined; } catch { return false; } })();
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

// A stand-in xcrun: records every call. A plain screenshot fails per $MODE; a --display retry succeeds and creates the file.
const XCRUN = `#!/usr/bin/env bash
echo "xcrun $*" >> "$STATE/calls.log"
last="\${@: -1}"
case "$*" in
  *--display=*) touch "$last"; exit 0 ;;
esac
case "$MODE" in
  multi-primary-second)
    printf '%s\\n' 'Cannot choose between 2 displays. Specify one with --display:' '    --display=3  LCD-1 (primary-1) 2007x2853' '    --display=1  LCD (primary) 1398x2034' >&2
    exit 1 ;;
  multi-primary-first)
    printf '%s\\n' 'Cannot choose between 2 displays. Specify one with --display:' '    --display=1  LCD (primary) 1398x2034' '    --display=3  LCD-1 (primary-1) 2007x2853' >&2
    exit 1 ;;
  multi-unmarked)
    printf '%s\\n' 'Cannot choose between 2 displays. Specify one with --display:' '    --display=5  LCD 1398x2034' '    --display=7  LCD-1 2007x2853' >&2
    exit 1 ;;
  error)
    echo 'Invalid device: UDID-1' >&2
    exit 1 ;;
  *)
    touch "$last"
    exit 0 ;;
esac
`;

function run(mode: string): { status: number | null; calls: string[]; outExists: boolean } {
  const dir = mkdtempSync(join(tmpdir(), 'simctl-screenshot-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'xcrun'), XCRUN);
  chmodSync(join(dir, 'xcrun'), 0o755);
  const out = join(dir, 'shot.png');
  const result = spawnSync('bash', [SCRIPT, 'UDID-1', out], {
    env: { ...process.env, PATH: `${dir}:${process.env.PATH ?? ''}`, STATE: dir, MODE: mode },
    encoding: 'utf8',
  });
  const calls = existsSync(join(dir, 'calls.log')) ? readFileSync(join(dir, 'calls.log'), 'utf8').trim().split('\n') : [];
  return { status: result.status, calls, outExists: existsSync(out) };
}

describe.skipIf(!bashAvailable)('simctl-screenshot.sh', () => {
  it('retries on the plain (primary) display, not (primary-1), whichever order simctl lists them', () => {
    for (const mode of ['multi-primary-second', 'multi-primary-first']) {
      const { status, calls, outExists } = run(mode);
      expect(status, mode).toBe(0);
      expect(outExists, mode).toBe(true);
      expect(calls, mode).toHaveLength(2);
      expect(calls[1], mode).toContain('--display=1');
      expect(calls[1], mode).not.toContain('--display=3');
    }
  });

  it('falls back to the first listed display when neither is marked primary', () => {
    const { status, calls } = run('multi-unmarked');
    expect(status).toBe(0);
    expect(calls[1]).toContain('--display=5');
  });

  it('does not retry when the plain screenshot works (single-display device)', () => {
    const { status, calls, outExists } = run('ok');
    expect(status).toBe(0);
    expect(outExists).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('propagates a failure that is not the multi-display ambiguity, without retrying', () => {
    const { status, calls } = run('error');
    expect(status).toBe(1);
    expect(calls).toHaveLength(1);
  });
});
