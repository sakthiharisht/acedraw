import type { DrawResult, PastRound } from '../engine';

/** Records a published draw as a round of history. */
export function toPastRound(result: DrawResult, roundNumber: number): PastRound {
  return {
    thisSession: true,
    daysAgo: 0,
    roundNumber,
    matches: result.courts.map((c) => ({ courtId: c.courtId, teams: c.teams })),
    sittingOut: [...result.sittingOut],
  };
}

/** Moves a finished session's rounds into the past, `days` before the next one. */
export function age(rounds: readonly PastRound[], days: number): PastRound[] {
  return rounds.map((r) => ({
    ...r,
    thisSession: false,
    daysAgo: r.thisSession ? days : r.daysAgo + days,
  }));
}
