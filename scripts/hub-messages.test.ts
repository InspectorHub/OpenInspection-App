import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Run scripts/hub-messages.mjs against a fixture engine checkout in a
 * temp directory and return the generated dictionary. The script is
 * copied into the fixture root because it writes
 * src/hub/hub-messages.ts relative to its own location.
 */
function generate(catalogue: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'hub-messages-'));
  const engine = join(root, 'engine');
  mkdirSync(join(root, 'scripts'), { recursive: true });
  mkdirSync(join(root, 'src', 'hub'), { recursive: true });
  mkdirSync(join(engine, 'packages', 'hub-ui', 'src'), { recursive: true });
  mkdirSync(join(engine, 'messages', 'en'), { recursive: true });
  mkdirSync(join(engine, 'messages', 'es-419'), { recursive: true });
  copyFileSync(join(process.cwd(), 'scripts', 'hub-messages.mjs'), join(root, 'scripts', 'hub-messages.mjs'));
  writeFileSync(join(engine, 'packages', 'hub-ui', 'package.json'), '{}');
  const keys = Object.keys(catalogue)
    .map((key) => `  ${key}: () => '',`)
    .join('\n');
  writeFileSync(join(engine, 'packages', 'hub-ui', 'src', 'hub-messages.ts'), `${keys}\n`);
  writeFileSync(join(engine, 'packages', 'hub-ui', 'src', 'hub-messages-rest.ts'), '');
  writeFileSync(join(engine, 'messages', 'en', 'hub.json'), JSON.stringify(catalogue));
  writeFileSync(join(engine, 'messages', 'es-419', 'hub.json'), JSON.stringify(catalogue));
  execFileSync(process.execPath, [join(root, 'scripts', 'hub-messages.mjs'), '--engine', engine], { encoding: 'utf8' });
  return readFileSync(join(root, 'src', 'hub', 'hub-messages.ts'), 'utf8');
}

describe('hub-messages generator', () => {
  it('keeps catalogue text inert: backticks, ${...} and backslashes never become code', () => {
    const hostile = 'a `tick` and ${process.exit(1)} and a \\ slash for {name}';
    const generated = generate({ greeting: hostile, plain: 'no placeholders' });
    // The literal segments are JSON strings joined with the placeholder
    // term, so the hostile sequence survives only as quoted text.
    expect(generated).toContain(
      'greeting: (params) => "a `tick` and ${process.exit(1)} and a \\\\ slash for " + String(params.name),',
    );
    expect(generated).not.toContain('=> `');
    // Control: a value without placeholders is still a plain JSON string.
    expect(generated).toContain('plain: () => "no placeholders",');
  });

  it('joins leading, trailing and repeated placeholders without empty segments', () => {
    const generated = generate({ pair: '{first} and {second}' });
    expect(generated).toContain('pair: (params) => String(params.first) + " and " + String(params.second),');
  });
});
