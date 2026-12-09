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
  /** Answers to the starting questions that their words make clear. */
  answers?: Partial<StartingAnswers>;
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
  /** Players here today who are happy to play singles today, or not: set as their change for today once the organiser confirms. */
  singles: { playerId: PlayerId; singles: boolean; note?: string }[];
  /** Parts of the note that aren't something the draw can do, or names it couldn't match. */
  leftOver: string[];
}
export type SelfRating = 'A' | 'B' | 'C';

/** A new player's answers to the four starting questions; they set the starting grade (see shared/rating). */
export interface StartingAnswers {
  often: 'rarely' | 'weekly' | 'more';
  competition: 'none' | 'lower' | 'middle' | 'top';
  rally: 'learning' | 'steady' | 'strong' | 'advanced';
  /** When they last played competition. Only asked of someone who has. */
  lastCompeted?: 'recent' | '5-10' | 'over-10';
}

/** What a player tells the club about the games they like, from the check-in screen. Each part is optional. */
export interface PlayerLikes {
  preferences?: Partial<PlayerPreferences>;
  /** null: rather not say. */
  gender?: Player['gender'] | null;
  /** Passed to the organisers as a comment. */
  note?: string;
}

/** What a player wants different for one session ("Change for today"): only what differs from their profile. */
export interface TodayChange {
  playerId: PlayerId;
  preferences: Partial<PlayerPreferences>;
}

/** A player as the club keeps them. */
export interface StoredPlayer extends Player {
  /** True until an organiser confirms the rating. */
  provisional: boolean;
  wtnDoubles: number | null;
  notes: string;
  /** Plays at junior sessions; left off the list at adults-only sessions. */
  junior: boolean;
  active: boolean;
  createdAt: string;
  /** What they answered when they added themselves, if they did. */
  startingAnswers: StartingAnswers | null;
}

export interface NewPlayer {
  name: string;
  /** A, B or C. Used for the starting grade when there are no answers or exact grade. */
  selfRating: SelfRating;
  /** A new player's answers to the starting questions, which set their starting grade. */
  answers?: StartingAnswers;
  /** A grade set by an organiser (A1 = 9 to C3 = 1). The player starts confirmed. */
  level?: number;
  gender?: Player['gender'];
  preferences?: Partial<PlayerPreferences>;
  wtnDoubles?: number | null;
  notes?: string;
  junior?: boolean;
}

export type PlayerChanges = Partial<Pick<StoredPlayer, 'name' | 'level' | 'provisional' | 'wtnDoubles' | 'notes' | 'junior' | 'active'>> & {
  /** null clears it. */
  gender?: Player['gender'] | null;
  preferences?: Partial<PlayerPreferences>;
};

/** What a court is made of. The boards draw each kind in its own colour. */
export type CourtSurface = 'synthetic' | 'hard';
export const COURT_SURFACES: CourtSurface[] = ['synthetic', 'hard'];

export interface StoredCourt {
  id: CourtId;
  name: string;
  sortOrder: number;
  available: boolean;
  surface: CourtSurface;
}

export interface Session {
  id: string;
  /** Local date, YYYY-MM-DD. */
  date: string;
  startedAt: string;
  endedAt: string | null;
  typeId: string;
}

/** Who a kind of session is for. The check-in list shows only them. */
export type SessionFor = 'everyone' | 'adults' | 'juniors';

/** When a kind of session usually runs: a weekday (0 is Sunday) and local times, "HH:MM". */
export interface SessionTime {
  day: number;
  from: string;
  to: string;
}

/** A kind of session the club runs, such as Scheduled Play or Juniors. */
export interface SessionType {
  id: string;
  name: string;
  roundMinutes: number;
  who: SessionFor;
  /** The courts it uses when it starts; empty means every court. */
  courts: CourtId[];
  /** When it usually runs, so AceDraw can pick it when the first player checks in. */
  times: SessionTime[];
}

export type SessionTypeChanges = Partial<Omit<SessionType, 'id'>>;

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
  /** Partners the organiser locked together; they stay partners when the rest is redrawn. */
  lockedPairs: [PlayerId, PlayerId][];
  /** Swaps the organiser has made to this draft. */
  swaps: number;
  /** The organiser's last change, which Undo takes back ("swapped Jo and Sam"), or null if there is none. */
  undo: string | null;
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

/** Something a player told the organisers, when they checked out or on the feedback screen. */
export interface PlayerComment {
  playerId: PlayerId;
  /** The day they said it, YYYY-MM-DD. */
  date: string;
  /** How their games felt, when they said it at check-out. */
  feedback: Feedback | null;
  comment: string;
}

/**
 * How the draws went over a stretch of time, measured against the targets in
 * the product brief. Built from match history and check-out feedback.
 */
export interface DrawReport {
  /** The first and last days covered, YYYY-MM-DD. */
  from: string;
  to: string;
  typeId: string | null;
  /** Finished sessions that somebody came to, oldest first. */
  sessions: DrawSession[];
}

/** One session's draws. Counts are for the whole session. */
export interface DrawSession {
  id: string;
  date: string;
  typeId: string;
  rounds: number;
  /**
   * Seconds from each bell to the next draw going up. Rounds the organiser
   * ended by publishing early, and the first round, have no bell to time from.
   */
  bellToDraw: number[];
  /** Changes the organiser made by hand before publishing. */
  swaps: number;
  /** Doubles teams, counting each round's teams. */
  partnerships: number;
  /** Partnerships that had already happened earlier in the same session. */
  repeatPartners: number;
  /** Partnerships that had also happened in the two weeks before this session. */
  recentRepeats: number;
  sitOuts: number;
  /** Second (or later) sit-outs while someone here from the first round hadn't sat out yet. */
  unfairSitOuts: number;
  courts: number;
  /** Courts where one side was 3.5 levels or more stronger (a red warning on the desk), on that night's grades. */
  lopsidedCourts: number;
  /** Times a player's next game after a lopsided one was lopsided too. */
  poorInARow: number;
  feedback: Record<Feedback, number>;
}

/** Who came, and how often, over a stretch of time. */
export interface AttendanceReport {
  /** The first and last days covered, YYYY-MM-DD. */
  from: string;
  to: string;
  /** Only sessions of this type, or every session when null. */
  typeId: string | null;
  /** Finished sessions that somebody came to, oldest first. */
  sessions: ReportSession[];
  /** Everyone who came, most visits first. */
  players: ReportPlayer[];
  /** Regulars who have stopped coming: 3 or more visits in the 8 weeks before the last 3 weeks, and none since. */
  missing: ReportPlayer[];
}

export interface ReportSession {
  id: string;
  date: string;
  typeId: string;
  players: number;
  /** Players whose first ever session this was. */
  newPlayers: number;
}

export interface ReportPlayer {
  playerId: PlayerId;
  /** Sessions they came to in the period (for missing players: before they stopped). */
  visits: number;
  /** Their first and most recent sessions ever, YYYY-MM-DD. */
  firstSeen: string;
  lastSeen: string;
}

/** A screen plugged into this PC, and what AceDraw shows on it. */
export interface ScreenInfo {
  id: string;
  label: string;
  width: number;
  height: number;
  /** The PC's own screen, where the main AceDraw window lives. */
  main: boolean;
  shows: BoardKind | null;
}

/** The board inside the clubhouse, or the big screen outside by the courts. */
export type BoardKind = 'inside' | 'outdoor';

/** Light reads best in sunshine; dark under cover or at dusk. */
export type OutdoorStyle = 'light' | 'dark';

/** Which end of the outdoor board's map court 1 is at, as people see the courts from the screen. */
export type CourtOneSide = 'left' | 'right';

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
  /**
   * When the organiser last changed the draft by hand (a swap, a lock, a
   * redraw, an undo), or null. After the bell, the boards take it as the
   * next round being worked on.
   */
  draftChangedAt: string | null;
  /** Players here today who want something different this session. */
  changesForToday: TodayChange[];
  /** The open session's kind, or the kind the next session would be if someone checked in now. */
  sessionType: SessionType;
  sessionTypes: SessionType[];
  /** The round length for this kind of session. */
  roundMinutes: number;
  organiserPinSet: boolean;
  /** The PIN has a recovery code; a PIN set before recovery codes existed has none. */
  organiserPinRecoverable: boolean;
  /** When the PIN was cleared with the reset file, as an ISO time, until a new PIN is set. */
  organiserPinCleared: string | null;
  /** Waiting for an organiser, oldest first. */
  suggestions: Suggestion[];
  /** Standing rules and today's. */
  rules: DrawRule[];
  /** What players told the organisers in the last two weeks, newest first. */
  comments: PlayerComment[];
  ai: AiStatus;
  /** Voice typing works on this PC: the speech engine and its model are installed. */
  voiceTyping: boolean;
  outdoorStyle: OutdoorStyle;
  /** Where court 1 is on the outdoor board's map, so it matches the courts themselves. */
  courtOneSide: CourtOneSide;
}

/** Mid-grade for each self-rating: A2, B2, C2. */
export const SELF_RATING_LEVEL: Record<SelfRating, number> = { A: 8, B: 5, C: 2 };
