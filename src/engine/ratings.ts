import { gradeOf } from './explain';
import type { PlayerId, Teams } from './types';

/**
 * Rating suggestions from match history. Scores are never entered, so the
 * evidence is what players say at check-out, read against how strong their
 * games actually were, plus the organiser's corrections to the engine's
 * draft. The result is a suggestion for an organiser to approve; nothing
 * here changes a rating.
 */

export type GameFeedback = 'too-easy' | 'just-right' | 'too-hard';

export interface RatedPlayer {
  id: PlayerId;
  level: number;
  provisional: boolean;
}

export interface NightRecord {
  /** When the session started, as an ISO time. */
  startedAt: string;
  /** Each round as published, and as the engine first drew it (null if not kept). */
  rounds: { published: Teams[]; drafted: Teams[] | null }[];
  feedback: ReadonlyMap<PlayerId, GameFeedback>;
}

export interface RatingInput {
  players: RatedPlayer[];
  /** Recent sessions, oldest first. */
  nights: NightRecord[];
  /** When each player's grade last changed, as an ISO time; only sessions after it count. */
  lastChange?: ReadonlyMap<PlayerId, string>;
}

export type RatingSuggestionKind = 'raise' | 'lower' | 'confirm';

export interface RatingSuggestion {
  playerId: PlayerId;
  kind: RatingSuggestionKind;
  from: number;
  to: number;
  /** Plain-English evidence, for the organiser. */
  reasons: string[];
}

/**
 * How check-out feedback depends on the gap between how well someone really
 * plays and the people they played with:
 *   P(too easy) = σ(SLOPE × gap − EDGE),  P(too hard) = σ(−SLOPE × gap − EDGE).
 * With level company about 80% say "just right"; a whole grade stronger than
 * their company, about a third say "too easy"; two grades, about three quarters.
 */
const SLOPE = 1.6;
const EDGE = 2.2;
/** How sure the review must be that a grade is at least half a grade out before suggesting a change. */
const CONFIDENCE = 0.8;
/** How far a grade is trusted before any feedback: confirmed grades more than self-ratings. */
const PRIOR_SD = { confirmed: 1, provisional: 1.5 };
/** Sessions of the same feedback needed before suggesting anything. */
const MIN_AGREEING = 2;
/** Net times the organiser moved someone up (or down) that suggest a change on their own. */
const MOVES_ON_THEIR_OWN = 4;

export function suggestRatings(input: RatingInput): RatingSuggestion[] {
  const levels = new Map(input.players.map((p) => [p.id, p.level]));
  const suggestions: RatingSuggestion[] = [];

  for (const player of input.players) {
    const since = input.lastChange?.get(player.id);
    const sessions: { company: number; said: GameFeedback | undefined }[] = [];
    let movedUp = 0;
    let movedDown = 0;

    for (const night of input.nights) {
      if (since && night.startedAt <= since) continue;
      const company = companyLevel(
        night.rounds.map((r) => r.published),
        player.id,
        levels,
      );
      if (company === null) continue;
      sessions.push({ company, said: night.feedback.get(player.id) });

      for (const round of night.rounds) {
        if (!round.drafted) continue;
        const published = companyLevel([round.published], player.id, levels);
        const drafted = companyLevel([round.drafted], player.id, levels);
        if (published === null || drafted === null) continue;
        if (published - drafted >= 1) movedUp++;
        else if (drafted - published >= 1) movedDown++;
      }
    }
    if (sessions.length === 0) continue;

    const count = (f: GameFeedback) => sessions.filter((s) => s.said === f).length;
    const easy = count('too-easy');
    const hard = count('too-hard');
    const right = count('just-right');
    const said = easy + hard + right;
    const moves = movedUp - movedDown;
    const estimate = estimateLevel(player, sessions);
    const grade = gradeOf(player.level);
    const usual = gradeOf(sessions.reduce((a, s) => a + s.company, 0) / sessions.length);

    const reasons: string[] = [];
    const feedbackReason = (word: string, n: number) =>
      `Said "${word}" after ${n} of ${said === 1 ? 'their last session' : `their last ${said} sessions`}`;
    const movesReason = (n: number, way: string) => `The organiser moved them into ${way} games ${n === 1 ? 'once' : `${n} times`}`;

    const raise =
      player.level < 9 &&
      ((easy >= MIN_AGREEING && estimate.above >= CONFIDENCE) || (moves >= MOVES_ON_THEIR_OWN && hard === 0));
    const lower =
      player.level > 1 &&
      ((hard >= MIN_AGREEING && estimate.below >= CONFIDENCE) || (-moves >= MOVES_ON_THEIR_OWN && easy === 0));

    if (raise !== lower) {
      const to = clamp(Math.round(player.level) + (raise ? 1 : -1), 1, 9);
      if (raise && easy > 0) reasons.push(feedbackReason('too easy', easy));
      if (lower && hard > 0) reasons.push(feedbackReason('too hard', hard));
      reasons.push(`Usually played with and against ${usual} players${usual === grade ? ', their own grade' : ''}`);
      if (raise && movedUp > 0) reasons.push(movesReason(movedUp, 'stronger'));
      if (lower && movedDown > 0) reasons.push(movesReason(movedDown, 'weaker'));
      suggestions.push({ playerId: player.id, kind: raise ? 'raise' : 'lower', from: player.level, to, reasons });
    } else if (
      player.provisional &&
      right >= MIN_AGREEING &&
      right >= 0.6 * said &&
      estimate.above < 0.35 &&
      estimate.below < 0.35
    ) {
      reasons.push(feedbackReason('just right', right));
      reasons.push(`Usually played with and against ${usual} players`);
      suggestions.push({ playerId: player.id, kind: 'confirm', from: player.level, to: player.level, reasons });
    }
  }
  return suggestions;
}

/**
 * How likely it is that a player really plays at least half a grade above
 * (or below) their grade, given each session's feedback and company. Starts
 * from their grade and needs evidence to move: a strong player drawn with
 * weaker company is expected to find it easy, so that says little.
 */
export function estimateLevel(
  player: RatedPlayer,
  sessions: { company: number; said: GameFeedback | undefined }[],
): { mean: number; above: number; below: number } {
  const sd = player.provisional ? PRIOR_SD.provisional : PRIOR_SD.confirmed;
  const grid: { level: number; weight: number }[] = [];
  for (let level = player.level - 4; level <= player.level + 4 + 1e-9; level += 0.05) {
    let log = -((level - player.level) ** 2) / (2 * sd * sd);
    for (const s of sessions) {
      if (!s.said) continue;
      const gap = level - s.company;
      const easy = sigmoid(SLOPE * gap - EDGE);
      const hard = sigmoid(-SLOPE * gap - EDGE);
      log += Math.log(s.said === 'too-easy' ? easy : s.said === 'too-hard' ? hard : Math.max(1e-9, 1 - easy - hard));
    }
    grid.push({ level, weight: log });
  }
  const peak = Math.max(...grid.map((g) => g.weight));
  let total = 0;
  for (const g of grid) total += g.weight = Math.exp(g.weight - peak);
  let mean = 0;
  let above = 0;
  let below = 0;
  for (const g of grid) {
    const p = g.weight / total;
    mean += p * g.level;
    if (g.level >= player.level + 0.5) above += p;
    if (g.level <= player.level - 0.5) below += p;
  }
  return { mean, above, below };
}

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

/** The average level of everyone a player shared a court with, or null if they didn't play. */
function companyLevel(rounds: Teams[][], playerId: PlayerId, levels: ReadonlyMap<PlayerId, number>): number | null {
  let sum = 0;
  let count = 0;
  for (const matches of rounds) {
    for (const teams of matches) {
      const everyone = teams.flat();
      if (!everyone.includes(playerId)) continue;
      for (const other of everyone) {
        if (other === playerId) continue;
        const level = levels.get(other);
        if (level === undefined) continue;
        sum += level;
        count++;
      }
    }
  }
  return count === 0 ? null : sum / count;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
