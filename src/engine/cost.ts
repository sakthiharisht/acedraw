import type { HistoryIndex } from './history';
import type { CourtId, CourtKind, DrawConfig, Player } from './types';

const STYLE_EITHER = 0;
const STYLE_COMPETITIVE = 1;
const STYLE_SOCIAL = 2;

const FORMAT_ANY = 0;
const FORMAT_MIXED = 1;
const FORMAT_SAME = 2;

const GENDER_UNKNOWN = 0;
const GENDER_MALE = 1;
const GENDER_FEMALE = 2;

/** Hard rules a court or the bench must keep; breaking one costs Infinity. */
export interface HardRules {
  /** Court index each player is pinned to, or -1. */
  pinnedCourt: Int32Array;
  /** Index of each player's locked partner, or -1. */
  lockedPartner: Int32Array;
}

/**
 * Scores a court or a sit-out. Lower is better. Everything is indexed by
 * player position so the search loop does no lookups by id.
 */
export class CostModel {
  readonly n: number;
  private readonly level: Float64Array;
  private readonly style: Uint8Array;
  private readonly format: Uint8Array;
  private readonly gender: Uint8Array;
  private readonly likesStronger: Uint8Array;
  private readonly likesWeaker: Uint8Array;
  readonly singlesWilling: Uint8Array;
  /** Index of the partner each player asked for, or -1. */
  private readonly requestedPartner: Int32Array;
  private readonly apart: Uint8Array;

  constructor(
    players: readonly Player[],
    private readonly history: HistoryIndex,
    private readonly config: DrawConfig,
    requestedPartner: Int32Array,
    apartPairs: readonly [number, number][],
    private readonly rules: HardRules,
  ) {
    const n = players.length;
    this.n = n;
    this.level = Float64Array.from(players, (p) => p.level);
    this.style = Uint8Array.from(players, (p) =>
      p.preferences.gameStyle === 'competitive'
        ? STYLE_COMPETITIVE
        : p.preferences.gameStyle === 'social'
          ? STYLE_SOCIAL
          : STYLE_EITHER,
    );
    this.format = Uint8Array.from(players, (p) =>
      p.preferences.doublesFormat === 'mixed'
        ? FORMAT_MIXED
        : p.preferences.doublesFormat === 'same-gender'
          ? FORMAT_SAME
          : FORMAT_ANY,
    );
    this.gender = Uint8Array.from(players, (p) =>
      p.gender === 'male' ? GENDER_MALE : p.gender === 'female' ? GENDER_FEMALE : GENDER_UNKNOWN,
    );
    this.likesStronger = Uint8Array.from(players, (p) => (p.preferences.playWithStronger ? 1 : 0));
    this.likesWeaker = Uint8Array.from(players, (p) => (p.preferences.playWithWeaker ? 1 : 0));
    this.singlesWilling = Uint8Array.from(players, (p) => (p.preferences.singles ? 1 : 0));
    this.requestedPartner = requestedPartner;
    this.apart = new Uint8Array(n * n);
    for (const [a, b] of apartPairs) {
      this.apart[a * n + b] = 1;
      this.apart[b * n + a] = 1;
    }
  }

  levelOf(p: number): number {
    return this.level[p]!;
  }

  /** Cost of sitting a player out this round. */
  benchCost(p: number): number {
    if (this.rules.pinnedCourt[p] !== -1 || this.rules.lockedPartner[p] !== -1) return Infinity;
    const w = this.config.weights;
    let cost =
      w.sitOutThisSession * this.history.sitOuts[p]! +
      w.sitOutFewerGames * (this.history.maxPlayed - this.history.played[p]!) +
      w.sitOutRecent * this.history.recentSitOuts[p]!;
    if (this.requestedPartner[p] !== -1) cost += w.partnerRequest / 2;
    return cost;
  }

  /**
   * Cost of one court. Doubles: players [a, b, c, d] with (a, b) against
   * (c, d). Singles: players [a, b].
   */
  courtCost(players: ArrayLike<number>, kind: CourtKind, courtIndex: number, courtId: CourtId): number {
    return kind === 'doubles'
      ? this.doublesCost(players[0]!, players[1]!, players[2]!, players[3]!, courtIndex, courtId)
      : this.singlesCost(players[0]!, players[1]!, courtIndex, courtId);
  }

  private doublesCost(a: number, b: number, c: number, d: number, court: number, courtId: CourtId): number {
    const rules = this.rules;
    for (const p of [a, b, c, d]) {
      const pin = rules.pinnedCourt[p]!;
      if (pin !== -1 && pin !== court) return Infinity;
    }
    if (!this.partnersKept(a, b) || !this.partnersKept(c, d)) return Infinity;

    const w = this.config.weights;
    const level = this.level;
    const band = this.config.sameLevelBand;

    const gap = level[a]! + level[b]! - level[c]! - level[d]!;
    let cost = w.teamBalance * gap * gap;

    const spread =
      Math.max(level[a]!, level[b]!, level[c]!, level[d]!) -
      Math.min(level[a]!, level[b]!, level[c]!, level[d]!);
    const excess = spread - band;
    if (excess > 0) cost += w.levelSpread * excess * excess;

    cost +=
      this.pairCost(a, b) +
      this.pairCost(a, c) +
      this.pairCost(a, d) +
      this.pairCost(b, c) +
      this.pairCost(b, d) +
      this.pairCost(c, d);

    const h = this.history;
    cost += w.partnerRepeat * (h.partnerWeight(a, b) + h.partnerWeight(c, d));
    cost +=
      w.opponentRepeat *
      (h.opponentWeight(a, c) + h.opponentWeight(a, d) + h.opponentWeight(b, c) + h.opponentWeight(b, d));

    cost += this.formatCost(a, b, c, d);
    cost += this.partnerRequestCost(a, b) + this.partnerRequestCost(b, a);
    cost += this.partnerRequestCost(c, d) + this.partnerRequestCost(d, c);
    cost +=
      w.courtRepeat *
      (h.courtCount(a, courtId) + h.courtCount(b, courtId) + h.courtCount(c, courtId) + h.courtCount(d, courtId));
    return cost;
  }

  private singlesCost(a: number, b: number, court: number, courtId: CourtId): number {
    if (!this.singlesWilling[a] || !this.singlesWilling[b]) return Infinity;
    const rules = this.rules;
    for (const p of [a, b]) {
      const pin = rules.pinnedCourt[p]!;
      if (pin !== -1 && pin !== court) return Infinity;
      if (rules.lockedPartner[p] !== -1) return Infinity;
    }

    const w = this.config.weights;
    const gap = 2 * (this.level[a]! - this.level[b]!);
    let cost = w.teamBalance * gap * gap;
    const excess = Math.abs(this.level[a]! - this.level[b]!) - this.config.sameLevelBand;
    if (excess > 0) cost += w.levelSpread * excess * excess;

    const h = this.history;
    cost += this.pairCost(a, b);
    cost += w.opponentRepeat * h.opponentWeight(a, b);
    cost += w.singlesRepeat * (h.singlesPlayed[a]! + h.singlesPlayed[b]!);
    cost += this.partnerRequestCost(a, -1) + this.partnerRequestCost(b, -1);
    cost += w.courtRepeat * (h.courtCount(a, courtId) + h.courtCount(b, courtId));
    return cost;
  }

  /** Costs that apply to any two players sharing a court. */
  private pairCost(a: number, b: number): number {
    const w = this.config.weights;
    let cost = 0;

    const diff = this.level[a]! - this.level[b]!;
    const excess = Math.abs(diff) - this.config.sameLevelBand;
    if (excess > 0) {
      const stronger = diff > 0 ? a : b;
      const weaker = diff > 0 ? b : a;
      if (!this.likesWeaker[stronger] || !this.likesStronger[weaker]) {
        cost += w.levelPreferenceBase + w.levelPreference * excess;
      }
    }

    const sa = this.style[a]!;
    const sb = this.style[b]!;
    if (sa !== STYLE_EITHER && sb !== STYLE_EITHER && sa !== sb) cost += w.gameStyle;

    if (this.apart[a * this.n + b]) cost += w.apartRequest;
    return cost;
  }

  private formatCost(a: number, b: number, c: number, d: number): number {
    const g = this.gender;
    const known = g[a] !== GENDER_UNKNOWN && g[b] !== GENDER_UNKNOWN && g[c] !== GENDER_UNKNOWN && g[d] !== GENDER_UNKNOWN;
    const mixed = known && g[a] !== g[b] && g[c] !== g[d];
    const same = known && g[a] === g[b] && g[b] === g[c] && g[c] === g[d];
    let unmet = 0;
    for (const p of [a, b, c, d]) {
      if (g[p] === GENDER_UNKNOWN) continue;
      const f = this.format[p];
      if ((f === FORMAT_MIXED && !mixed) || (f === FORMAT_SAME && !same)) unmet++;
    }
    return unmet * this.config.weights.doublesFormat;
  }

  private partnerRequestCost(p: number, partner: number): number {
    const wanted = this.requestedPartner[p]!;
    return wanted !== -1 && wanted !== partner ? this.config.weights.partnerRequest / 2 : 0;
  }

  private partnersKept(a: number, b: number): boolean {
    const la = this.rules.lockedPartner[a]!;
    const lb = this.rules.lockedPartner[b]!;
    return (la === -1 || la === b) && (lb === -1 || lb === a);
  }

  /** Whether a player wants a particular doubles format and has given a gender. */
  formatWish(p: number): 'mixed' | 'same-gender' | undefined {
    if (this.gender[p] === GENDER_UNKNOWN) return undefined;
    const f = this.format[p];
    return f === FORMAT_MIXED ? 'mixed' : f === FORMAT_SAME ? 'same-gender' : undefined;
  }

  /** The court's doubles format: mixed, same-gender, or neither. */
  courtFormat(a: number, b: number, c: number, d: number): 'mixed' | 'same-gender' | 'other' {
    const g = this.gender;
    if (g[a] === GENDER_UNKNOWN || g[b] === GENDER_UNKNOWN || g[c] === GENDER_UNKNOWN || g[d] === GENDER_UNKNOWN) {
      return 'other';
    }
    if (g[a] !== g[b] && g[c] !== g[d]) return 'mixed';
    if (g[a] === g[b] && g[b] === g[c] && g[c] === g[d]) return 'same-gender';
    return 'other';
  }
}
