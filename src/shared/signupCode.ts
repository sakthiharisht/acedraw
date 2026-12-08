import type { Gender, PlayerPreferences } from '../engine/types';
import { asksWhen, isStartingAnswers, STARTING_QUESTIONS } from './rating';
import type { StartingAnswers } from './types';

/**
 * Sign-up codes. Someone answers the sign-up questions on their phone, on a
 * page that sends nothing anywhere, and gets a short code like K7QM4. At the
 * club they type their name and the code, and AceDraw reads their answers
 * back out of it. The clubhouse has no internet, so the code is how the
 * answers travel.
 *
 * A code is 5 characters: 4 carry the answers, the last is a check character
 * that catches a mistyped or swapped character. The characters are Crockford's
 * base 32 (no I, L, O or U), and reading is forgiving: lower case, spaces and
 * dashes are fine, and O, I and L are read as 0, 1 and 1.
 *
 * Codes already given out must keep reading the same, so don't change the
 * order of anything below. New questions or answers need a new range of
 * numbers above KINDS, read alongside this one.
 */

/** What a sign-up code carries: the starting answers and the games they like. */
export interface SignUpAnswers {
  answers: StartingAnswers;
  preferences: PlayerPreferences;
  /** Left out: not answered. null: rather not say. */
  gender?: Gender | null;
}

export const CODE_LENGTH = 5;
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const BASE = ALPHABET.length;
const DATA_CHARS = CODE_LENGTH - 1;
const SPACE = BASE ** DATA_CHARS; // 2^20

const [OFTEN, COMPETITION, RALLY, LAST_COMPETED] = STARTING_QUESTIONS;
const values = <V>(q: { options: { value: V }[] }) => q.options.map((o) => o.value);
const COMPETED: StartingAnswers['competition'][] = values(COMPETITION).filter((v) => v !== 'none');
const GENDERS: (Gender | null | undefined)[] = [undefined, 'female', 'male', null];
const FORMATS: PlayerPreferences['doublesFormat'][] = ['any', 'mixed', 'same-gender'];
const STYLES: PlayerPreferences['gameStyle'][] = ['either', 'social', 'competitive'];

/** Each part of the answers, with how many values it can take. Competition and "when" go together: "when" is only asked after competition. */
const PARTS = [
  values(OFTEN).length,
  1 + COMPETED.length * values(LAST_COMPETED).length,
  values(RALLY).length,
  GENDERS.length,
  FORMATS.length,
  STYLES.length,
  2, // happy to play stronger players
  2, // happy to play weaker players
  2, // singles
];
/** How many different sets of answers there are: 34,560, out of the 2^20 that 4 characters hold. */
const KINDS = PARTS.reduce((a, b) => a * b, 1);

// Spreads the numbers out over the whole space, so codes don't all start with 0 or 1.
const SPREAD = 0x9e3b5;
const SHIFT = 0x5a2c7;
const UNSPREAD = (() => {
  let inverse = SPREAD;
  for (let i = 0; i < 5; i++) inverse = (inverse * ((2 - ((SPREAD * inverse) % SPACE) + SPACE) % SPACE)) % SPACE;
  return inverse;
})();

function partsOf({ answers, preferences, gender }: SignUpAnswers): number[] {
  const competition = asksWhen(answers)
    ? 1 + COMPETED.indexOf(answers.competition) * values(LAST_COMPETED).length + values(LAST_COMPETED).indexOf(answers.lastCompeted!)
    : 0;
  return [
    values(OFTEN).indexOf(answers.often),
    competition,
    values(RALLY).indexOf(answers.rally),
    GENDERS.indexOf(gender),
    FORMATS.indexOf(preferences.doublesFormat),
    STYLES.indexOf(preferences.gameStyle),
    preferences.playWithStronger ? 1 : 0,
    preferences.playWithWeaker ? 1 : 0,
    preferences.singles ? 1 : 0,
  ];
}

function fromParts(parts: number[]): SignUpAnswers {
  const [often, competition, rally, gender, format, style, stronger, weaker, singles] = parts as [number, number, number, number, number, number, number, number, number];
  const whens = values(LAST_COMPETED);
  const answers: StartingAnswers =
    competition === 0
      ? { often: values(OFTEN)[often]!, competition: 'none', rally: values(RALLY)[rally]! }
      : {
          often: values(OFTEN)[often]!,
          competition: COMPETED[Math.floor((competition - 1) / whens.length)]!,
          rally: values(RALLY)[rally]!,
          lastCompeted: whens[(competition - 1) % whens.length]!,
        };
  const said = GENDERS[gender];
  return {
    answers,
    preferences: {
      doublesFormat: FORMATS[format]!,
      gameStyle: STYLES[style]!,
      playWithStronger: stronger === 1,
      playWithWeaker: weaker === 1,
      singles: singles === 1,
    },
    ...(said !== undefined ? { gender: said } : {}),
  };
}

/** Luhn mod 32: the character that makes the code add up. Catches any one character typed wrong and most neighbours swapped. */
function checkFor(digits: number[]): number {
  let sum = 0;
  digits
    .slice()
    .reverse()
    .forEach((d, i) => {
      const add = i % 2 === 0 ? d * 2 : d;
      sum += Math.floor(add / BASE) + (add % BASE);
    });
  return (BASE - (sum % BASE)) % BASE;
}

/** The code for someone's answers. */
export function encodeSignUp(said: SignUpAnswers): string {
  if (!isStartingAnswers(said.answers)) throw new Error('The sign-up questions need answering first');
  const parts = partsOf(said);
  if (parts.some((p) => p < 0)) throw new Error("Those aren't answers the sign-up page gives");
  const n = parts.reduce((total, part, i) => total * PARTS[i]! + part, 0);
  let x = (n * SPREAD + SHIFT) % SPACE;
  const digits: number[] = [];
  for (let i = 0; i < DATA_CHARS; i++) {
    digits.unshift(x % BASE);
    x = Math.floor(x / BASE);
  }
  return [...digits, checkFor(digits)].map((d) => ALPHABET[d]).join('');
}

/** The code as someone typed it, tidied: upper case, no spaces or dashes, O read as 0 and I or L as 1. */
export function tidyCode(text: string): string {
  return text
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}

/** The answers in a code, or null if it isn't one: mistyped, or not a sign-up code at all. */
export function decodeSignUp(text: string): SignUpAnswers | null {
  const code = tidyCode(text);
  if (code.length !== CODE_LENGTH) return null;
  const digits = [...code].map((c) => ALPHABET.indexOf(c));
  if (digits.some((d) => d < 0)) return null;
  const data = digits.slice(0, DATA_CHARS);
  if (checkFor(data) !== digits[DATA_CHARS]) return null;
  const x = data.reduce((total, d) => total * BASE + d, 0);
  let n = (((x - SHIFT + SPACE) % SPACE) * UNSPREAD) % SPACE;
  if (n >= KINDS) return null;
  const parts: number[] = [];
  for (let i = PARTS.length - 1; i >= 0; i--) {
    parts.unshift(n % PARTS[i]!);
    n = Math.floor(n / PARTS[i]!);
  }
  return fromParts(parts);
}
