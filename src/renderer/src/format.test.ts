import { describe, expect, it } from 'vitest';
import { courtNumber, shortNames } from './format';

const players = new Map(
  [
    ['ann', 'Ann Taylor'],
    ['tomj', 'Tom Jones'],
    ['tomw', 'Tom Wilson'],
    ['sue', 'Sue Te Rangi'],
    ['sam1', 'Sam Lee'],
    ['sam2', 'Sam Li'],
    ['kiri', 'Kiri'],
  ].map(([id, name]) => [id!, { name: name! }]),
);

describe('names on the outdoor board', () => {
  it('uses first names, and an initial or the full name only when needed', () => {
    const names = shortNames(['ann', 'tomj', 'tomw', 'sue', 'sam1', 'sam2', 'kiri'], players);
    expect(Object.fromEntries(names)).toEqual({
      ann: 'Ann',
      tomj: 'Tom J',
      tomw: 'Tom W',
      sue: 'Sue',
      sam1: 'Sam Lee',
      sam2: 'Sam Li',
      kiri: 'Kiri',
    });
  });

  it('only tells apart people who are on the board together', () => {
    expect(shortNames(['tomj', 'ann'], players).get('tomj')).toBe('Tom');
  });

  it('shows a court by its number', () => {
    expect(courtNumber('Court 3')).toBe('3');
    expect(courtNumber('Centre')).toBe('Centre');
  });
});
