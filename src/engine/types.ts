export type PlayerId = string;
export type CourtId = string;

export type GameStyle = 'competitive' | 'social' | 'either';
export type DoublesFormat = 'any' | 'mixed' | 'same-gender';
export type Gender = 'male' | 'female';

export interface PlayerPreferences {
  /** Happy to share a court with stronger players. */
  playWithStronger: boolean;
  /** Happy to share a court with weaker players. */
  playWithWeaker: boolean;
  gameStyle: GameStyle;
  /** Happy to play singles when a court is spare. */
  singles: boolean;
  doublesFormat: DoublesFormat;
}

export interface Player {
  id: PlayerId;
  name: string;
  /**
   * Club rating, higher is stronger. Grades map A1 = 9 down to C3 = 1;
   * values between grades are allowed once ratings start learning.
   */
  level: number;
  /** Only needed when the player asks for mixed or same-gender doubles. */
  gender?: Gender;
  preferences: PlayerPreferences;
}

export interface Court {
  id: CourtId;
  name: string;
}

export type CourtKind = 'doubles' | 'singles';

/** Two teams: two players each for doubles, one each for singles. */
export type Teams = [PlayerId[], PlayerId[]];

export interface PastMatch {
  courtId: CourtId;
  teams: Teams;
}

export interface PastRound {
  /** True for earlier rounds of the session being drawn. */
  thisSession: boolean;
  /** Days before the session being drawn; 0 for this session. */
  daysAgo: number;
  /** Round number within its own session, from 1. */
  roundNumber: number;
  matches: PastMatch[];
  sittingOut: PlayerId[];
}

export interface PairRequest {
  players: [PlayerId, PlayerId];
  kind: 'partners' | 'apart';
}

export interface Locks {
  /** Courts the organiser has fixed exactly as they are. */
  courts?: { courtId: CourtId; teams: Teams }[];
  /** Pairs that must play together as partners. */
  partners?: [PlayerId, PlayerId][];
  /** Players who must play on a particular court. */
  pins?: { playerId: PlayerId; courtId: CourtId }[];
}

export interface DrawWeights {
  /** Cost of sitting out a player once per sit-out they already have this session. */
  sitOutThisSession: number;
  /** Cost of sitting out a player once per round they have played fewer than the most-played player. */
  sitOutFewerGames: number;
  /** Cost per (decayed) sit-out in recent sessions. */
  sitOutRecent: number;
  /** Per level-point squared of difference between the two teams' totals. */
  teamBalance: number;
  /** Per level-point squared of spread on a court beyond the same-level band. */
  levelSpread: number;
  /** For each pair where one player does not want the mix of levels. */
  levelPreferenceBase: number;
  /** Plus this per level-point beyond the same-level band, for that pair. */
  levelPreference: number;
  /** Per (decayed) time two partners have partnered before. */
  partnerRepeat: number;
  /** Per (decayed) time two opponents have played against each other before. */
  opponentRepeat: number;
  /** Per pair of competitive and social players on the same court. */
  gameStyle: number;
  /** Per player whose mixed or same-gender wish is not met. */
  doublesFormat: number;
  /** Per singles match a singles player has already played this session. */
  singlesRepeat: number;
  /** When two players who asked to partner are not partners. */
  partnerRequest: number;
  /** When two players who asked to be kept apart share a court. */
  apartRequest: number;
  /** Per time a player has already been on this court this session. */
  courtRepeat: number;
}

export interface DrawConfig {
  weights: DrawWeights;
  /** Players within this many level points count as the same level. */
  sameLevelBand: number;
  /** How much a previous session counts compared with this one (0 to 1). */
  recentFactor: number;
  /** Previous sessions' weight halves every this many days. */
  recentHalfLifeDays: number;
  /** Ignore history older than this. */
  lookbackDays: number;
  /** Use a spare court for singles when leftover players have opted in. */
  allowSingles: boolean;
  /** Team gap (level points between team totals) that shows amber. */
  teamGapAmber: number;
  /** Team gap that shows red. */
  teamGapRed: number;
  /** Search effort: moves per restart. */
  iterations: number;
  /** Search effort: independent restarts, best one kept. */
  restarts: number;
}

export interface DrawInput {
  /** Everyone available for this round. */
  players: Player[];
  /** Courts available for this round, in display order. */
  courts: Court[];
  history?: PastRound[];
  requests?: PairRequest[];
  locks?: Locks;
  config?: Partial<Omit<DrawConfig, 'weights'>> & { weights?: Partial<DrawWeights> };
  /** Same input and seed always give the same draw. */
  seed?: number;
}

export type Severity = 'red' | 'amber';

export type WarningCode =
  | 'partner-repeat'
  | 'opponent-repeat'
  | 'team-gap'
  | 'level-preference'
  | 'game-style'
  | 'doubles-format'
  | 'apart-request'
  | 'partner-request'
  | 'sit-out-again'
  | 'singles-unwilling'
  | 'lock-ignored';

export interface DrawWarning {
  code: WarningCode;
  severity: Severity;
  /** Plain English, ready to show the organiser. */
  message: string;
  players: PlayerId[];
}

export type CourtStatus = 'green' | 'amber' | 'red';

export interface CourtAssignment {
  courtId: CourtId;
  courtName: string;
  kind: CourtKind;
  teams: Teams;
  locked: boolean;
  status: CourtStatus;
  warnings: DrawWarning[];
  cost: number;
}

export interface DrawResult {
  courts: CourtAssignment[];
  sittingOut: PlayerId[];
  unusedCourts: CourtId[];
  /** Warnings about the draw as a whole rather than one court. */
  warnings: DrawWarning[];
  cost: number;
  stats: { moves: number; ms: number };
}
