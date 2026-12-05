import { gradeOf } from '../../engine/explain';
import type { PlayerId } from '../../engine/types';
import type { ClubState, StoredPlayer } from '../../shared/types';

export const grade = gradeOf;

/** Grades from strongest to weakest, with their levels. */
export const GRADES = ['A1', 'A2', 'A3', 'B1', 'B2', 'B3', 'C1', 'C2', 'C3'].map((label, i) => ({
  label,
  level: 9 - i,
}));

export function playersById(state: ClubState): Map<PlayerId, StoredPlayer> {
  return new Map(state.players.map((p) => [p.id, p]));
}

/** "12:05" from milliseconds; never negative. */
export function clock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** "Tue 8 Dec" from YYYY-MM-DD. */
export function shortDate(date: string): string {
  return new Date(`${date}T12:00:00`).toLocaleDateString('en-NZ', { weekday: 'short', day: 'numeric', month: 'short' });
}

/** Does a name match what someone has typed? Matches the start of any word. */
export function nameMatches(name: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return false;
  return name
    .toLowerCase()
    .split(/\s+/)
    .some((word, i, words) => word.startsWith(q) || words.slice(i).join(' ').startsWith(q));
}

export function teamNames(team: PlayerId[], players: Map<PlayerId, StoredPlayer>): string {
  return team.map((id) => players.get(id)?.name ?? 'Unknown').join(' & ');
}
