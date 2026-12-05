import type { CourtId, DrawConfig, PastRound, PlayerId } from './types';

/** When two players last partnered or opposed each other. */
export interface Occurrence {
  thisSession: boolean;
  roundNumber: number;
  daysAgo: number;
}

/**
 * Everything the engine needs from match history, indexed by player position
 * (0 to n-1) for speed. History about players who are not here is ignored.
 */
export class HistoryIndex {
  readonly sitOuts: Int32Array;
  readonly played: Int32Array;
  readonly recentSitOuts: Float64Array;
  readonly singlesPlayed: Int32Array;
  readonly maxPlayed: number;

  private readonly partners: Float64Array;
  private readonly opponents: Float64Array;
  private readonly lastPartnered = new Map<number, Occurrence>();
  private readonly lastOpposed = new Map<number, Occurrence>();
  private readonly courtCounts: Map<CourtId, number>[];

  constructor(
    private readonly n: number,
    indexOf: ReadonlyMap<PlayerId, number>,
    rounds: readonly PastRound[],
    config: DrawConfig,
  ) {
    this.sitOuts = new Int32Array(n);
    this.played = new Int32Array(n);
    this.recentSitOuts = new Float64Array(n);
    this.singlesPlayed = new Int32Array(n);
    this.partners = new Float64Array(n * n);
    this.opponents = new Float64Array(n * n);
    this.courtCounts = Array.from({ length: n }, () => new Map<CourtId, number>());

    for (const round of rounds) {
      if (!round.thisSession && round.daysAgo > config.lookbackDays) continue;
      const weight = round.thisSession
        ? 1
        : config.recentFactor * 0.5 ** (round.daysAgo / config.recentHalfLifeDays);
      const when: Occurrence = {
        thisSession: round.thisSession,
        roundNumber: round.roundNumber,
        daysAgo: round.thisSession ? 0 : round.daysAgo,
      };

      for (const match of round.matches) {
        const [teamA, teamB] = match.teams.map((team) =>
          team.map((id) => indexOf.get(id)).filter((i): i is number => i !== undefined),
        ) as [number[], number[]];
        const singles = match.teams[0].length === 1 && match.teams[1].length === 1;

        for (const team of [teamA, teamB]) {
          for (let i = 0; i < team.length; i++) {
            for (let j = i + 1; j < team.length; j++) {
              this.add(this.partners, this.lastPartnered, team[i]!, team[j]!, weight, when);
            }
          }
        }
        for (const a of teamA) {
          for (const b of teamB) this.add(this.opponents, this.lastOpposed, a, b, weight, when);
        }
        if (round.thisSession) {
          for (const p of [...teamA, ...teamB]) {
            this.played[p]! += 1;
            if (singles) this.singlesPlayed[p]! += 1;
            const counts = this.courtCounts[p]!;
            counts.set(match.courtId, (counts.get(match.courtId) ?? 0) + 1);
          }
        }
      }

      for (const id of round.sittingOut) {
        const p = indexOf.get(id);
        if (p === undefined) continue;
        if (round.thisSession) this.sitOuts[p]! += 1;
        else this.recentSitOuts[p]! += weight;
      }
    }

    this.maxPlayed = this.played.reduce((max, value) => Math.max(max, value), 0);
  }

  partnerWeight(a: number, b: number): number {
    return this.partners[a * this.n + b]!;
  }

  opponentWeight(a: number, b: number): number {
    return this.opponents[a * this.n + b]!;
  }

  lastPartner(a: number, b: number): Occurrence | undefined {
    return this.lastPartnered.get(this.key(a, b));
  }

  lastOpponent(a: number, b: number): Occurrence | undefined {
    return this.lastOpposed.get(this.key(a, b));
  }

  courtCount(p: number, courtId: CourtId): number {
    return this.courtCounts[p]!.get(courtId) ?? 0;
  }

  private key(a: number, b: number): number {
    return a < b ? a * this.n + b : b * this.n + a;
  }

  private add(
    matrix: Float64Array,
    last: Map<number, Occurrence>,
    a: number,
    b: number,
    weight: number,
    when: Occurrence,
  ): void {
    matrix[a * this.n + b]! += weight;
    matrix[b * this.n + a]! += weight;
    const key = this.key(a, b);
    const previous = last.get(key);
    if (!previous || isMoreRecent(when, previous)) last.set(key, when);
  }
}

function isMoreRecent(a: Occurrence, b: Occurrence): boolean {
  if (a.thisSession !== b.thisSession) return a.thisSession;
  if (a.thisSession) return a.roundNumber > b.roundNumber;
  if (a.daysAgo !== b.daysAgo) return a.daysAgo < b.daysAgo;
  return a.roundNumber > b.roundNumber;
}
