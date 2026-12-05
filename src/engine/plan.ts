import type { CourtKind } from './types';

export interface CourtPlan {
  doubles: number;
  singles: number;
  sittingOut: number;
}

/**
 * How many doubles and singles courts to run. Doubles always come first;
 * singles only fill spare courts with leftover players who opted in, so they
 * never cause anyone to sit out.
 */
export function planCourts(
  players: number,
  courts: number,
  singlesWilling: number,
  allowSingles: boolean,
): CourtPlan {
  const doubles = Math.min(courts, Math.floor(players / 4));
  const leftover = players - doubles * 4;
  const spareCourts = courts - doubles;
  const singles = allowSingles
    ? Math.max(0, Math.min(spareCourts, Math.floor(leftover / 2), Math.floor(singlesWilling / 2)))
    : 0;
  return { doubles, singles, sittingOut: leftover - singles * 2 };
}

/** Where each court's players sit in the flat slot array the search works on. */
export interface Layout {
  kinds: CourtKind[];
  starts: number[];
  sizes: number[];
  benchStart: number;
  total: number;
  /** Court index for each slot, or -1 for the bench. */
  slotCourt: Int32Array;
}

export function buildLayout(kinds: CourtKind[], sittingOut: number): Layout {
  const starts: number[] = [];
  const sizes: number[] = [];
  let next = 0;
  for (const kind of kinds) {
    starts.push(next);
    const size = kind === 'doubles' ? 4 : 2;
    sizes.push(size);
    next += size;
  }
  const benchStart = next;
  const total = next + sittingOut;
  const slotCourt = new Int32Array(total).fill(-1);
  kinds.forEach((_, court) => {
    for (let s = 0; s < sizes[court]!; s++) slotCourt[starts[court]! + s] = court;
  });
  return { kinds, starts, sizes, benchStart, total, slotCourt };
}

/** Doubles slots 0-1 are one team and 2-3 the other; singles slots are one each. */
export function teamOf(layout: Layout, slot: number): number {
  const court = layout.slotCourt[slot]!;
  if (court === -1) return -1;
  const offset = slot - layout.starts[court]!;
  return layout.kinds[court] === 'doubles' ? (offset < 2 ? 0 : 1) : offset;
}
