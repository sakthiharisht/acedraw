import type { CostModel, HardRules } from './cost';
import { teamOf, type Layout } from './plan';
import { randomInt, shuffle } from './random';
import type { CourtId } from './types';

export interface SearchContext {
  model: CostModel;
  layout: Layout;
  courtIds: CourtId[];
  rules: HardRules;
  /** Player indices the search may place (locked courts excluded). */
  free: number[];
  random: () => number;
}

export interface SearchResult {
  slots: Int32Array;
  cost: number;
  moves: number;
}

/**
 * Builds a starting draw that keeps every hard rule: pinned players on their
 * court, locked pairs together, singles only for players who opted in, and
 * the fairest players sitting out. Returns null if the rules can't all be met.
 */
export function construct(ctx: SearchContext, sortByLevel = false): Int32Array | null {
  const { model, layout, rules, random } = ctx;
  const slots = new Int32Array(layout.total).fill(-1);
  const mustPlay = (p: number) => rules.pinnedCourt[p] !== -1 || rules.lockedPartner[p] !== -1;

  const singlesCourts = layout.kinds.flatMap((kind, court) => (kind === 'singles' ? [court] : []));
  const singlesNeeded = singlesCourts.length * 2;
  let willingLeft = ctx.free.filter((p) => model.singlesWilling[p] && rules.lockedPartner[p] === -1).length;

  // Sit out the players for whom it is fairest, keeping enough singles players.
  const tieBreak = new Map(ctx.free.map((p) => [p, random()]));
  const candidates = ctx.free
    .filter((p) => !mustPlay(p))
    .sort((a, b) => model.benchCost(a) - model.benchCost(b) || tieBreak.get(a)! - tieBreak.get(b)!);
  const benchSize = layout.total - layout.benchStart;
  const bench = new Set<number>();
  for (const p of candidates) {
    if (bench.size === benchSize) break;
    if (model.singlesWilling[p]) {
      if (willingLeft - 1 < singlesNeeded) continue;
      willingLeft--;
    }
    bench.add(p);
  }
  if (bench.size < benchSize) return null;
  [...bench].forEach((p, i) => (slots[layout.benchStart + i] = p));

  let playing = shuffle(
    ctx.free.filter((p) => !bench.has(p)),
    random,
  );
  const take = (p: number) => {
    playing = playing.filter((q) => q !== p);
  };
  const freeSlots = (court: number) => {
    const result: number[] = [];
    for (let s = 0; s < layout.sizes[court]!; s++) {
      const slot = layout.starts[court]! + s;
      if (slots[slot] === -1) result.push(slot);
    }
    return result;
  };

  // Singles courts: players pinned there first, then other willing players.
  for (const court of singlesCourts) {
    for (const p of playing.filter((q) => rules.pinnedCourt[q] === court)) {
      const slot = freeSlots(court)[0];
      if (slot === undefined) return null;
      slots[slot] = p;
      take(p);
    }
    for (const slot of freeSlots(court)) {
      const p = playing.find((q) => model.singlesWilling[q] && !mustPlay(q));
      if (p === undefined) return null;
      slots[slot] = p;
      take(p);
    }
  }

  // Locked pairs go onto a free team, on their pinned court if either is pinned.
  const doublesCourts = layout.kinds.flatMap((kind, court) => (kind === 'doubles' ? [court] : []));
  for (const p of [...playing]) {
    const partner = rules.lockedPartner[p]!;
    if (partner === -1 || partner < p || !playing.includes(p)) continue;
    const pin = rules.pinnedCourt[p] !== -1 ? rules.pinnedCourt[p]! : rules.pinnedCourt[partner]!;
    const courts = pin !== -1 ? [pin] : shuffle(doublesCourts, random);
    let placed = false;
    for (const court of courts) {
      const start = layout.starts[court]!;
      for (const teamStart of [start, start + 2]) {
        if (slots[teamStart] === -1 && slots[teamStart + 1] === -1) {
          slots[teamStart] = p;
          slots[teamStart + 1] = partner;
          placed = true;
          break;
        }
      }
      if (placed) break;
    }
    if (!placed) return null;
    take(p);
    take(partner);
  }

  // Pinned players, then everyone else.
  for (const p of playing.filter((q) => rules.pinnedCourt[q] !== -1)) {
    const slot = freeSlots(rules.pinnedCourt[p]!)[0];
    if (slot === undefined) return null;
    slots[slot] = p;
    take(p);
  }
  if (sortByLevel) {
    // Strongest first, with a little noise so restarts differ. Filling slots
    // 0, 2, 3, 1 pairs the 1st with the 4th against the 2nd and 3rd.
    const noisy = new Map(playing.map((p) => [p, model.levelOf(p) + (random() - 0.5)]));
    playing.sort((a, b) => noisy.get(b)! - noisy.get(a)!);
  }
  const fillOrder = sortByLevel ? [0, 2, 3, 1] : [0, 1, 2, 3];
  for (const court of doublesCourts) {
    const open = new Set(freeSlots(court));
    for (const slot of fillOrder.map((o) => layout.starts[court]! + o).filter((s) => open.has(s))) {
      const p = playing[0];
      if (p === undefined) return null;
      slots[slot] = p;
      take(p);
    }
  }
  return playing.length === 0 ? slots : null;
}

/** Simulated annealing from a starting draw, then a greedy clean-up. */
export function improve(ctx: SearchContext, start: Int32Array, iterations: number): SearchResult {
  const { layout, random } = ctx;
  const slots = Int32Array.from(start);
  const courtCosts = layout.kinds.map((_, court) => courtCostAt(ctx, slots, court));
  const benchCost = (slot: number) => ctx.model.benchCost(slots[slot]!);
  let cost = courtCosts.reduce((sum, c) => sum + c, 0);
  for (let s = layout.benchStart; s < layout.total; s++) cost += benchCost(s);

  let best = Int32Array.from(slots);
  let bestCost = cost;
  const doublesCourts = layout.kinds.flatMap((kind, court) => (kind === 'doubles' ? [court] : []));

  // Tries swapping each pair of slots; keeps the change if accept() agrees.
  const trySwaps = (pairs: [number, number][], accept: (delta: number) => boolean): boolean => {
    const touched = new Set<number>();
    let delta = 0;
    for (const [i, j] of pairs) {
      for (const slot of [i, j]) {
        const court = layout.slotCourt[slot]!;
        if (court === -1) delta -= benchCost(slot);
        else touched.add(court);
      }
    }
    for (const [i, j] of pairs) swap(slots, i, j);
    for (const [i, j] of pairs) {
      for (const slot of [i, j]) if (layout.slotCourt[slot] === -1) delta += benchCost(slot);
    }
    const newCosts = new Map<number, number>();
    for (const court of touched) {
      const c = courtCostAt(ctx, slots, court);
      newCosts.set(court, c);
      delta += c - courtCosts[court]!;
    }
    if (Number.isFinite(delta) && accept(delta)) {
      for (const [court, c] of newCosts) courtCosts[court] = c;
      cost += delta;
      return true;
    }
    for (const [i, j] of [...pairs].reverse()) swap(slots, i, j);
    return false;
  };

  // Start hot enough to climb out of the typical uphill move on this draw.
  const uphill: number[] = [];
  for (let sample = 0; sample < 200; sample++) {
    const i = randomInt(random, layout.total);
    const j = randomInt(random, layout.total);
    if (!isUsefulSwap(layout, i, j)) continue;
    trySwaps([[i, j]], (delta) => {
      if (delta > 0) uphill.push(delta);
      return false;
    });
  }
  uphill.sort((a, b) => a - b);
  const startTemp = Math.min(500, Math.max(20, uphill[Math.floor(uphill.length / 2)] ?? 40));
  const endTemp = 0.2;
  const cooling = (endTemp / startTemp) ** (1 / Math.max(1, iterations));
  let temperature = startTemp;
  let moves = 0;

  for (let it = 0; it < iterations; it++, temperature *= cooling) {
    let pairs: [number, number][];
    if (doublesCourts.length >= 2 && random() < 0.15) {
      // Move a whole team, which lets locked pairs travel together.
      const k1 = doublesCourts[randomInt(random, doublesCourts.length)]!;
      const k2 = doublesCourts[randomInt(random, doublesCourts.length)]!;
      if (k1 === k2) continue;
      const t1 = layout.starts[k1]! + 2 * randomInt(random, 2);
      const t2 = layout.starts[k2]! + 2 * randomInt(random, 2);
      pairs = [
        [t1, t2],
        [t1 + 1, t2 + 1],
      ];
    } else {
      const i = randomInt(random, layout.total);
      const j = randomInt(random, layout.total);
      if (!isUsefulSwap(layout, i, j)) continue;
      pairs = [[i, j]];
    }
    moves++;
    const t = temperature;
    const accepted = trySwaps(pairs, (delta) => delta <= 0 || random() < Math.exp(-delta / t));
    if (accepted && cost < bestCost - 1e-9) {
      bestCost = cost;
      best = Int32Array.from(slots);
    }
  }

  // Greedy clean-up from the best draw found.
  slots.set(best);
  layout.kinds.forEach((_, court) => (courtCosts[court] = courtCostAt(ctx, slots, court)));
  cost = bestCost;
  for (let pass = 0; pass < 10; pass++) {
    let improved = false;
    for (let i = 0; i < layout.total; i++) {
      for (let j = i + 1; j < layout.total; j++) {
        if (!isUsefulSwap(layout, i, j)) continue;
        moves++;
        if (trySwaps([[i, j]], (delta) => delta < -1e-9)) improved = true;
      }
    }
    if (!improved) break;
  }
  return { slots: Int32Array.from(slots), cost, moves };
}

function courtCostAt(ctx: SearchContext, slots: Int32Array, court: number): number {
  const start = ctx.layout.starts[court]!;
  const players = slots.subarray(start, start + ctx.layout.sizes[court]!);
  return ctx.model.courtCost(players, ctx.layout.kinds[court]!, court, ctx.courtIds[court]!);
}

function isUsefulSwap(layout: Layout, i: number, j: number): boolean {
  if (i === j) return false;
  const ci = layout.slotCourt[i]!;
  const cj = layout.slotCourt[j]!;
  if (ci === -1 && cj === -1) return false;
  if (ci === cj && teamOf(layout, i) === teamOf(layout, j)) return false;
  return true;
}

function swap(slots: Int32Array, i: number, j: number): void {
  const a = slots[i]!;
  slots[i] = slots[j]!;
  slots[j] = a;
}
