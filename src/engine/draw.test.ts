import { describe, expect, it } from 'vitest';
import { age, toPastRound } from '../sim/history';
import { makeDraw } from './draw';
import { courts, player, players } from './testing';
import type { DrawInput, DrawResult, PastRound, Player } from './types';

const LEVELS = [9, 8, 7, 6, 6, 5, 5, 4, 4, 3, 2, 1];

function everyoneOnce(result: DrawResult, input: Player[]): void {
  const placed = [...result.courts.flatMap((c) => c.teams.flat()), ...result.sittingOut];
  expect(placed.sort()).toEqual(input.map((p) => p.id).sort());
}

/** Plays a whole session, feeding each draw back in as history. */
function session(input: Omit<DrawInput, 'history'>, rounds: number, past: PastRound[] = []): DrawResult[] {
  const history = [...past];
  const results: DrawResult[] = [];
  for (let round = 1; round <= rounds; round++) {
    const result = makeDraw({ ...input, history, seed: round });
    results.push(result);
    history.push(toPastRound(result, round));
  }
  return results;
}

function partnerships(result: DrawResult): string[] {
  return result.courts
    .filter((c) => c.kind === 'doubles')
    .flatMap((c) => c.teams.map((team) => [...team].sort().join('+')));
}

describe('court plan', () => {
  it('fills 5 courts with 20 players and leaves the 6th free', () => {
    const club = players(20, LEVELS);
    const result = makeDraw({ players: club, courts: courts(6) });
    expect(result.courts).toHaveLength(5);
    expect(result.courts.every((c) => c.kind === 'doubles')).toBe(true);
    expect(result.sittingOut).toEqual([]);
    expect(result.unusedCourts).toEqual(['c6']);
    everyoneOnce(result, club);
  });

  it('uses a spare court for singles so nobody sits out (22 players, 6 courts)', () => {
    const club = players(22, LEVELS);
    club[0]!.preferences.singles = true;
    club[5]!.preferences.singles = true;
    club[9]!.preferences.singles = true;
    const result = makeDraw({ players: club, courts: courts(6) });
    expect(result.courts.filter((c) => c.kind === 'doubles')).toHaveLength(5);
    const singles = result.courts.filter((c) => c.kind === 'singles');
    expect(singles).toHaveLength(1);
    expect(result.sittingOut).toEqual([]);
    for (const id of singles[0]!.teams.flat()) {
      expect(club.find((p) => p.id === id)!.preferences.singles).toBe(true);
    }
    everyoneOnce(result, club);
  });

  it('sits two out when nobody wants singles (22 players, 6 courts)', () => {
    const result = makeDraw({ players: players(22, LEVELS), courts: courts(6) });
    expect(result.courts.filter((c) => c.kind === 'singles')).toHaveLength(0);
    expect(result.sittingOut).toHaveLength(2);
  });

  it('runs 6 doubles courts and sits two out with 26 players', () => {
    const club = players(26, LEVELS, { singles: true });
    const result = makeDraw({ players: club, courts: courts(6) });
    expect(result.courts.filter((c) => c.kind === 'doubles')).toHaveLength(6);
    expect(result.sittingOut).toHaveLength(2);
    everyoneOnce(result, club);
  });

  it('never runs singles when the club turns it off', () => {
    const club = players(22, LEVELS, { singles: true });
    const result = makeDraw({ players: club, courts: courts(6), config: { allowSingles: false } });
    expect(result.courts.every((c) => c.kind === 'doubles')).toBe(true);
    expect(result.sittingOut).toHaveLength(2);
  });

  it('handles fewer than four players', () => {
    const club = [player('a', 5, { singles: true }), player('b', 5, { singles: true }), player('c')];
    const result = makeDraw({ players: club, courts: courts(2) });
    expect(result.courts).toHaveLength(1);
    expect(result.courts[0]!.kind).toBe('singles');
    expect(result.sittingOut).toEqual(['c']);
  });

  it('only uses courts that are available', () => {
    const available = courts(6).filter((c) => c.id !== 'c2');
    const result = makeDraw({ players: players(24, LEVELS), courts: available });
    expect(result.courts.map((c) => c.courtId)).not.toContain('c2');
    expect(result.sittingOut).toHaveLength(4);
  });
});

describe('repeatability', () => {
  it('gives the same draw for the same input and seed', () => {
    const input = { players: players(22, LEVELS), courts: courts(6), seed: 42 };
    const a = makeDraw(input);
    const b = makeDraw(input);
    expect(a.courts.map((c) => c.teams)).toEqual(b.courts.map((c) => c.teams));
    expect(a.sittingOut).toEqual(b.sittingOut);
  });
});

describe('variety', () => {
  it('avoids repeat partners across a 5-round night', () => {
    const results = session({ players: players(16, LEVELS), courts: courts(4) }, 5);
    const all = results.flatMap(partnerships);
    expect(new Set(all).size).toBe(all.length);
  });

  it('flags a repeat partner the engine could not avoid', () => {
    // Four players have only three partner combinations, so round 4 must repeat.
    const results = session({ players: players(4, [5]), courts: courts(1) }, 4);
    const warnings = results[3]!.courts[0]!.warnings;
    const repeat = warnings.find((w) => w.code === 'partner-repeat');
    expect(repeat?.severity).toBe('red');
    expect(repeat?.message).toMatch(/already partnered in round \d/);
    expect(results[3]!.courts[0]!.status).toBe('red');
  });

  it("avoids last week's partners", () => {
    const club = players(8, [5]);
    const lastWeek = session({ players: club, courts: courts(2) }, 1);
    const past = age([toPastRound(lastWeek[0]!, 1)], 7);
    const thisWeek = makeDraw({ players: club, courts: courts(2), history: past, seed: 7 });
    const before = new Set(partnerships(lastWeek[0]!));
    expect(partnerships(thisWeek).filter((p) => before.has(p))).toEqual([]);
  });
});

describe('sitting out', () => {
  it('sits nobody out twice before everyone has sat out once', () => {
    const results = session({ players: players(26, LEVELS), courts: courts(6) }, 6);
    const counts = new Map<string, number>();
    for (const r of results) for (const id of r.sittingOut) counts.set(id, (counts.get(id) ?? 0) + 1);
    expect(Math.max(...counts.values())).toBe(1);
    expect(results.every((r) => r.warnings.every((w) => w.code !== 'sit-out-again'))).toBe(true);
  });

  it("doesn't sit a latecomer out as soon as they arrive", () => {
    const club = players(25, LEVELS);
    const early = session({ players: club, courts: courts(6) }, 2);
    const history = early.map((r, i) => toPastRound(r, i + 1));
    const latecomer = player('late', 5);
    const round3 = makeDraw({ players: [...club, latecomer], courts: courts(6), history, seed: 3 });
    expect(round3.sittingOut).toHaveLength(2);
    expect(round3.sittingOut).not.toContain('late');
    const satAlready = new Set(early.flatMap((r) => r.sittingOut));
    for (const id of round3.sittingOut) expect(satAlready.has(id)).toBe(false);
  });
});

describe('close games and levels', () => {
  it('keeps teams within a level of each other', () => {
    const club = players(24, LEVELS);
    const result = makeDraw({ players: club, courts: courts(6) });
    const level = new Map(club.map((p) => [p.id, p.level]));
    for (const court of result.courts) {
      const [a, b] = court.teams.map((t) => t.reduce((sum, id) => sum + level.get(id)!, 0));
      expect(Math.abs(a! - b!)).toBeLessThanOrEqual(1);
    }
  });

  it("keeps players who don't want weaker players away from them", () => {
    const strong = ['a1', 'a2', 'a3', 'a4'].map((id) => player(id, 9, { playWithWeaker: false }));
    const weak = ['c1', 'c2', 'c3', 'c4'].map((id) => player(id, 2));
    const result = makeDraw({ players: [...strong, ...weak], courts: courts(2) });
    const courtsOf = result.courts.map((c) => c.teams.flat().sort());
    expect(courtsOf).toContainEqual(['a1', 'a2', 'a3', 'a4']);
    expect(result.courts.every((c) => c.status === 'green')).toBe(true);
  });

  it('groups competitive and social players', () => {
    const competitive = ['k1', 'k2', 'k3', 'k4'].map((id) => player(id, 5, { gameStyle: 'competitive' }));
    const social = ['s1', 's2', 's3', 's4'].map((id) => player(id, 5, { gameStyle: 'social' }));
    const result = makeDraw({ players: [...competitive, ...social], courts: courts(2) });
    expect(result.courts.map((c) => c.teams.flat().sort())).toContainEqual(['k1', 'k2', 'k3', 'k4']);
  });

  it('makes mixed courts for players who asked for mixed doubles', () => {
    const men = ['m1', 'm2', 'm3', 'm4'].map((id) => player(id, 5, { doublesFormat: 'mixed' }, { gender: 'male' }));
    const women = ['w1', 'w2', 'w3', 'w4'].map((id) =>
      player(id, 5, { doublesFormat: 'mixed' }, { gender: 'female' }),
    );
    const result = makeDraw({ players: [...men, ...women], courts: courts(2) });
    for (const court of result.courts) {
      for (const team of court.teams) {
        expect(team.filter((id) => id.startsWith('m'))).toHaveLength(1);
      }
    }
  });
});

describe('requests and locks', () => {
  it('keeps apart players who asked to be kept apart', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const result = makeDraw({
        players: players(8, [5]),
        courts: courts(2),
        requests: [{ players: ['p01', 'p02'], kind: 'apart' }],
        seed,
      });
      const court = result.courts.find((c) => c.teams.flat().includes('p01'))!;
      expect(court.teams.flat()).not.toContain('p02');
    }
  });

  it('partners players who asked to play together', () => {
    const result = makeDraw({
      players: players(8, LEVELS),
      courts: courts(2),
      requests: [{ players: ['p01', 'p08'], kind: 'partners' }],
    });
    expect(partnerships(result)).toContain('p01+p08');
    expect(result.warnings.filter((w) => w.code === 'partner-request')).toEqual([]);
  });

  it('keeps a locked court exactly as the organiser left it', () => {
    const club = players(12, LEVELS);
    const locked = { courtId: 'c2', teams: [['p01', 'p02'], ['p03', 'p04']] as [string[], string[]] };
    const result = makeDraw({ players: club, courts: courts(3), locks: { courts: [locked] } });
    const court = result.courts.find((c) => c.courtId === 'c2')!;
    expect(court.locked).toBe(true);
    expect(court.teams.map((t) => [...t].sort()).sort()).toEqual([
      ['p01', 'p02'],
      ['p03', 'p04'],
    ]);
    everyoneOnce(result, club);
  });

  it('keeps locked partners together and pinned players on their court', () => {
    const result = makeDraw({
      players: players(16, LEVELS),
      courts: courts(4),
      locks: { partners: [['p01', 'p12']], pins: [{ playerId: 'p05', courtId: 'c3' }] },
    });
    expect(partnerships(result)).toContain('p01+p12');
    expect(result.courts.find((c) => c.courtId === 'c3')!.teams.flat()).toContain('p05');
    expect(result.warnings.filter((w) => w.code === 'lock-ignored')).toEqual([]);
  });

  it("skips a pin to a court that isn't available, and says so", () => {
    const result = makeDraw({
      players: players(8, LEVELS),
      courts: courts(2),
      locks: { pins: [{ playerId: 'p01', courtId: 'c9' }] },
    });
    expect(result.warnings.map((w) => w.code)).toContain('lock-ignored');
    everyoneOnce(result, players(8, LEVELS));
  });
});

describe('speed', () => {
  it('draws 28 players on 6 courts in well under a second', () => {
    const result = makeDraw({ players: players(28, LEVELS, { singles: true }), courts: courts(6) });
    expect(result.stats.ms).toBeLessThan(1000);
  });
});
