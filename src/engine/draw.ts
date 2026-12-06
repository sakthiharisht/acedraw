import { resolveConfig } from './config';
import { CostModel, type HardRules } from './cost';
import { explainCourt, pairKey, statusOf, type ExplainContext } from './explain';
import { HistoryIndex } from './history';
import { buildLayout, planCourts } from './plan';
import { createRandom } from './random';
import { construct, improve, type SearchContext } from './search';
import type {
  Court,
  CourtAssignment,
  CourtId,
  CourtKind,
  DrawConfig,
  DrawInput,
  DrawResult,
  DrawWarning,
  Player,
  PlayerId,
  Teams,
} from './types';

export class DrawInputError extends Error {
  override name = 'DrawInputError';
}

/** A draw as the organiser sees it: who is on which court, and who sits out. */
export interface DrawLayout {
  courts: { courtId: CourtId; teams: Teams; locked?: boolean }[];
  sittingOut: PlayerId[];
}

/** What every draw needs, built once from the input. */
interface Setup {
  config: DrawConfig;
  players: readonly Player[];
  indexOf: Map<PlayerId, number>;
  courtById: Map<CourtId, Court>;
  requestedPartner: Int32Array;
  apartPairs: [number, number][];
  apart: Set<string>;
  history: HistoryIndex;
}

/** One court of a finished draw, by player index. */
interface Placement {
  court: Court;
  /** Index among the courts the search used, for pins; -1 when not searched. */
  searchIndex: number;
  kind: CourtKind;
  teams: [number[], number[]];
  locked: boolean;
}

function setup(input: DrawInput): Setup {
  const config = resolveConfig(input.config);
  const players = input.players;
  const indexOf = new Map<PlayerId, number>();
  players.forEach((p, i) => {
    if (indexOf.has(p.id)) throw new DrawInputError(`Player ${p.id} is listed twice`);
    indexOf.set(p.id, i);
  });
  const courtById = new Map<CourtId, Court>();
  for (const court of input.courts) {
    if (courtById.has(court.id)) throw new DrawInputError(`Court ${court.id} is listed twice`);
    courtById.set(court.id, court);
  }

  const n = players.length;
  const requestedPartner = new Int32Array(n).fill(-1);
  const apartPairs: [number, number][] = [];
  const apart = new Set<string>();
  for (const request of input.requests ?? []) {
    const a = indexOf.get(request.players[0]);
    const b = indexOf.get(request.players[1]);
    if (a === undefined || b === undefined || a === b) continue;
    if (request.kind === 'apart') {
      apartPairs.push([a, b]);
      apart.add(pairKey(a, b));
    } else if (requestedPartner[a] === -1 && requestedPartner[b] === -1) {
      requestedPartner[a] = b;
      requestedPartner[b] = a;
    }
  }

  const history = new HistoryIndex(n, indexOf, input.history ?? [], config);
  return { config, players, indexOf, courtById, requestedPartner, apartPairs, apart, history };
}

const noRules = (n: number): HardRules => ({
  pinnedCourt: new Int32Array(n).fill(-1),
  lockedPartner: new Int32Array(n).fill(-1),
});

/** Makes the best draw it can for one round. Same input and seed, same draw. */
export function makeDraw(input: DrawInput): DrawResult {
  const started = performance.now();
  const s = setup(input);
  const { config, players, indexOf, courtById } = s;
  const n = players.length;
  const warnings: DrawWarning[] = [];
  const name = (p: number) => players[p]!.name;
  const ignore = (message: string, ids: PlayerId[]) =>
    warnings.push({ code: 'lock-ignored', severity: 'amber', message, players: ids });

  // Courts the organiser locked are kept exactly as they are.
  const lockedPlayers = new Set<number>();
  const lockedCourts = new Map<CourtId, [number[], number[]]>();
  for (const lock of input.locks?.courts ?? []) {
    const court = courtById.get(lock.courtId);
    const teams = lock.teams.map((team) => team.map((id) => indexOf.get(id))) as [
      (number | undefined)[],
      (number | undefined)[],
    ];
    const all = [...teams[0], ...teams[1]];
    const sizesOk =
      (teams[0].length === 2 && teams[1].length === 2) || (teams[0].length === 1 && teams[1].length === 1);
    if (!court || lockedCourts.has(lock.courtId) || !sizesOk || all.some((p) => p === undefined || lockedPlayers.has(p))) {
      ignore(`The lock on ${court?.name ?? 'a court that is not available'} was skipped`, lock.teams.flat());
      continue;
    }
    for (const p of all) lockedPlayers.add(p!);
    lockedCourts.set(lock.courtId, teams as [number[], number[]]);
  }

  const free = players.map((_, i) => i).filter((p) => !lockedPlayers.has(p));
  const freeCourts = input.courts.filter((c) => !lockedCourts.has(c.id));
  const isFree = (p: number | undefined): p is number => p !== undefined && !lockedPlayers.has(p);

  // Locked partners.
  const rules = noRules(n);
  const { lockedPartner, pinnedCourt } = rules;
  for (const [idA, idB] of input.locks?.partners ?? []) {
    const a = indexOf.get(idA);
    const b = indexOf.get(idB);
    if (!isFree(a) || !isFree(b) || a === b || lockedPartner[a] !== -1 || lockedPartner[b] !== -1) {
      const label = (p: number | undefined, id: PlayerId) => (p !== undefined ? name(p) : id);
      ignore(`The lock keeping ${label(a, idA)} & ${label(b, idB)} together was skipped`, [idA, idB]);
      continue;
    }
    lockedPartner[a] = b;
    lockedPartner[b] = a;
  }

  // Decide doubles and singles courts, and which physical courts to use.
  const pinRequests = (input.locks?.pins ?? []).flatMap((pin) => {
    const p = indexOf.get(pin.playerId);
    if (!isFree(p) || !freeCourts.some((c) => c.id === pin.courtId)) {
      ignore(`${p !== undefined ? name(p) : pin.playerId}'s court request was skipped`, [pin.playerId]);
      return [];
    }
    return [{ p, courtId: pin.courtId }];
  });
  const pinnedCourtIds = new Set(pinRequests.map((r) => r.courtId));
  const willing = free.filter((p) => players[p]!.preferences.singles && lockedPartner[p] === -1).length;
  const plan = planCourts(free.length, freeCourts.length, willing, config.allowSingles);
  const usedCourts = chooseCourts(freeCourts, plan.doubles + plan.singles, pinnedCourtIds);
  const kinds = assignKinds(usedCourts, plan.doubles, pinnedCourtIds);

  // Pins that fit: the court is in use, has room, and singles pins are for willing players.
  const pinCount = new Map<number, number>();
  for (const { p, courtId } of pinRequests) {
    const court = usedCourts.findIndex((c) => c.id === courtId);
    const capacity = court === -1 ? 0 : kinds[court] === 'doubles' ? 4 : 2;
    const fits =
      court !== -1 &&
      pinnedCourt[p] === -1 &&
      (pinCount.get(court) ?? 0) < capacity &&
      (kinds[court] === 'doubles' || (players[p]!.preferences.singles && lockedPartner[p] === -1));
    if (!fits) {
      ignore(`${name(p)}'s request for ${courtById.get(courtId)!.name} was skipped`, [players[p]!.id]);
      continue;
    }
    pinnedCourt[p] = court;
    pinCount.set(court, (pinCount.get(court) ?? 0) + 1);
  }

  const model = new CostModel(players, s.history, config, s.requestedPartner, s.apartPairs, rules);
  const layout = buildLayout(kinds, plan.sittingOut);
  const random = createRandom(input.seed ?? 1);
  const ctx: SearchContext = { model, layout, courtIds: usedCourts.map((c) => c.id), rules, free, random };

  let best: { slots: Int32Array; cost: number } | undefined;
  let moves = 0;
  for (let restart = 0; restart < Math.max(1, config.restarts); restart++) {
    // Alternate between a level-sorted start and a random one.
    const sortByLevel = restart % 2 === 0;
    let start = construct(ctx, sortByLevel);
    if (!start) {
      // The organiser's locks and pins can't all be kept: drop them rather than fail.
      if (pinnedCourt.some((c) => c !== -1) || lockedPartner.some((c) => c !== -1)) {
        ignore('Some locks and court requests could not all be kept, so they were skipped', []);
      }
      pinnedCourt.fill(-1);
      lockedPartner.fill(-1);
      start = construct(ctx, sortByLevel);
      if (!start) throw new DrawInputError('Could not build a draw from these players and courts');
    }
    const result = improve(ctx, start, config.iterations);
    moves += result.moves;
    if (!best || result.cost < best.cost) best = result;
  }

  const placements: Placement[] = [];
  for (const court of input.courts) {
    const locked = lockedCourts.get(court.id);
    const used = usedCourts.findIndex((c) => c.id === court.id);
    if (locked) {
      placements.push({ court, searchIndex: -1, kind: locked[0].length === 2 ? 'doubles' : 'singles', teams: locked, locked: true });
    } else if (used !== -1) {
      const start = layout.starts[used]!;
      const flat = Array.from(best!.slots.subarray(start, start + layout.sizes[used]!));
      const kind = kinds[used]!;
      const teams: [number[], number[]] =
        kind === 'doubles' ? [flat.slice(0, 2), flat.slice(2, 4)] : [flat.slice(0, 1), flat.slice(1, 2)];
      placements.push({ court, searchIndex: used, kind, teams, locked: false });
    }
  }
  const bench = Array.from(best!.slots.subarray(layout.benchStart));
  const unused = input.courts.filter((c) => !placements.some((p) => p.court.id === c.id)).map((c) => c.id);
  return describe(s, model, placements, bench, warnings, unused, { moves, ms: Math.round(performance.now() - started) });
}

/**
 * Scores and explains a draw the organiser has changed by hand, without
 * searching. Courts and players must be in the input.
 */
export function evaluateDraw(input: DrawInput, draw: DrawLayout): DrawResult {
  const started = performance.now();
  const s = setup(input);
  const model = new CostModel(s.players, s.history, s.config, s.requestedPartner, s.apartPairs, noRules(s.players.length));
  const { placements, bench } = toPlacements(s, draw);
  const unused = input.courts.filter((c) => !placements.some((p) => p.court.id === c.id)).map((c) => c.id);
  return describe(s, model, placements, bench, [], unused, { moves: 0, ms: Math.round(performance.now() - started) });
}

export interface FixSuggestion {
  /** Swap these two players: one on the court being fixed, one elsewhere. */
  swap: [PlayerId, PlayerId];
  /** How much better the whole draw scores after the swap. */
  improvement: number;
  result: DrawResult;
}

/**
 * "Fix this court": the single swap involving a player on this court that
 * most improves the whole draw, or null if no swap helps. Players in `stay`
 * are never moved (the organiser locked them with their partner).
 */
export function suggestFix(input: DrawInput, draw: DrawLayout, courtId: CourtId, stay: PlayerId[] = []): FixSuggestion | null {
  const s = setup(input);
  const model = new CostModel(s.players, s.history, s.config, s.requestedPartner, s.apartPairs, noRules(s.players.length));
  const { placements, bench } = toPlacements(s, draw);
  const target = placements.find((p) => p.court.id === courtId);
  if (!target || target.locked) return null;

  const total = () =>
    placements.reduce((sum, p) => sum + courtCost(model, p), 0) + bench.reduce((sum, p) => sum + model.benchCost(p), 0);

  // Every position a player can be moved from: a team slot on an unlocked court, or the bench.
  type Spot = { list: number[]; index: number };
  const staying = new Set(stay.map((id) => s.indexOf.get(id)));
  const spots: Spot[] = [];
  const addSpots = (list: number[]) => list.forEach((p, index) => !staying.has(p) && spots.push({ list, index }));
  for (const p of placements) {
    if (!p.locked) p.teams.forEach(addSpots);
  }
  addSpots(bench);
  const onTarget = spots.filter((spot) => target.teams.includes(spot.list));

  const before = total();
  let best: { a: Spot; b: Spot; cost: number } | undefined;
  for (const a of onTarget) {
    for (const b of spots) {
      if (a.list === b.list) continue;
      swapSpots(a, b);
      const cost = total();
      swapSpots(a, b);
      if (Number.isFinite(cost) && cost < before - 1e-9 && (!best || cost < best.cost)) best = { a, b, cost };
    }
  }
  if (!best) return null;

  const ids: [PlayerId, PlayerId] = [s.players[best.a.list[best.a.index]!]!.id, s.players[best.b.list[best.b.index]!]!.id];
  return { swap: ids, improvement: before - best.cost, result: evaluateDraw(input, swapInLayout(draw, ids[0], ids[1])) };
}

/** Swaps two players anywhere in a draw: courts or sitting out. */
export function swapInLayout(draw: DrawLayout, a: PlayerId, b: PlayerId): DrawLayout {
  const swapId = (id: PlayerId) => (id === a ? b : id === b ? a : id);
  return {
    courts: draw.courts.map((c) => ({ ...c, teams: [c.teams[0].map(swapId), c.teams[1].map(swapId)] as Teams })),
    sittingOut: draw.sittingOut.map(swapId),
  };
}

function swapSpots(a: { list: number[]; index: number }, b: { list: number[]; index: number }): void {
  const x = a.list[a.index]!;
  a.list[a.index] = b.list[b.index]!;
  b.list[b.index] = x;
}

function toPlacements(s: Setup, draw: DrawLayout): { placements: Placement[]; bench: number[] } {
  const seen = new Set<number>();
  const index = (id: PlayerId) => {
    const p = s.indexOf.get(id);
    if (p === undefined) throw new DrawInputError(`Player ${id} is not in this draw's players`);
    if (seen.has(p)) throw new DrawInputError(`Player ${id} is in the draw twice`);
    seen.add(p);
    return p;
  };
  const placements = draw.courts.map((c): Placement => {
    const teams = [c.teams[0].map(index), c.teams[1].map(index)] as [number[], number[]];
    const doubles = teams[0].length === 2 && teams[1].length === 2;
    if (!doubles && !(teams[0].length === 1 && teams[1].length === 1)) {
      throw new DrawInputError(`Court ${c.courtId} needs 2 or 4 players`);
    }
    const court = s.courtById.get(c.courtId) ?? { id: c.courtId, name: c.courtId };
    return { court, searchIndex: -1, kind: doubles ? 'doubles' : 'singles', teams, locked: c.locked ?? false };
  });
  return { placements, bench: draw.sittingOut.map(index) };
}

/** A court's cost; a rule broken by hand (such as unwilling singles) counts as zero, and is warned about instead. */
function courtCost(model: CostModel, p: Placement): number {
  const cost = model.courtCost([...p.teams[0], ...p.teams[1]], p.kind, p.searchIndex, p.court.id);
  return Number.isFinite(cost) ? cost : 0;
}

/** Turns placements into the result: courts in display order, with warnings and costs. */
function describe(
  s: Setup,
  model: CostModel,
  placements: Placement[],
  bench: number[],
  warnings: DrawWarning[],
  unusedCourts: CourtId[],
  stats: DrawResult['stats'],
): DrawResult {
  const { players, history } = s;
  const name = (p: number) => players[p]!.name;
  const ids = (team: number[]) => team.map((p) => players[p]!.id);
  const explainCtx: ExplainContext = { players, model, history, config: s.config, apart: s.apart };

  let totalCost = 0;
  const courts: CourtAssignment[] = placements.map((placement) => {
    const cost = courtCost(model, placement);
    totalCost += cost;
    const teams = orderTeams(placement.teams, (p) => players[p]!.level);
    const courtWarnings = explainCourt(explainCtx, placement.kind, teams);
    return {
      courtId: placement.court.id,
      courtName: placement.court.name,
      kind: placement.kind,
      teams: [ids(teams[0]), ids(teams[1])] as Teams,
      locked: placement.locked,
      status: statusOf(courtWarnings),
      warnings: courtWarnings,
      cost,
    };
  });

  const sittingOut = [...bench].sort((a, b) => name(a).localeCompare(name(b)));
  for (const p of sittingOut) totalCost += model.benchCost(p);

  // Draw-wide warnings: unfair sit-outs and unmet partner requests.
  const playing = placements.flatMap((p) => (p.locked ? [] : [...p.teams[0], ...p.teams[1]]));
  const fewestSitOuts = Math.min(...playing.map((p) => history.sitOuts[p]!));
  for (const p of sittingOut) {
    if (history.sitOuts[p]! > fewestSitOuts) {
      warnings.push({
        code: 'sit-out-again',
        severity: 'red',
        message: `${name(p)} is sitting out again before everyone else has had a turn`,
        players: [players[p]!.id],
      });
    }
  }
  const partnerOf = new Map<number, number>();
  for (const p of placements) {
    if (p.kind !== 'doubles') continue;
    for (const team of p.teams) {
      const [x, y] = team as [number, number];
      partnerOf.set(x, y);
      partnerOf.set(y, x);
    }
  }
  s.requestedPartner.forEach((wanted, p) => {
    if (wanted > p && partnerOf.get(p) !== wanted) {
      warnings.push({
        code: 'partner-request',
        severity: 'amber',
        message: `${name(p)} & ${name(wanted)} asked to partner but aren't together`,
        players: [players[p]!.id, players[wanted]!.id],
      });
    }
  });

  return {
    courts,
    sittingOut: sittingOut.map((p) => players[p]!.id),
    unusedCourts,
    warnings,
    cost: totalCost,
    stats,
  };
}

/** Uses courts in display order, swapping in any court a player is pinned to. */
function chooseCourts(courts: Court[], count: number, pinned: ReadonlySet<string>): Court[] {
  const used = courts.slice(0, count);
  for (const court of courts.slice(count)) {
    if (!pinned.has(court.id)) continue;
    const replace = used.findLastIndex((c) => !pinned.has(c.id));
    if (replace === -1) break;
    used[replace] = court;
  }
  return courts.filter((c) => used.includes(c));
}

/** Singles go on the last courts in use, avoiding courts with pinned players where possible. */
function assignKinds(used: Court[], doubles: number, pinned: ReadonlySet<string>): CourtKind[] {
  const kinds: CourtKind[] = used.map(() => 'doubles');
  let singles = used.length - doubles;
  for (let i = used.length - 1; i >= 0 && singles > 0; i--) {
    if (!pinned.has(used[i]!.id)) {
      kinds[i] = 'singles';
      singles--;
    }
  }
  for (let i = used.length - 1; i >= 0 && singles > 0; i--) {
    if (kinds[i] === 'doubles') {
      kinds[i] = 'singles';
      singles--;
    }
  }
  return kinds;
}

/** Stronger team first, stronger player first within each team. */
function orderTeams(teams: [number[], number[]], level: (p: number) => number): [number[], number[]] {
  const sorted = teams.map((team) => [...team].sort((a, b) => level(b) - level(a))) as [number[], number[]];
  const total = (team: number[]) => team.reduce((sum, p) => sum + level(p), 0);
  return total(sorted[1]) > total(sorted[0]) ? [sorted[1], sorted[0]] : sorted;
}
