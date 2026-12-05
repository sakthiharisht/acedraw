import { describe, expect, it } from 'vitest';
import { suggestRatings, type GameFeedback, type NightRecord, type RatedPlayer } from './ratings';
import type { Teams } from './types';

// Ann is B2 (5). Her usual court: Ann & Ben (B2) v Cat (B2) & Dan (B3).
const players: RatedPlayer[] = [
  { id: 'ann', level: 5, provisional: false },
  { id: 'ben', level: 5, provisional: false },
  { id: 'cat', level: 5, provisional: false },
  { id: 'dan', level: 4, provisional: false },
  { id: 'eve', level: 8, provisional: false },
  { id: 'fay', level: 8, provisional: false },
  { id: 'gus', level: 7, provisional: false },
  { id: 'new', level: 5, provisional: true },
];
const usual: Teams = [
  ['ann', 'ben'],
  ['cat', 'dan'],
];
const strong: Teams = [
  ['eve', 'fay'],
  ['gus', 'new'],
];

function night(day: number, feedback: Record<string, GameFeedback>, rounds?: NightRecord['rounds']): NightRecord {
  return {
    startedAt: `2026-11-${String(day).padStart(2, '0')}T05:00:00.000Z`,
    rounds: rounds ?? [{ published: [usual, strong], drafted: null }],
    feedback: new Map(Object.entries(feedback)),
  };
}

describe('rating suggestions', () => {
  it('suggests moving up a player who keeps finding level games too easy', () => {
    const nights = [
      night(3, { ann: 'too-easy' }),
      night(10, { ann: 'just-right' }),
      night(17, { ann: 'too-easy' }),
      night(24, { ann: 'too-easy' }),
    ];
    const [ann] = suggestRatings({ players, nights }).filter((s) => s.playerId === 'ann');
    expect(ann).toMatchObject({ kind: 'raise', from: 5, to: 6 });
    expect(ann!.reasons[0]).toBe('Said "too easy" after 3 of their last 4 sessions');
    expect(ann!.reasons[1]).toBe('Usually played with and against B2 players, their own grade');
  });

  it('needs more than one session to suggest anything', () => {
    expect(suggestRatings({ players, nights: [night(3, { ann: 'too-easy' })] })).toEqual([]);
  });

  it('does not move anyone when the feedback is mixed', () => {
    const nights = [
      night(3, { ann: 'too-easy' }),
      night(10, { ann: 'too-hard' }),
      night(17, { ann: 'too-easy' }),
      night(24, { ann: 'just-right' }),
    ];
    expect(suggestRatings({ players, nights }).filter((s) => s.playerId === 'ann')).toEqual([]);
  });

  it('discounts "too easy" from someone who was the strongest on court', () => {
    // Eve (A2) plays with B players every week: of course it's easy.
    const mismatch: Teams = [
      ['eve', 'ben'],
      ['cat', 'dan'],
    ];
    const nights = [3, 10].map((d) => night(d, { eve: 'too-easy' }, [{ published: [mismatch], drafted: null }]));
    expect(suggestRatings({ players, nights })).toEqual([]);
  });

  it('suggests moving down a player who finds level games too hard', () => {
    // Dan, the weakest on his court, saying the same would be discounted; Ben is level with his court.
    const nights = [night(3, { ben: 'too-hard' }), night(10, { ben: 'too-hard' }), night(17, { ben: 'too-hard' })];
    const [ben] = suggestRatings({ players, nights });
    expect(ben).toMatchObject({ playerId: 'ben', kind: 'lower', from: 5, to: 4 });
  });

  it('counts the organiser moving someone into stronger games', () => {
    // The engine put Ann on her usual court; the organiser swapped her with New on the strong court.
    const moved: Teams[] = [
      [
        ['new', 'ben'],
        ['cat', 'dan'],
      ],
      [
        ['eve', 'fay'],
        ['gus', 'ann'],
      ],
    ];
    const rounds = [
      { published: moved, drafted: [usual, strong] },
      { published: moved, drafted: [usual, strong] },
    ];
    const nights = [night(3, {}, rounds), night(10, {}, rounds)];
    const [ann] = suggestRatings({ players, nights }).filter((s) => s.playerId === 'ann');
    expect(ann).toMatchObject({ kind: 'raise', to: 6 });
    expect(ann!.reasons).toContain('The organiser moved them into stronger games 4 times');
  });

  it('only counts sessions since the last grade change', () => {
    const nights = [night(3, { ann: 'too-easy' }), night(10, { ann: 'too-easy' }), night(17, { ann: 'too-easy' })];
    const lastChange = new Map([['ann', '2026-11-12T00:00:00.000Z']]);
    expect(suggestRatings({ players, nights, lastChange })).toEqual([]);
  });

  it('suggests confirming a new player whose games against their own grade are just right', () => {
    const level: Teams = [
      ['new', 'ben'],
      ['cat', 'ann'],
    ];
    const rounds = [{ published: [level], drafted: null }];
    const nights = [3, 10, 17].map((d) => night(d, { new: 'just-right' }, rounds));
    const [confirm] = suggestRatings({ players, nights });
    expect(confirm).toMatchObject({ playerId: 'new', kind: 'confirm', from: 5, to: 5 });
  });

  it('reads "just right" against stronger players as a sign of a better player', () => {
    // New (B2, self-rated) keeps finding A-grade games just right.
    const nights = [3, 10, 17].map((d) => night(d, { new: 'just-right' }));
    expect(suggestRatings({ players, nights })).toEqual([]);
  });

  it('never suggests above A1 or below C3', () => {
    const top = [{ id: 'ace', level: 9, provisional: false }, ...players];
    const court: Teams = [
      ['ace', 'eve'],
      ['fay', 'gus'],
    ];
    const nights = [3, 10, 17].map((d) => night(d, { ace: 'too-easy' }, [{ published: [court], drafted: null }]));
    expect(suggestRatings({ players: top, nights })).toEqual([]);
  });
});
