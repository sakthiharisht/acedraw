import { describe, expect, it } from 'vitest';
import type { Gender, PlayerPreferences } from '../engine/types';
import { STARTING_QUESTIONS } from './rating';
import { CODE_LENGTH, decodeSignUp, encodeSignUp, type SignUpAnswers, tidyCode } from './signupCode';
import type { StartingAnswers } from './types';

const [OFTEN, COMPETITION, RALLY, LAST_COMPETED] = STARTING_QUESTIONS;
const values = <V>(q: { options: { value: V }[] }) => q.options.map((o) => o.value);

/** Every set of answers the sign-up page can give. */
function everyAnswer(): SignUpAnswers[] {
  const answers: StartingAnswers[] = [];
  for (const often of values(OFTEN))
    for (const rally of values(RALLY))
      for (const competition of values(COMPETITION)) {
        if (competition === 'none') answers.push({ often, competition, rally });
        else for (const lastCompeted of values(LAST_COMPETED)) answers.push({ often, competition, rally, lastCompeted });
      }
  const all: SignUpAnswers[] = [];
  for (const a of answers)
    for (const gender of [undefined, 'female', 'male', null] as (Gender | null | undefined)[])
      for (const doublesFormat of ['any', 'mixed', 'same-gender'] as const)
        for (const gameStyle of ['either', 'social', 'competitive'] as const)
          for (const playWithStronger of [true, false])
            for (const playWithWeaker of [true, false])
              for (const singles of [true, false]) {
                const preferences: PlayerPreferences = { doublesFormat, gameStyle, playWithStronger, playWithWeaker, singles };
                all.push({ answers: a, preferences, ...(gender !== undefined ? { gender } : {}) });
              }
  return all;
}

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const sample = everyAnswer().filter((_, i) => i % 97 === 0);

const someone: SignUpAnswers = {
  answers: { often: 'weekly', competition: 'middle', rally: 'strong', lastCompeted: '5-10' },
  preferences: { doublesFormat: 'mixed', gameStyle: 'either', playWithStronger: true, playWithWeaker: true, singles: false },
  gender: 'female',
};

describe('sign-up codes', () => {
  it('reads back every set of answers the page can give, each with its own code', () => {
    const all = everyAnswer();
    expect(all).toHaveLength(34_560);
    const codes = new Set<string>();
    for (const said of all) {
      const code = encodeSignUp(said);
      expect(code).toMatch(new RegExp(`^[${ALPHABET}]{${CODE_LENGTH}}$`));
      expect(decodeSignUp(code)).toEqual(said);
      codes.add(code);
    }
    expect(codes.size).toBe(all.length);
  });

  it("keeps the codes it has given out: they're on people's phones", () => {
    expect(encodeSignUp(someone)).toBe('1VD5H');
    expect(decodeSignUp('1VD5H')).toEqual(someone);
  });

  it("doesn't start every code the same way", () => {
    const firsts = new Set(sample.map((s) => encodeSignUp(s).charAt(0)));
    expect(firsts.size).toBeGreaterThan(20);
  });

  it('catches any one character typed wrong', () => {
    for (const said of sample) {
      const code = encodeSignUp(said);
      for (let i = 0; i < code.length; i++)
        for (const c of ALPHABET) {
          if (c === code[i]) continue;
          expect(decodeSignUp(code.slice(0, i) + c + code.slice(i + 1))).toBeNull();
        }
    }
  });

  it('catches neighbours swapped, but for 0 and Z', () => {
    for (const said of sample) {
      const code = encodeSignUp(said);
      for (let i = 0; i < code.length - 1; i++) {
        const [a, b] = [code[i]!, code[i + 1]!];
        if (a === b || (a + b).match(/^(0Z|Z0)$/)) continue;
        expect(decodeSignUp(code.slice(0, i) + b + a + code.slice(i + 2))).toBeNull();
      }
    }
  });

  it('reads a code typed loosely', () => {
    expect(tidyCode(' Ivd-5 h ')).toBe('1VD5H');
    expect(decodeSignUp('lvd5h')).toEqual(someone);
    const withOne = sample.map(encodeSignUp).find((c) => c.includes('1'))!;
    expect(decodeSignUp(withOne.replace('1', 'l'))).not.toBeNull();
    expect(decodeSignUp(withOne.replace('1', 'I'))).not.toBeNull();
  });

  it("isn't fooled by things that aren't codes", () => {
    for (const text of ['', '1VD5', '1VD5H0', '1VD5U', 'hello', '!!!!!']) expect(decodeSignUp(text)).toBeNull();
    // Only about 1 in 30 of the numbers 4 characters hold are answers, so even a made-up code that adds up is rarely one.
    let prefixes = 0;
    let real = 0;
    for (let n = 0; n < 32 ** 4; n += 101) {
      const prefix = [n >> 15, (n >> 10) % 32, (n >> 5) % 32, n % 32].map((d) => ALPHABET[d]).join('');
      prefixes++;
      if ([...ALPHABET].some((c) => decodeSignUp(prefix + c) !== null)) real++;
    }
    expect(real / prefixes).toBeLessThan(0.05);
  });

  it('needs the questions answered', () => {
    expect(() => encodeSignUp({ ...someone, answers: { often: 'weekly', competition: 'middle', rally: 'strong' } })).toThrow();
    expect(() => encodeSignUp({ ...someone, answers: { ...someone.answers, competition: 'none' } })).toThrow();
  });
});
