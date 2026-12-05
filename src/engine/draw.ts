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
  CourtKind,
  DrawInput,
  DrawResult,
  DrawWarning,
  PlayerId,
  Teams,
} from './types';

export class DrawInputError extends Error {
  override name = 'DrawInputError';
}

/** Makes the best draw it can for one round. Same input and seed, same draw. */
export function makeDraw(input: DrawInput): DrawResult {
  const started = performance.now();
  const config = resolveConfig(input.config);
  const players = input.players;
  const warnings: DrawWarning[] = [];

  const indexOf = new Map<PlayerId, number>();
  players.forEach((p, i) => {
    if (indexOf.has(p.id)) throw new DrawInputError(`Player ${p.id} is listed twice`);
    indexOf.set(p.id, i);
  });
  const courtById = new Map<string, Court>();
  for (const court of input.courts) {
    if (courtById.has(court.id)) throw new DrawInputError(`Court ${court.id} is listed twice`);
    courtById.set(court.id, court);
  }
  const n = players.length;
  const name = (p: number) => players[p]!.name;
  const ignore = (message: string, ids: PlayerId[]) =>
    warnings.push({ code: 'lock-ignored', severity: 'amber', message, players: ids });

  // Courts the organiser locked are kept exactly as they are.
  const lockedPlayers = new Set<number>();
  const lockedCourts = new Map<string, [number[], number[]]>();
  for (const lock of input.locks?.courts ?? []) {
    const court = courtById.get(lock.courtId);
    const teams = lock.teams.map((team) => team.map((id) => indexOf.get(id))) as [
      (number | undefined)[],
      (number | undefined)[],
    ];
    const all = [...teams[0], ...teams[1]];
    const sizesOk =
      (teams[0].length === 2 && teams[1].length === 2) || (teams[0].length === 1 && teams[1].length === 1);
    if (
      !court ||
      lockedCourts.has(lock.courtId) ||
      !sizesOk ||
      all.some((p) => p === undefined || lockedPlayers.has(p))
    ) {
      ignore(`The lock on ${court?.name ?? 'a court that is not available'} was skipped`, lock.teams.flat());
      continue;
    }
    for (const p of all) lockedPlayers.add(p!);
    lockedCourts.set(lock.courtId, teams as [number[], number[]]);
  }

  const free = players.map((_, i) => i).filter((p) => !lockedPlayers.has(p));
  const freeCourts = input.courts.filter((c) => !lockedCourts.has(c.id));
  const isFree = (p: number | undefined): p is number => p !== undefined && !lockedPlayers.has(p);

  // Partner requests and keep-apart requests.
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

  // Locked partners.
  const lockedPartner = new Int32Array(n).fill(-1);
  for (const [idA, idB] of input.locks?.partners ?? []) {
    const a = indexOf.get(idA);
    const b = indexOf.get(idB);
    if (!isFree(a) || !isFree(b) || a === b || lockedPartner[a] !== -1 || lockedPartner[b] !== -1) {
      ignore(`The lock keeping ${a !== undefined ? name(a) : idA} & ${b !== undefined ? name(b) : idB} together was skipped`, [idA, idB]);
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
  const willing = free.filter((p) => players[p]!.preferences.singles && lockedPartner[p] === -1).length;
  const plan = planCourts(free.length, freeCourts.length, willing, config.allowSingles);
  const usedCourts = chooseCourts(freeCourts, plan.doubles + plan.singles, new Set(pinRequests.map((r) => r.courtId)));
  const kinds = assignKinds(usedCourts, plan.doubles, new Set(pinRequests.map((r) => r.courtId)));

  // Pins that fit: the court is in use, has room, and singles pins are for willing players.
  const pinnedCourt = new Int32Array(n).fill(-1);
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

  const history = new HistoryIndex(n, indexOf, input.history ?? [], config);
  const rules: HardRules = { pinnedCourt, lockedPartner };
  const model = new CostModel(players, history, config, requestedPartner, apartPairs, rules);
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

  // Build the result in the courts' display order.
  const explainCtx: ExplainContext = { players, model, history, config, apart };
  const ids = (team: number[]) => team.map((p) => players[p]!.id);
  const assignments: CourtAssignment[] = [];
  let totalCost = 0;
  for (const court of input.courts) {
    const locked = lockedCourts.get(court.id);
    const used = usedCourts.findIndex((c) => c.id === court.id);
    let teams: [number[], number[]];
    let kind: CourtKind;
    let cost: number;
    if (locked) {
      teams = locked;
      kind = locked[0].length === 2 ? 'doubles' : 'singles';
      const flat = [...locked[0], ...locked[1]];
      // A locked court may break rules the search keeps (singles for someone who
      // didn't opt in, say); the organiser chose it, so it adds no cost.
      const lockedCost = model.courtCost(flat, kind, -1, court.id);
      cost = Number.isFinite(lockedCost) ? lockedCost : 0;
    } else if (used !== -1) {
      const start = layout.starts[used]!;
      const flat = Array.from(best!.slots.subarray(start, start + layout.sizes[used]!));
      kind = kinds[used]!;
      teams = kind === 'doubles' ? [flat.slice(0, 2), flat.slice(2, 4)] : [flat.slice(0, 1), flat.slice(1, 2)];
      cost = model.courtCost(flat, kind, used, court.id);
    } else {
      continue;
    }
    teams = orderTeams(teams, (p) => players[p]!.level);
    const courtWarnings = explainCourt(explainCtx, kind, teams);
    totalCost += cost;
    assignments.push({
      courtId: court.id,
      courtName: court.name,
      kind,
      teams: [ids(teams[0]), ids(teams[1])] as Teams,
      locked: locked !== undefined,
      status: statusOf(courtWarnings),
      warnings: courtWarnings,
      cost,
    });
  }

  const sittingOut = Array.from(best!.slots.subarray(layout.benchStart)).sort((a, b) =>
    name(a).localeCompare(name(b)),
  );
  for (const p of sittingOut) totalCost += model.benchCost(p);

  // Draw-wide warnings: unfair sit-outs and unmet partner requests.
  const playingFree = free.filter((p) => !sittingOut.includes(p));
  const fewestSitOuts = Math.min(...playingFree.map((p) => history.sitOuts[p]!));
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
  for (const a of assignments) {
    if (a.kind !== 'doubles') continue;
    for (const team of a.teams) {
      const [x, y] = team.map((id) => indexOf.get(id)!) as [number, number];
      partnerOf.set(x, y);
      partnerOf.set(y, x);
    }
  }
  for (let p = 0; p < n; p++) {
    const wanted = requestedPartner[p]!;
    if (wanted > p && partnerOf.get(p) !== wanted) {
      warnings.push({
        code: 'partner-request',
        severity: 'amber',
        message: `${name(p)} & ${name(wanted)} asked to partner but aren't together`,
        players: [players[p]!.id, players[wanted]!.id],
      });
    }
  }

  return {
    courts: assignments,
    sittingOut: sittingOut.map((p) => players[p]!.id),
    unusedCourts: input.courts
      .filter((c) => !lockedCourts.has(c.id) && !usedCourts.some((u) => u.id === c.id))
      .map((c) => c.id),
    warnings,
    cost: totalCost,
    stats: { moves, ms: Math.round(performance.now() - started) },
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
