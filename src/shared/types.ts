import type {
  CourtAssignment,
  CourtId,
  CourtKind,
  DrawWarning,
  GameStyle,
  Player,
  PlayerId,
  PlayerPreferences,
  Teams,
} from '../engine';

export type Feedback = 'too-easy' | 'just-right' | 'too-hard';

/** play together as partners, keep off the same court, or keep on one court. */
export type RuleKind = 'partners' | 'apart' | 'court';

/** Something the organiser wants from the draw. Court rules last one session; the others can stand. */
export interface DrawRule {
  id: string;
  kind: RuleKind;
  /** Two players for partners and apart, one for court. */
  players: PlayerId[];
  courtId: CourtId | null;
  /** For today's session only; otherwise it stands until removed. */
  today: boolean;
  /** The organiser's note it came from, if any. */
  note: string | null;
}

export type NewRule = Omit<DrawRule, 'id' | 'note'> & { note?: string };

export type AiState = 'off' | 'not-installed' | 'not-running' | 'no-model' | 'ready';

export interface AiStatus {
  state: AiState;
  enabled: boolean;
  model: string;
  /** Models downloaded on this PC. */
  models: string[];
  /** This PC's memory; the assistant wants about 16 GB. */
  memoryGb: number;
  /** 0 to 1 while a model is downloading, otherwise null. */
  pulling: number | null;
}

/** What the assistant made of a new player's words. Anything they didn't say is left out. */
export interface ProfileGuess {
  selfRating?: SelfRating;
  mixed?: boolean;
  playWithStronger?: boolean;
  playWithWeaker?: boolean;
  singles?: boolean;
  gameStyle?: GameStyle;
  note?: string;
}

/** What the assistant made of an organiser's note: rules to confirm, and what it couldn't use. */
export interface NoteReading {
  rules: NewRule[];
  /** Parts of the note that aren't something the draw can do, or names it couldn't match. */
  leftOver: string[];
}
export type SelfRating = 'A' | 'B' | 'C';

/** A player as the club keeps them. */
export interface StoredPlayer extends Player {
  /** True until an organiser confirms the rating. */
  provisional: boolean;
  wtnDoubles: number | null;
  notes: string;
  active: boolean;
  createdAt: string;
}

export interface NewPlayer {
  name: string;
  /** New players rate themselves A, B or C; organisers refine it later. */
  selfRating: SelfRating;
  /** A grade set by an organiser (A1 = 9 to C3 = 1). The player starts confirmed. */
  level?: number;
  gender?: Player['gender'];
  preferences?: Partial<PlayerPreferences>;
  wtnDoubles?: number | null;
  notes?: string;
}

export type PlayerChanges = Partial<Pick<StoredPlayer, 'name' | 'level' | 'provisional' | 'wtnDoubles' | 'notes' | 'active'>> & {
  /** null clears it. */
  gender?: Player['gender'] | null;
  preferences?: Partial<PlayerPreferences>;
};

export interface StoredCourt {
  id: CourtId;
  name: string;
  sortOrder: number;
  available: boolean;
}

export interface Session {
  id: string;
  /** Local date, YYYY-MM-DD. */
  date: string;
  startedAt: string;
  endedAt: string | null;
}

export interface PublishedCourt {
  courtId: CourtId;
  courtName: string;
  kind: CourtKind;
  teams: Teams;
}

/** A round that has been published to the board. */
export interface PublishedRound {
  id: string;
  number: number;
  publishedAt: string;
  /** When the organiser started the timer; null while players head to their courts. */
  startedAt: string | null;
  /** When the timer rings, as an ISO time; null until the timer starts. */
  endsAt: string | null;
  endedAt: string | null;
  courts: PublishedCourt[];
  sittingOut: PlayerId[];
}

/** The organiser's working copy of the next round. */
export interface Draft {
  courts: CourtAssignment[];
  sittingOut: PlayerId[];
  unusedCourts: CourtId[];
  warnings: DrawWarning[];
  /** Courts the organiser locked on purpose. */
  lockedCourts: CourtId[];
  /** Courts the organiser changed by hand; kept when the draft updates. */
  editedCourts: CourtId[];
  /** Swaps the organiser has made to this draft. */
  swaps: number;
}

/** Everything the screens need, pushed from the main process on every change. */
export type Theme = 'green' | 'navy';

/** Grade changes come from match history; preference changes from what a player said at check-out. */
export type SuggestionKind = 'raise' | 'lower' | 'confirm' | 'preferences';

/** A change for an organiser to approve. Nothing changes until they do. */
export interface Suggestion {
  id: string;
  playerId: PlayerId;
  kind: SuggestionKind;
  /** Grade levels, as on players; the same for a preference change. */
  from: number;
  to: number;
  /** For a preference change: the new values. */
  changes?: Partial<PlayerPreferences>;
  /** Plain-English evidence. */
  reasons: string[];
  createdAt: string;
}

/** A player at a glance, from the club's own records over the last six weeks. */
export interface PlayerProfile {
  playerId: PlayerId;
  sessionsHeld: number;
  sessionsAttended: number;
  /** The days they come most, most often first, e.g. "Tuesday". */
  usualDays: string[];
  /** The date they last came, YYYY-MM-DD, at any time. */
  lastSeen: string | null;
  feedback: Record<Feedback, number>;
  /** Average level of the people they shared a court with. */
  usualCompany: number | null;
  /** Who they partnered most. */
  partners: { playerId: PlayerId; times: number }[];
  /** Most recent first. */
  gradeChanges: { from: number; to: number; reason: string; changedAt: string }[];
  comments: PlayerComment[];
}

/** Something a player said when they checked out. */
export interface PlayerComment {
  playerId: PlayerId;
  /** The session's date, YYYY-MM-DD. */
  date: string;
  feedback: Feedback | null;
  comment: string;
}

export interface ClubState {
  clubName: string;
  /** Changes whenever the club logo does; null when there is no logo. Fetch it with getClubLogo. */
  clubLogoVersion: number | null;
  theme: Theme;
  session: Session | null;
  players: StoredPlayer[];
  present: PlayerId[];
  courts: StoredCourt[];
  /** The round on court now, or the last one if the bell has rung. */
  current: PublishedRound | null;
  draft: Draft | null;
  roundMinutes: number;
  organiserPinSet: boolean;
  /** Waiting for an organiser, oldest first. */
  suggestions: Suggestion[];
  /** Standing rules and today's. */
  rules: DrawRule[];
  /** Check-out comments from the last two weeks, newest first. */
  comments: PlayerComment[];
  ai: AiStatus;
}

/** Mid-grade for each self-rating: A2, B2, C2. */
export const SELF_RATING_LEVEL: Record<SelfRating, number> = { A: 8, B: 5, C: 2 };
