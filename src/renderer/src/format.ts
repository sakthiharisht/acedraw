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

/**
 * Names short enough to read from across the courts: first names, with the
 * surname's initial for anyone who shares a first name with someone else in
 * the list, and the full name if even that is shared.
 */
export function shortNames(ids: PlayerId[], players: Map<PlayerId, Pick<StoredPlayer, 'name'>>): Map<PlayerId, string> {
  const people = [...new Set(ids)].map((id) => ({ id, words: (players.get(id)?.name ?? 'Someone').trim().split(/\s+/) }));
  const first = (words: string[]) => words[0]!.toLowerCase();
  const initialled = (words: string[]) => (words.length > 1 ? `${words[0]} ${words[1]!.charAt(0).toUpperCase()}` : words[0]!);
  const out = new Map<PlayerId, string>();
  for (const p of people) {
    const namesakes = people.filter((q) => q.id !== p.id && first(q.words) === first(p.words));
    if (namesakes.length === 0) {
      out.set(p.id, p.words[0]!);
      continue;
    }
    const short = initialled(p.words);
    const stillShared = namesakes.some((q) => initialled(q.words).toLowerCase() === short.toLowerCase());
    out.set(p.id, stillShared ? p.words.join(' ') : short);
  }
  return out;
}

/** "3" from "Court 3"; a court without a number keeps its name. */
export function courtNumber(name: string): string {
  return name.match(/\d+/)?.[0] ?? name;
}
