import type { StartingAnswers } from './types';

interface Question<K extends keyof StartingAnswers> {
  key: K;
  question: string;
  options: {
    value: StartingAnswers[K];
    /** On the sign-up form. */
    label: string;
    /** On the player's profile, where it is read without the question. */
    summary: string;
    points: number;
  }[];
}

/**
 * The four questions a new player answers when they add themselves, and what
 * each answer is worth. Competition and how they rally count most: they say
 * the most about how someone plays now.
 */
export const STARTING_QUESTIONS: [Question<'years'>, Question<'competition'>, Question<'often'>, Question<'rally'>] = [
  {
    key: 'years',
    question: 'How long have you played tennis?',
    options: [
      { value: 'under-1', label: 'Less than a year', summary: 'played under a year', points: 0 },
      { value: '1-5', label: '1 to 5 years', summary: 'played 1 to 5 years', points: 1 },
      { value: 'over-5', label: 'More than 5 years', summary: 'played over 5 years', points: 2 },
    ],
  },
  {
    key: 'competition',
    question: 'Have you played competition tennis?',
    options: [
      { value: 'none', label: 'No', summary: 'no competition', points: 0 },
      { value: 'lower', label: 'Club tournaments or lower-grade interclub', summary: 'lower-grade competition', points: 1 },
      { value: 'middle', label: 'Mid-grade interclub', summary: 'mid-grade interclub', points: 2 },
      { value: 'top', label: 'Top-grade interclub or higher', summary: 'top-grade interclub or higher', points: 3 },
    ],
  },
  {
    key: 'often',
    question: 'How often do you play these days?',
    options: [
      { value: 'rarely', label: 'Rarely, or just getting back into it', summary: 'plays rarely', points: 0 },
      { value: 'weekly', label: 'About once a week', summary: 'plays weekly', points: 1 },
      { value: 'more', label: 'Twice a week or more', summary: 'plays twice a week or more', points: 2 },
    ],
  },
  {
    key: 'rally',
    question: 'How do you rally?',
    options: [
      { value: 'learning', label: 'Still learning to keep the ball going', summary: 'still learning to rally', points: 0 },
      { value: 'steady', label: 'Steady, at an easy pace', summary: 'rallies steadily', points: 1 },
      { value: 'strong', label: 'Steady with pace and placement', summary: 'rallies with pace and placement', points: 2 },
      { value: 'advanced', label: 'Pace, spin and control, even under pressure', summary: 'pace, spin and control', points: 3 },
    ],
  },
];

/** The answers' points (0 to 10) spread over the grades, C3 = 1 up to A1 = 9. */
export function startingLevel(answers: StartingAnswers): number {
  let points = 0;
  for (const q of STARTING_QUESTIONS) points += q.options.find((o) => o.value === answers[q.key])?.points ?? 0;
  return Math.min(9, Math.max(1, 1 + Math.round(points * 0.8)));
}

/** True when every question has one of its own answers. */
export function isStartingAnswers(value: unknown): value is StartingAnswers {
  if (typeof value !== 'object' || value === null) return false;
  const answers = value as Record<string, unknown>;
  return STARTING_QUESTIONS.every((q) => q.options.some((o) => o.value === answers[q.key]));
}

/** The answers in a few words each, for the organiser: "played over 5 years", "mid-grade interclub"... */
export function describeAnswers(answers: StartingAnswers): string[] {
  return STARTING_QUESTIONS.map((q) => q.options.find((o) => o.value === answers[q.key])?.summary ?? '').filter(Boolean);
}
