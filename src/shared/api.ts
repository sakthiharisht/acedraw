import type { CourtId, PlayerId, PlayerPreferences } from '../engine/types';
import type {
  AiStatus,
  AttendanceReport,
  BoardKind,
  ClubState,
  CourtOneSide,
  CourtSurface,
  DrawReport,
  Feedback,
  NewPlayer,
  NewRule,
  NoteReading,
  OutdoorStyle,
  PlayerChanges,
  PlayerLikes,
  PlayerProfile,
  ProfileGuess,
  ScreenInfo,
  SessionType,
  SessionTypeChanges,
  StoredPlayer,
  Theme,
} from './types';

/** What the screens can ask the main process to do. Every call returns a promise. */
// chooseClubLogo opens a dialog, so the main process implements it asynchronously.
export interface ClubActions {
  getState(): ClubState;
  checkIn(playerId: PlayerId): void;
  /** feedback is how their games felt; comment is anything they want to tell the organisers. */
  checkOut(playerId: PlayerId, feedback?: Feedback, comment?: string): void;
  /** For a check-in tapped by mistake. */
  undoCheckIn(playerId: PlayerId): void;
  /** What a player here wants different this session ("Change for today"); null goes back to their profile. */
  changeForToday(playerId: PlayerId, preferences: Partial<PlayerPreferences> | null): void;
  /** Something a player tells the organisers on the feedback screen, at any time. */
  leaveComment(playerId: PlayerId, comment: string): void;
  /** The games a player likes, kept on their profile; from the check-in screen. */
  saveLikes(playerId: PlayerId, likes: PlayerLikes): void;
  addPlayer(input: NewPlayer, checkIn: boolean): StoredPlayer;
  updatePlayer(id: PlayerId, changes: PlayerChanges): StoredPlayer;
  /** A player at a glance, from the last six weeks. */
  playerProfile(id: PlayerId): PlayerProfile;
  addDemoPlayers(count?: number): number;
  setCourtAvailable(courtId: CourtId, available: boolean): void;
  setCourtSurface(courtId: CourtId, surface: CourtSurface): void;
  makeDraft(keepEdits?: boolean): void;
  swapPlayers(a: PlayerId, b: PlayerId): void;
  moveMatch(from: CourtId, to: CourtId): void;
  toggleCourtLock(courtId: CourtId): void;
  /** Keeps two partners together when the rest is redrawn, or stops keeping them. */
  togglePairLock(a: PlayerId, b: PlayerId): void;
  fixCourt(courtId: CourtId): [PlayerId, PlayerId] | null;
  /** Takes back the organiser's last change to the draft; returns what it was, or null. */
  undo(): string | null;
  publish(): void;
  /** Starts the timer on the round that's on the board. */
  startRound(): void;
  endRound(): void;
  endSession(): void;
  /** Looks for grade changes to suggest; returns how many are waiting. */
  reviewRatings(): number;
  approveSuggestion(id: string): StoredPlayer;
  dismissSuggestion(id: string): void;
  /** Partners, keep apart, or keep on a court; for today or from now on. */
  addRules(rules: NewRule[]): void;
  removeRule(id: string): void;
  setAiSettings(changes: { enabled?: boolean; model?: string }): void;
  /** Checks the assistant now rather than waiting for the next check. */
  checkAi(): AiStatus | Promise<AiStatus>;
  /** Downloads the assistant's model; progress shows in state.ai.pulling. */
  downloadAiModel(): void | Promise<void>;
  /** What a new player said about their tennis, as answers for the sign-up form. */
  aiFillProfile(words: string): ProfileGuess | Promise<ProfileGuess>;
  /** A short recording (16 kHz mono WAV) written down on this PC. */
  transcribe(audio: Uint8Array): string | Promise<string>;
  /** An organiser's note, as rules for them to confirm. */
  aiReadNote(note: string): NoteReading | Promise<NoteReading>;
  setClubName(name: string): void;
  /** Opens a file picker on the PC; true if a logo was chosen. */
  chooseClubLogo(): boolean | Promise<boolean>;
  clearClubLogo(): void;
  getClubLogo(): string | null;
  setTheme(theme: Theme): void;
  /** Opens or brings back the players' boards; true if the inside board went to a screen of its own. */
  showBoard(): boolean;
  /** Opens the outdoor board: on its screen if one is set, otherwise in a window. True if it went to its screen. */
  showOutdoorBoard(): boolean;
  /** The screens plugged into this PC, and which board each shows. */
  listScreens(): ScreenInfo[];
  setScreenUse(screenId: string, shows: BoardKind | null): void;
  setOutdoorStyle(style: OutdoorStyle): void;
  setCourtOneSide(side: CourtOneSide): void;
  /** Changes the kind of today's session (or of the next one, if none is open). */
  setSessionType(typeId: string): void;
  addSessionType(input: Omit<SessionType, 'id'>): SessionType;
  updateSessionType(id: string, changes: SessionTypeChanges): SessionType;
  removeSessionType(id: string): void;
  makeDefaultSessionType(id: string): void;
  /** Who came and how often; dates are YYYY-MM-DD, both included. */
  attendanceReport(from: string, to: string, typeId: string | null): AttendanceReport;
  /** How the draws went, against the brief's targets; dates are YYYY-MM-DD, both included. */
  drawReport(from: string, to: string, typeId: string | null): DrawReport;
  /** Saves the report as a spreadsheet, asking where; true if saved. */
  saveAttendance(kind: 'check-ins' | 'players', from: string, to: string, typeId: string | null): boolean | Promise<boolean>;
  /** Sets the PIN and returns its new recovery code, to show once. */
  setOrganiserPin(pin: string, currentPin?: string): string;
  /** Sets a new PIN with the recovery code, when nobody remembers the PIN; returns the next recovery code. */
  recoverOrganiserPin(code: string, pin: string): string;
  verifyPin(pin: string): boolean;
}

export type ActionName = keyof ClubActions;

export const ACTION_NAMES: ActionName[] = [
  'getState',
  'checkIn',
  'checkOut',
  'undoCheckIn',
  'changeForToday',
  'leaveComment',
  'saveLikes',
  'addPlayer',
  'updatePlayer',
  'playerProfile',
  'addDemoPlayers',
  'setCourtAvailable',
  'setCourtSurface',
  'makeDraft',
  'swapPlayers',
  'moveMatch',
  'toggleCourtLock',
  'togglePairLock',
  'fixCourt',
  'undo',
  'publish',
  'startRound',
  'endRound',
  'endSession',
  'reviewRatings',
  'approveSuggestion',
  'dismissSuggestion',
  'addRules',
  'removeRule',
  'setAiSettings',
  'checkAi',
  'downloadAiModel',
  'aiFillProfile',
  'transcribe',
  'aiReadNote',
  'setClubName',
  'chooseClubLogo',
  'clearClubLogo',
  'getClubLogo',
  'setTheme',
  'showBoard',
  'showOutdoorBoard',
  'listScreens',
  'setScreenUse',
  'setOutdoorStyle',
  'setCourtOneSide',
  'setSessionType',
  'addSessionType',
  'updateSessionType',
  'removeSessionType',
  'makeDefaultSessionType',
  'attendanceReport',
  'drawReport',
  'saveAttendance',
  'setOrganiserPin',
  'recoverOrganiserPin',
  'verifyPin',
];

type Async<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => infer R ? (...args: A) => Promise<Awaited<R>> : never;
};

/** The API the preload script exposes to the screens as window.acedraw. */
export interface AceDrawApi extends Async<ClubActions> {
  onState(listener: (state: ClubState) => void): () => void;
  onBell(listener: () => void): () => void;
}

export const CHANNELS = { call: 'acedraw:call', state: 'acedraw:state', bell: 'acedraw:bell' } as const;
