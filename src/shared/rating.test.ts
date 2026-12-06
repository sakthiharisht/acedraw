import { describe, expect, it } from 'vitest';
import { describeAnswers, isStartingAnswers, startingLevel } from './rating';
import type { StartingAnswers } from './types';

const answers = (years: StartingAnswers['years'], competition: StartingAnswers['competition'], often: StartingAnswers['often'], rally: StartingAnswers['rally']) => ({
  years,
  competition,
  often,
  rally,
});

describe('starting grade from the four questions', () => {
  it('runs from C3 for a beginner to A1 for a top player', () => {
    expect(startingLevel(answers('under-1', 'none', 'rarely', 'learning'))).toBe(1);
    expect(startingLevel(answers('over-5', 'top', 'more', 'advanced'))).toBe(9);
  });

  it('puts typical newcomers where an organiser would', () => {
    // A regular social player of some years: the middle of B.
    expect(startingLevel(answers('over-5', 'lower', 'weekly', 'steady'))).toBe(5);
    // Plays a lot but has never competed and is still steady at an easy pace: B3.
    expect(startingLevel(answers('1-5', 'none', 'more', 'steady'))).toBe(4);
    // A former top-grade player coming back: an A, but not the top of it.
    expect(startingLevel(answers('over-5', 'top', 'rarely', 'strong'))).toBe(7);
    // Getting back into it after a long break, never competed: a C.
    expect(startingLevel(answers('over-5', 'none', 'rarely', 'learning'))).toBe(3);
  });

  it('needs an answer to every question, from its own choices', () => {
    expect(isStartingAnswers(answers('1-5', 'middle', 'weekly', 'strong'))).toBe(true);
    expect(isStartingAnswers({ years: '1-5', competition: 'middle', often: 'weekly' })).toBe(false);
    expect(isStartingAnswers({ years: '1-5', competition: 'middle', often: 'weekly', rally: 'brilliant' })).toBe(false);
    expect(isStartingAnswers(null)).toBe(false);
  });

  it('describes the answers for the organiser', () => {
    expect(describeAnswers(answers('over-5', 'middle', 'weekly', 'strong'))).toEqual([
      'played over 5 years',
      'mid-grade interclub',
      'plays weekly',
      'rallies with pace and placement',
    ]);
  });
});
