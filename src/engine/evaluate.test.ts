import { describe, expect, it } from 'vitest';
import { toPastRound } from '../sim/history';
import { evaluateDraw, makeDraw, suggestFix, swapInLayout } from './draw';
import { courts, players } from './testing';

const LEVELS = [9, 8, 7, 6, 6, 5, 5, 4, 4, 3, 2, 1];

describe('evaluateDraw', () => {
  it("scores the engine's own draw the same way the engine did", () => {
    const input = { players: players(22, LEVELS), courts: courts(6) };
    const draw = makeDraw(input);
    const again = evaluateDraw(input, draw);
    expect(again.cost).toBeCloseTo(draw.cost);
    expect(again.courts.map((c) => c.status)).toEqual(draw.courts.map((c) => c.status));
  });

  it('flags a repeat partner the organiser creates by swapping', () => {
    const club = players(8, [5]);
    const round1 = makeDraw({ players: club, courts: courts(2) });
    const input = { players: club, courts: courts(2), history: [toPastRound(round1, 1)] };
    const round2 = makeDraw(input);
    // Put round 1's first pair back together by hand.
    const [a, b] = round1.courts[0]!.teams[0] as [string, string];
    const courtOfA = round2.courts.find((c) => c.teams.flat().includes(a))!;
    const partnerOfA = courtOfA.teams.find((t) => t.includes(a))!.find((id) => id !== a)!;
    const edited = evaluateDraw(input, swapInLayout(round2, partnerOfA, b));
    const court = edited.courts.find((c) => c.teams.flat().includes(a))!;
    expect(court.status).toBe('red');
    expect(court.warnings[0]!.message).toMatch(/already partnered in round 1/);
  });
});

describe('suggestFix', () => {
  it('finds the swap that repairs a lopsided court', () => {
    const input = { players: players(8, [9, 9, 1, 1, 5, 5, 5, 5]), courts: courts(2) };
    // p01 and p02 (both A1) against p03 and p04 (both C3): a hopeless court.
    const bad = evaluateDraw(input, {
      courts: [
        { courtId: 'c1', teams: [['p01', 'p02'], ['p03', 'p04']] },
        { courtId: 'c2', teams: [['p05', 'p06'], ['p07', 'p08']] },
      ],
      sittingOut: [],
    });
    expect(bad.courts[0]!.status).toBe('red');
    const fix = suggestFix(input, bad, 'c1');
    expect(fix).not.toBeNull();
    expect(fix!.improvement).toBeGreaterThan(0);
    expect(fix!.result.cost).toBeLessThan(bad.cost);
  });

  it('leaves players locked with their partner where they are', () => {
    const input = { players: players(8, [9, 9, 1, 1, 5, 5, 5, 5]), courts: courts(2) };
    const bad = evaluateDraw(input, {
      courts: [
        { courtId: 'c1', teams: [['p01', 'p02'], ['p03', 'p04']] },
        { courtId: 'c2', teams: [['p05', 'p06'], ['p07', 'p08']] },
      ],
      sittingOut: [],
    });
    const fix = suggestFix(input, bad, 'c1', ['p01', 'p02']);
    expect(fix).not.toBeNull();
    expect(fix!.swap).not.toContain('p01');
    expect(fix!.swap).not.toContain('p02');
    expect(suggestFix(input, bad, 'c1', ['p01', 'p02', 'p03', 'p04'])).toBeNull();
  });

  it('suggests nothing when the court is already as good as it gets', () => {
    const input = { players: players(8, [5]), courts: courts(2) };
    expect(suggestFix(input, makeDraw(input), 'c1')).toBeNull();
  });
});
