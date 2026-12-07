import type { StartingAnswers } from './types';

interface Option<V> {
  value: V;
  /** On the sign-up form. */
  label: string;
  /** A second, smaller line under the label on the sign-up form. */
  detail?: string;
  /** On the player's profile, where it is read without the question. */
  summary: string;
  /** Grade steps this answer adds. For "when", the steps taken off competition. */
  points: number;
}

interface Question<K extends keyof StartingAnswers> {
  key: K;
  question: string;
  options: Option<NonNullable<StartingAnswers[K]>>[];
}

/**
 * The questions a new player answers when they add themselves, and what each
 * answer is worth in grade steps. How they rally counts most: it says the most
 * about how someone plays now. "When" is only asked of someone who has played
 * competition: competition from over 5 years ago counts less.
 */
export const STARTING_QUESTIONS: [Question<'often'>, Question<'competition'>, Question<'rally'>, Question<'lastCompeted'>] = [
  {
    key: 'often',
    question: 'How often do you play these days?',
    options: [
      { value: 'rarely', label: 'Rarely, or getting back into it', summary: 'plays rarely', points: 0 },
      { value: 'weekly', label: 'About once a week', summary: 'plays weekly', points: 1 },
      { value: 'more', label: 'Twice a week or more', summary: 'plays twice a week or more', points: 2 },
    ],
  },
  {
    key: 'competition',
    question: 'Have you played competition tennis?',
    options: [
      { value: 'none', label: 'No', detail: 'Social tennis only', summary: 'no competition', points: 0 },
      { value: 'lower', label: 'Club or lower grade', detail: 'Club tournaments, lower-grade interclub', summary: 'lower-grade competition', points: 1 },
      { value: 'middle', label: 'Mid grade', detail: 'Mid-grade interclub', summary: 'mid-grade interclub', points: 2 },
      { value: 'top', label: 'Top grade', detail: 'Top-grade interclub or higher', summary: 'top-grade interclub', points: 3 },
    ],
  },
  {
    key: 'rally',
    question: 'How do you rally?',
    options: [
      { value: 'learning', label: 'Still learning', detail: 'Keeping the ball going is the hard part', summary: 'still learning to rally', points: 0 },
      { value: 'steady', label: 'Steady', detail: 'At an easy pace', summary: 'rallies steadily', points: 2 },
      { value: 'strong', label: 'Steady with pace', detail: 'And some placement', summary: 'rallies with pace and placement', points: 3 },
      { value: 'advanced', label: 'Pace, spin and control', detail: 'Even under pressure', summary: 'pace, spin and control', points: 4 },
    ],
  },
  {
    key: 'lastCompeted',
    question: 'When did you last play competition?',
    options: [
      { value: 'recent', label: 'In the last 5 years', summary: 'in the last 5 years', points: 0 },
      { value: '5-10', label: '5 to 10 years ago', summary: '5 to 10 years ago', points: 1 },
      { value: 'over-10', label: 'More than 10 years ago', summary: 'more than 10 years ago', points: 2 },
    ],
  },
];

const [OFTEN, COMPETITION, RALLY, LAST_COMPETED] = STARTING_QUESTIONS;

const points = <V>(q: { options: Option<V>[] }, value: V | undefined) => q.options.find((o) => o.value === value)?.points ?? 0;

/** "When" is only asked of someone who has played competition. */
export function asksWhen(answers: Partial<StartingAnswers>): boolean {
  return answers.competition !== undefined && answers.competition !== 'none';
}

/**
 * The starting grade, C3 = 1 up to A1 = 9: one step up from C3 for each point.
 * Competition from 5 to 10 years ago counts one step less, and from over 10 years ago two steps less.
 */
export function startingLevel(answers: StartingAnswers): number {
  const competition = Math.max(0, points(COMPETITION, answers.competition) - points(LAST_COMPETED, answers.lastCompeted));
  return Math.min(9, 1 + competition + points(OFTEN, answers.often) + points(RALLY, answers.rally));
}

/** True when every question asked has one of its own answers, and "when" is there only if it was asked. */
export function isStartingAnswers(value: unknown): value is StartingAnswers {
  if (typeof value !== 'object' || value === null) return false;
  const answers = value as Record<string, unknown>;
  const has = (q: { key: string; options: { value: unknown }[] }) => q.options.some((o) => o.value === answers[q.key]);
  if (![OFTEN, COMPETITION, RALLY].every(has)) return false;
  return asksWhen(answers as Partial<StartingAnswers>) ? has(LAST_COMPETED) : answers.lastCompeted === undefined;
}

/**
 * Answers as the club keeps them. Players who joined before "when" was asked
 * answered a question about how long they had played instead: that is dropped,
 * and they have no "when".
 */
export function readStartingAnswers(value: unknown): StartingAnswers | null {
  if (typeof value !== 'object' || value === null) return null;
  const { often, competition, rally, lastCompeted } = value as Record<string, unknown>;
  const answers = { often, competition, rally, ...(lastCompeted !== undefined ? { lastCompeted } : {}) };
  if (isStartingAnswers(answers)) return answers;
  const all = (q: { key: string; options: { value: unknown }[] }) => q.options.some((o) => o.value === answers[q.key as keyof typeof answers]);
  return [OFTEN, COMPETITION, RALLY].every(all) ? ({ often, competition, rally } as StartingAnswers) : null;
}

/** The answers in a few words each, for the organiser: "plays weekly", "mid-grade interclub 5 to 10 years ago"... */
export function describeAnswers(answers: StartingAnswers): string[] {
  const summary = <V>(q: { options: Option<V>[] }, value: V | undefined) => q.options.find((o) => o.value === value)?.summary ?? '';
  const competition = [summary(COMPETITION, answers.competition), summary(LAST_COMPETED, answers.lastCompeted)].filter(Boolean).join(' ');
  return [summary(OFTEN, answers.often), competition, summary(RALLY, answers.rally)].filter(Boolean);
}
