import type { ResultModel } from './result-model';

/**
 * Copy-gate helpers for the import result page, used only by tests: the
 * words that must not appear in the text a person reads, and that text
 * itself (without the details) to check them against.
 */
/** Words that must not appear in the text a person reads (the details are exempt). Matched whole-word, in any case. */
export const BANNED_WORDS: readonly string[] = ['held back', 'gave up', 'refused', 'unsent', 'unconfirmed', 'stopped', 'not confirmed', 'part', 'package'];

/** Names of things on other screens that the page may quote, because the person has to find them there. */
const QUOTED_NAMES: readonly string[] = ['Import package'];

export function bannedWordsIn(text: string): string[] {
  const plain = QUOTED_NAMES.reduce((rest, name) => rest.split(name).join(' '), text);
  return BANNED_WORDS.filter((word) => new RegExp(`\\b${word.replace(' ', '\\s+')}\\b`, 'i').test(plain));
}

/** All the text a person reads on the result page, without the details. For checks on the wording. */
export function mainTextOf(model: ResultModel): string {
  return [
    model.headline,
    ...model.meaning,
    model.primary.label,
    ...model.secondary.map((s) => s.label),
    ...(model.attention === null ? [] : [model.attention.heading, model.attention.intro, ...model.attention.rows]),
    ...model.groups.flatMap((g) => [g.heading, g.action, ...g.rows.map((r) => r.name)]),
  ].join('\n');
}
