import { DEFAULT_CONFIG, makeDraw, type Court, type DrawResult, type PastRound, type Player } from '../engine';
import { createRandom, shuffle } from '../engine/random';
import { makeClub, type SimMember } from './club';
import { toPastRound } from './history';

export type Strategy = 'acedraw' | 'level-sort' | 'random';
export const STRATEGIES: Strategy[] = ['acedraw', 'level-sort', 'random'];

export interface SimOptions {
  weeks: number;
  members: number;
  courts: number;
  rounds: number;
  seed: number;
}

/** Who turns up one night, when they arrive and leave, and any court closed. */
interface Night {
  arrivals: Map<string, number>;
  lastRound: Map<string, number>;
  closedCourt: string | undefined;
}

export interface Report {
  strategy: Strategy;
  nights: number;
  rounds: number;
  courts: number;
  singlesCourts: number;
  avgTeamGap: number;
  lopsidedPct: number;
  partnerRepeatsPerNight: number;
  recentPartnerRepeatsPerNight: number;
  opponentRepeatsPerNight: number;
  levelPreferenceBreaksPerNight: number;
  styleClashesPerNight: number;
  formatMetPct: number;
  sitOutsPerNight: number;
  unfairSitOuts: number;
  needsFixPct: number;
  avgMs: number;
  maxMs: number;
}

type SimDraw = Pick<DrawResult, 'courts' | 'sittingOut'> & { ms: number };

const pairKey = (a: string, b: string) => (a < b ? `${a}+${b}` : `${b}+${a}`);

export function simulate(options: SimOptions): { club: SimMember[]; reports: Report[] } {
  const club = makeClub(options.members, options.seed);
  const nights = makeNights(club, options);
  const reports = STRATEGIES.map((strategy) => runStrategy(strategy, club, nights, options));
  return { club, reports };
}

function makeNights(club: SimMember[], options: SimOptions): Night[] {
  const random = createRandom(options.seed + 1);
  return Array.from({ length: options.weeks }, () => {
    const arrivals = new Map<string, number>();
    const lastRound = new Map<string, number>();
    for (const m of club) {
      if (random() >= m.attendance) continue;
      const roll = random();
      arrivals.set(m.id, roll < 0.1 ? 2 + Math.floor(random() * 2) : 1);
      lastRound.set(m.id, roll > 0.9 ? 3 : options.rounds);
    }
    const closedCourt = random() < 0.1 ? `c${1 + Math.floor(random() * options.courts)}` : undefined;
    return { arrivals, lastRound, closedCourt };
  });
}

function runStrategy(strategy: Strategy, club: SimMember[], nights: Night[], options: SimOptions): Report {
  const random = createRandom(options.seed + 2);
  const byId = new Map(club.map((m) => [m.id, m]));
  const allCourts: Court[] = Array.from({ length: options.courts }, (_, i) => ({ id: `c${i + 1}`, name: `Court ${i + 1}` }));
  const pastNights: PastRound[][] = [];
  const t = {
    rounds: 0, courts: 0, singles: 0, gapSum: 0, lopsided: 0, partnerRepeats: 0, recentRepeats: 0,
    opponentRepeats: 0, prefBreaks: 0, styleClashes: 0, formatWishes: 0, formatMet: 0,
    sitOuts: 0, unfair: 0, needsFix: 0, msSum: 0, msMax: 0,
  };

  nights.forEach((night, week) => {
    const tonight: PastRound[] = [];
    const partnersTonight = new Set<string>();
    const opponentsTonight = new Set<string>();
    const recentPartners = new Set<string>();
    for (const past of pastNights.slice(-2)) {
      for (const round of past) for (const m of round.matches) for (const team of m.teams) {
        if (team.length === 2) recentPartners.add(pairKey(team[0]!, team[1]!));
      }
    }
    const sitOuts = new Map<string, number>();
    const played = new Map<string, number>();

    for (let round = 1; round <= options.rounds; round++) {
      const here = club.filter(
        (m) => (night.arrivals.get(m.id) ?? Infinity) <= round && (night.lastRound.get(m.id) ?? 0) >= round,
      );
      const courts = allCourts.filter((c) => c.id !== night.closedCourt);
      const history: PastRound[] = [
        ...pastNights.flatMap((rounds, i) =>
          rounds.map((r) => ({ ...r, thisSession: false, daysAgo: 7 * (week - i) })),
        ),
        ...tonight,
      ].filter((r) => r.thisSession || r.daysAgo <= 28);

      const draw: SimDraw =
        strategy === 'acedraw'
          ? (() => {
              const result = makeDraw({ players: here, courts, history, seed: week * 100 + round });
              return { ...result, ms: result.stats.ms };
            })()
          : baselineDraw(strategy, here, courts, sitOuts, played, random);

      // Sit-out fairness: nobody should sit while someone playing has sat out less.
      const playing = here.filter((m) => !draw.sittingOut.includes(m.id));
      const fewest = Math.min(...playing.map((m) => sitOuts.get(m.id) ?? 0));
      for (const id of draw.sittingOut) {
        if ((sitOuts.get(id) ?? 0) > fewest) t.unfair++;
        sitOuts.set(id, (sitOuts.get(id) ?? 0) + 1);
      }
      for (const m of playing) played.set(m.id, (played.get(m.id) ?? 0) + 1);
      t.sitOuts += draw.sittingOut.length;
      t.rounds++;
      t.msSum += draw.ms;
      t.msMax = Math.max(t.msMax, draw.ms);

      for (const court of draw.courts) {
        if (court.kind === 'singles') {
          t.singles++;
          continue;
        }
        t.courts++;
        const [teamA, teamB] = court.teams.map((team) => team.map((id) => byId.get(id)!)) as [SimMember[], SimMember[]];
        const everyone = [...teamA, ...teamB];
        const gap = Math.abs(sum(teamA) - sum(teamB));
        t.gapSum += gap;
        let fix = gap >= 2;
        if (gap >= 2) t.lopsided++;

        for (const team of [teamA, teamB]) {
          const key = pairKey(team[0]!.id, team[1]!.id);
          if (partnersTonight.has(key)) {
            t.partnerRepeats++;
            fix = true;
          } else if (recentPartners.has(key)) t.recentRepeats++;
          partnersTonight.add(key);
        }
        for (const a of teamA) for (const b of teamB) {
          const key = pairKey(a.id, b.id);
          if (opponentsTonight.has(key)) t.opponentRepeats++;
          opponentsTonight.add(key);
        }
        if (breaksLevelPreference(everyone)) {
          t.prefBreaks++;
          fix = true;
        }
        const styles = new Set(everyone.map((m) => m.preferences.gameStyle));
        if (styles.has('competitive') && styles.has('social')) t.styleClashes++;
        const format = courtFormat(teamA, teamB);
        for (const m of everyone) {
          if (m.preferences.doublesFormat === 'any' || !m.gender) continue;
          t.formatWishes++;
          if (m.preferences.doublesFormat === format) t.formatMet++;
        }
        if (fix) t.needsFix++;
      }
      tonight.push(toPastRound({ ...draw, unusedCourts: [], warnings: [], cost: 0, stats: { moves: 0, ms: 0 } }, round));
    }
    pastNights.push(tonight);
  });

  const perNight = (x: number) => x / nights.length;
  return {
    strategy,
    nights: nights.length,
    rounds: t.rounds,
    courts: t.courts,
    singlesCourts: t.singles,
    avgTeamGap: t.gapSum / t.courts,
    lopsidedPct: (100 * t.lopsided) / t.courts,
    partnerRepeatsPerNight: perNight(t.partnerRepeats),
    recentPartnerRepeatsPerNight: perNight(t.recentRepeats),
    opponentRepeatsPerNight: perNight(t.opponentRepeats),
    levelPreferenceBreaksPerNight: perNight(t.prefBreaks),
    styleClashesPerNight: perNight(t.styleClashes),
    formatMetPct: t.formatWishes ? (100 * t.formatMet) / t.formatWishes : 100,
    sitOutsPerNight: perNight(t.sitOuts),
    unfairSitOuts: t.unfair,
    needsFixPct: (100 * t.needsFix) / t.courts,
    avgMs: t.msSum / t.rounds,
    maxMs: t.msMax,
  };
}

/**
 * Simple comparison methods, doubles only, with the same fair sit-out rule:
 * players with the fewest sit-outs and most games tonight sit out first.
 */
function baselineDraw(
  strategy: Exclude<Strategy, 'acedraw'>,
  here: SimMember[],
  courts: Court[],
  sitOuts: Map<string, number>,
  played: Map<string, number>,
  random: () => number,
): SimDraw {
  const doubles = Math.min(courts.length, Math.floor(here.length / 4));
  const benchCount = here.length - doubles * 4;
  const tie = new Map(here.map((m) => [m.id, random()]));
  const order = [...here].sort(
    (a, b) =>
      (sitOuts.get(a.id) ?? 0) - (sitOuts.get(b.id) ?? 0) ||
      (played.get(b.id) ?? 0) - (played.get(a.id) ?? 0) ||
      tie.get(a.id)! - tie.get(b.id)!,
  );
  const bench = order.slice(0, benchCount);
  let playing = here.filter((m) => !bench.includes(m));
  playing =
    strategy === 'random'
      ? shuffle(playing, random)
      : [...playing].sort((a, b) => b.level - a.level || tie.get(a.id)! - tie.get(b.id)!);

  const result: SimDraw = { courts: [], sittingOut: bench.map((m) => m.id), ms: 0 };
  for (let c = 0; c < doubles; c++) {
    const [p1, p2, p3, p4] = playing.slice(c * 4, c * 4 + 4).map((m) => m.id) as [string, string, string, string];
    const teams: [string[], string[]] = strategy === 'random' ? [[p1, p2], [p3, p4]] : [[p1, p4], [p2, p3]];
    result.courts.push({
      courtId: courts[c]!.id,
      courtName: courts[c]!.name,
      kind: 'doubles',
      teams,
      locked: false,
      status: 'green',
      warnings: [],
      cost: 0,
    });
  }
  return result;
}

function sum(team: Player[]): number {
  return team.reduce((total, m) => total + m.level, 0);
}

function breaksLevelPreference(everyone: Player[], band = DEFAULT_CONFIG.sameLevelBand): boolean {
  for (const a of everyone) {
    for (const b of everyone) {
      if (a.level - b.level > band && (!a.preferences.playWithWeaker || !b.preferences.playWithStronger)) return true;
    }
  }
  return false;
}

function courtFormat(teamA: Player[], teamB: Player[]): 'mixed' | 'same-gender' | 'other' {
  const all = [...teamA, ...teamB];
  if (all.some((m) => !m.gender)) return 'other';
  const mixedTeam = (team: Player[]) => team[0]!.gender !== team[1]!.gender;
  if (mixedTeam(teamA) && mixedTeam(teamB)) return 'mixed';
  if (all.every((m) => m.gender === all[0]!.gender)) return 'same-gender';
  return 'other';
}
