/**
 * The locale every date, time, relative time and number is formatted in.
 *
 * What the interface says about time must be in the interface's language: left to the device, a phone set to
 * another language writes the time part in that language inside an English sentence. The time ZONE is not part of this: it stays the
 * device's own, because a calendar day is the day where the person is standing.
 *
 * This is the English formatting locale. Screens that follow the chosen interface language derive their locale from the
 * language choice with this as the English value; screens not yet translated format with this constant, matching their
 * English copy. `src/format-locale.test.ts` fails for any formatting call that does not take its locale from here or from
 * a locale derived beside it.
 */
export const FORMAT_LOCALE = 'en-US';
