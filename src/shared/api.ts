import type { CourtId, PlayerId } from '../engine/types';
import type { ClubState, Feedback, NewPlayer, PlayerChanges, StoredPlayer, Theme } from './types';

/** What the screens can ask the main process to do. Every call returns a promise. */
// chooseClubLogo opens a dialog, so the main process implements it asynchronously.
export interface ClubActions {
  getState(): ClubState;
  checkIn(playerId: PlayerId): void;
  checkOut(playerId: PlayerId, feedback?: Feedback): void;
  /** For a check-in tapped by mistake. */
  undoCheckIn(playerId: PlayerId): void;
  addPlayer(input: NewPlayer, checkIn: boolean): StoredPlayer;
  updatePlayer(id: PlayerId, changes: PlayerChanges): StoredPlayer;
  addDemoPlayers(count?: number): number;
  setCourtAvailable(courtId: CourtId, available: boolean): void;
  makeDraft(keepEdits?: boolean): void;
  swapPlayers(a: PlayerId, b: PlayerId): void;
  moveMatch(from: CourtId, to: CourtId): void;
  toggleCourtLock(courtId: CourtId): void;
  fixCourt(courtId: CourtId): [PlayerId, PlayerId] | null;
  publish(): void;
  /** Starts the timer on the round that's on the board. */
  startRound(): void;
  endRound(): void;
  endSession(): void;
  /** Looks for grade changes to suggest; returns how many are waiting. */
  reviewRatings(): number;
  approveSuggestion(id: string): StoredPlayer;
  dismissSuggestion(id: string): void;
  setClubName(name: string): void;
  /** Opens a file picker on the PC; true if a logo was chosen. */
  chooseClubLogo(): boolean | Promise<boolean>;
  clearClubLogo(): void;
  getClubLogo(): string | null;
  setTheme(theme: Theme): void;
  /** Opens or brings back the players' board; true if it went to a second screen. */
  showBoard(): boolean;
  setRoundMinutes(minutes: number): void;
  setOrganiserPin(pin: string, currentPin?: string): void;
  verifyPin(pin: string): boolean;
}

export type ActionName = keyof ClubActions;

export const ACTION_NAMES: ActionName[] = [
  'getState',
  'checkIn',
  'checkOut',
  'undoCheckIn',
  'addPlayer',
  'updatePlayer',
  'addDemoPlayers',
  'setCourtAvailable',
  'makeDraft',
  'swapPlayers',
  'moveMatch',
  'toggleCourtLock',
  'fixCourt',
  'publish',
  'startRound',
  'endRound',
  'endSession',
  'reviewRatings',
  'approveSuggestion',
  'dismissSuggestion',
  'setClubName',
  'chooseClubLogo',
  'clearClubLogo',
  'getClubLogo',
  'setTheme',
  'showBoard',
  'setRoundMinutes',
  'setOrganiserPin',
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
