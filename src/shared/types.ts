import type {
  CourtAssignment,
  CourtId,
  CourtKind,
  DrawWarning,
  Player,
  PlayerId,
  PlayerPreferences,
  Teams,
} from '../engine';

export type Feedback = 'too-easy' | 'just-right' | 'too-hard';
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

export type SuggestionKind = 'raise' | 'lower' | 'confirm';

/** A change for an organiser to approve. Nothing changes until they do. */
export interface Suggestion {
  id: string;
  playerId: PlayerId;
  kind: SuggestionKind;
  /** Grade levels, as on players. */
  from: number;
  to: number;
  /** Plain-English evidence. */
  reasons: string[];
  createdAt: string;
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
}

/** Mid-grade for each self-rating: A2, B2, C2. */
export const SELF_RATING_LEVEL: Record<SelfRating, number> = { A: 8, B: 5, C: 2 };
