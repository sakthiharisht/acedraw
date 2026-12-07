import { describe, expect, it } from 'vitest';
import { asksWhen, describeAnswers, isStartingAnswers, readStartingAnswers, startingLevel } from './rating';
import type { StartingAnswers } from './types';

const answers = (
  often: StartingAnswers['often'],
  competition: StartingAnswers['competition'],
  rally: StartingAnswers['rally'],
  lastCompeted?: StartingAnswers['lastCompeted'],
): StartingAnswers => ({ often, competition, rally, ...(lastCompeted ? { lastCompeted } : {}) });

describe('starting grade from the questions', () => {
  it('runs from C3 for a beginner to A1 for a top player', () => {
    expect(startingLevel(answers('rarely', 'none', 'learning'))).toBe(1);
    expect(startingLevel(answers('more', 'top', 'advanced', 'recent'))).toBe(9);
  });

  it('puts typical newcomers where an organiser would', () => {
    // A regular social player who rallies steadily: B3, the bottom of the middle grades.
    expect(startingLevel(answers('weekly', 'none', 'steady'))).toBe(4);
    // The same, but plays club tournaments too: B2.
    expect(startingLevel(answers('weekly', 'lower', 'steady', 'recent'))).toBe(5);
    // Plays mid-grade interclub now, with pace: A3.
    expect(startingLevel(answers('weekly', 'middle', 'strong', 'recent'))).toBe(7);
    // Getting back into it, never competed, still learning: C3.
    expect(startingLevel(answers('rarely', 'none', 'learning'))).toBe(1);
  });

  it('counts competition less after 5 years, and less again after 10', () => {
    // A top-grade player coming back after a break.
    expect(startingLevel(answers('rarely', 'top', 'strong', 'recent'))).toBe(7);
    expect(startingLevel(answers('rarely', 'top', 'strong', '5-10'))).toBe(6);
    expect(startingLevel(answers('rarely', 'top', 'strong', 'over-10'))).toBe(5);
    // Club tournaments long ago count for nothing, and never below nothing.
    expect(startingLevel(answers('weekly', 'lower', 'steady', 'over-10'))).toBe(startingLevel(answers('weekly', 'none', 'steady')));
  });

  it('asks when only of someone who has played competition', () => {
    expect(asksWhen({ competition: 'none' })).toBe(false);
    expect(asksWhen({})).toBe(false);
    expect(asksWhen({ competition: 'lower' })).toBe(true);
    expect(isStartingAnswers(answers('weekly', 'middle', 'strong', '5-10'))).toBe(true);
    expect(isStartingAnswers(answers('weekly', 'none', 'strong'))).toBe(true);
    // Competition without when, or when without competition, isn't a full set.
    expect(isStartingAnswers(answers('weekly', 'middle', 'strong'))).toBe(false);
    expect(isStartingAnswers(answers('weekly', 'none', 'strong', 'recent'))).toBe(false);
  });

  it('needs an answer to every question, from its own choices', () => {
    expect(isStartingAnswers({ often: 'weekly', competition: 'none' })).toBe(false);
    expect(isStartingAnswers({ often: 'weekly', competition: 'none', rally: 'brilliant' })).toBe(false);
    expect(isStartingAnswers({ often: 'weekly', competition: 'lower', rally: 'steady', lastCompeted: 'ages ago' })).toBe(false);
    expect(isStartingAnswers(null)).toBe(false);
  });

  it('still reads the answers of players who joined before "when" was asked', () => {
    expect(readStartingAnswers({ years: 'over-5', competition: 'middle', often: 'weekly', rally: 'strong' })).toEqual({
      often: 'weekly',
      competition: 'middle',
      rally: 'strong',
    });
    expect(readStartingAnswers({ often: 'weekly', competition: 'middle', rally: 'strong', lastCompeted: '5-10' })).toEqual(
      answers('weekly', 'middle', 'strong', '5-10'),
    );
    expect(readStartingAnswers({ often: 'weekly', competition: 'middle' })).toBeNull();
    expect(readStartingAnswers('weekly')).toBeNull();
  });

  it('describes the answers for the organiser', () => {
    expect(describeAnswers(answers('weekly', 'middle', 'strong', '5-10'))).toEqual([
      'plays weekly',
      'mid-grade interclub 5 to 10 years ago',
      'rallies with pace and placement',
    ]);
    expect(describeAnswers(answers('rarely', 'none', 'learning'))).toEqual(['plays rarely', 'no competition', 'still learning to rally']);
  });
});
