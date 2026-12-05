import type { CostModel } from './cost';
import type { HistoryIndex, Occurrence } from './history';
import type { CourtKind, CourtStatus, DrawConfig, DrawWarning, Player } from './types';

const GRADES = ['C3', 'C2', 'C1', 'B3', 'B2', 'B1', 'A3', 'A2', 'A1'] as const;

/** Club grade label for a level: 9 is A1, 1 is C3. */
export function gradeOf(level: number): string {
  const index = Math.min(GRADES.length, Math.max(1, Math.round(level))) - 1;
  return GRADES[index]!;
}

export function when(o: Occurrence): string {
  if (o.thisSession) return `in round ${o.roundNumber}`;
  if (o.daysAgo <= 1) return 'yesterday';
  if (o.daysAgo < 7) return `${o.daysAgo} days ago`;
  if (o.daysAgo < 14) return 'last week';
  return `${Math.round(o.daysAgo / 7)} weeks ago`;
}

export interface ExplainContext {
  players: readonly Player[];
  model: CostModel;
  history: HistoryIndex;
  config: DrawConfig;
  apart: ReadonlySet<string>;
}

export function pairKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

/** Plain-English warnings for one court, worst first. */
export function explainCourt(ctx: ExplainContext, kind: CourtKind, teams: [number[], number[]]): DrawWarning[] {
  const { players, history, config } = ctx;
  const name = (p: number) => players[p]!.name;
  const id = (p: number) => players[p]!.id;
  const level = (p: number) => players[p]!.level;
  const warnings: DrawWarning[] = [];
  const everyone = [...teams[0], ...teams[1]];

  // Repeat partners: red within the session, amber from recent sessions.
  for (const team of teams) {
    if (team.length !== 2) continue;
    const [a, b] = team as [number, number];
    const last = history.lastPartner(a, b);
    if (last && history.partnerWeight(a, b) > 0) {
      warnings.push({
        code: 'partner-repeat',
        severity: last.thisSession ? 'red' : 'amber',
        message: `${name(a)} & ${name(b)} ${last.thisSession ? 'already partnered' : 'partnered'} ${when(last)}`,
        players: [id(a), id(b)],
      });
    }
  }

  // Repeat opponents within this session.
  for (const a of teams[0]) {
    for (const b of teams[1]) {
      const last = history.lastOpponent(a, b);
      if (last?.thisSession) {
        warnings.push({
          code: 'opponent-repeat',
          severity: 'amber',
          message: `${name(a)} & ${name(b)} already played each other ${when(last)}`,
          players: [id(a), id(b)],
        });
      }
    }
  }

  // Close games.
  const total = (team: number[]) => team.reduce((sum, p) => sum + level(p), 0);
  const gap = Math.abs(total(teams[0]) - total(teams[1]));
  if (gap >= config.teamGapAmber) {
    const label = (team: number[]) => team.map((p) => gradeOf(level(p))).join('+');
    warnings.push({
      code: 'team-gap',
      severity: gap >= config.teamGapRed ? 'red' : 'amber',
      message: `${kind === 'doubles' ? 'Team' : 'Level'} gap of ${formatLevels(gap)}: ${label(teams[0])} vs ${label(teams[1])}`,
      players: everyone.map(id),
    });
  }

  // Level preferences, style and keep-apart requests, for every pair on court.
  for (let i = 0; i < everyone.length; i++) {
    for (let j = i + 1; j < everyone.length; j++) {
      const a = everyone[i]!;
      const b = everyone[j]!;
      const stronger = level(a) >= level(b) ? a : b;
      const weaker = stronger === a ? b : a;
      const excess = level(stronger) - level(weaker) - config.sameLevelBand;
      if (excess > 0) {
        const s = players[stronger]!;
        const w = players[weaker]!;
        const objector = !s.preferences.playWithWeaker
          ? `${s.name} (${gradeOf(s.level)}) prefers not to play weaker players like ${w.name} (${gradeOf(w.level)})`
          : !w.preferences.playWithStronger
            ? `${w.name} (${gradeOf(w.level)}) prefers not to play stronger players like ${s.name} (${gradeOf(s.level)})`
            : undefined;
        if (objector) {
          warnings.push({
            code: 'level-preference',
            severity: excess >= 3 ? 'red' : 'amber',
            message: objector,
            players: [s.id, w.id],
          });
        }
      }
      if (ctx.apart.has(pairKey(a, b))) {
        warnings.push({
          code: 'apart-request',
          severity: 'red',
          message: `${name(a)} & ${name(b)} asked to be kept apart`,
          players: [id(a), id(b)],
        });
      }
    }
  }

  const competitive = everyone.filter((p) => players[p]!.preferences.gameStyle === 'competitive');
  const social = everyone.filter((p) => players[p]!.preferences.gameStyle === 'social');
  if (competitive.length > 0 && social.length > 0) {
    warnings.push({
      code: 'game-style',
      severity: 'amber',
      message: `Mixes competitive (${competitive.map(name).join(', ')}) and social (${social.map(name).join(', ')}) players`,
      players: [...competitive, ...social].map(id),
    });
  }

  // Singles is opt-in; the organiser may still put someone there by hand.
  if (kind === 'singles') {
    for (const p of everyone) {
      if (!players[p]!.preferences.singles) {
        warnings.push({
          code: 'singles-unwilling',
          severity: 'amber',
          message: `${name(p)} hasn't opted in to singles`,
          players: [id(p)],
        });
      }
    }
  }

  // Mixed or same-gender wishes.
  if (kind === 'doubles') {
    const [a, b] = teams[0] as [number, number];
    const [c, d] = teams[1] as [number, number];
    const format = ctx.model.courtFormat(a, b, c, d);
    for (const p of everyone) {
      const wish = ctx.model.formatWish(p);
      if (wish && wish !== format) {
        warnings.push({
          code: 'doubles-format',
          severity: 'amber',
          message:
            wish === 'mixed'
              ? `${name(p)} would like mixed doubles`
              : format === 'mixed'
                ? `${name(p)} would rather not play mixed doubles`
                : `${name(p)} would rather play men's or women's doubles`,
          players: [id(p)],
        });
      }
    }
  }

  return warnings.sort((x, y) => (x.severity === y.severity ? 0 : x.severity === 'red' ? -1 : 1));
}

export function statusOf(warnings: readonly DrawWarning[]): CourtStatus {
  if (warnings.some((w) => w.severity === 'red')) return 'red';
  if (warnings.length > 0) return 'amber';
  return 'green';
}

function formatLevels(gap: number): string {
  const rounded = Math.round(gap * 10) / 10;
  return `${rounded} ${rounded === 1 ? 'level' : 'levels'}`;
}
