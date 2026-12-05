import type { Court, Player, PlayerPreferences } from './types';

/** Test helpers: build players and courts with sensible defaults. */

export const OPEN: PlayerPreferences = {
  playWithStronger: true,
  playWithWeaker: true,
  gameStyle: 'either',
  singles: false,
  doublesFormat: 'any',
};

export function player(
  id: string,
  level = 5,
  preferences: Partial<PlayerPreferences> = {},
  extra: Partial<Player> = {},
): Player {
  return { id, name: id, level, preferences: { ...OPEN, ...preferences }, ...extra };
}

/** Players p01, p02, … with levels cycling through the given list. */
export function players(count: number, levels: number[] = [5], preferences: Partial<PlayerPreferences> = {}): Player[] {
  return Array.from({ length: count }, (_, i) =>
    player(`p${String(i + 1).padStart(2, '0')}`, levels[i % levels.length], preferences),
  );
}

export function courts(count: number): Court[] {
  return Array.from({ length: count }, (_, i) => ({ id: `c${i + 1}`, name: `Court ${i + 1}` }));
}
