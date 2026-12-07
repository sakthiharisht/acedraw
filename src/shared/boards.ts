import type { PublishedRound } from './types';

/*
 * When the players' boards change, inside and outside: shared so they change
 * together, and kept apart from the drawing so it can be tested.
 */

/** The last stretch of a round, when the boards' clock turns: time to finish the game you're in. */
export const LAST_MINUTES = 2;
export const ENDING_MS = LAST_MINUTES * 60_000;

/** After the bell, how long the boards show "TIME" before going back to the welcome screen. */
const TIME_SHOWN_MS = 60_000;
/** The least it shows, even when the organiser gets straight on with the next round. */
const TIME_SHOWN_AT_LEAST_MS = 20_000;

/**
 * True once a finished round has had its moment: a minute after the bell, or
 * sooner when the organiser starts changing the next draft. The boards then go
 * back to the welcome screen until the next round goes up.
 */
export function restingAfter(round: PublishedRound, draftChangedAt: string | null, now: number): boolean {
  const end = round.endedAt ?? round.endsAt;
  if (!end) return false;
  const since = now - Date.parse(end);
  if (since < 0) return false;
  const working = draftChangedAt !== null && Date.parse(draftChangedAt) > Date.parse(end);
  return since >= TIME_SHOWN_MS || (working && since >= TIME_SHOWN_AT_LEAST_MS);
}
