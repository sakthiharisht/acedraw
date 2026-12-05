import type { CourtId, PlayerId } from '../engine/types';
import type { ClubState, Feedback, NewPlayer, PlayerChanges, StoredPlayer } from './types';

/** What the screens can ask the main process to do. Every call returns a promise. */
export interface ClubActions {
  getState(): ClubState;
  checkIn(playerId: PlayerId): void;
  checkOut(playerId: PlayerId, feedback?: Feedback): void;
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
  endRound(): void;
  endSession(): void;
  setClubName(name: string): void;
  setRoundMinutes(minutes: number): void;
  setOrganiserPin(pin: string, currentPin?: string): void;
  verifyPin(pin: string): boolean;
}

export type ActionName = keyof ClubActions;

export const ACTION_NAMES: ActionName[] = [
  'getState',
  'checkIn',
  'checkOut',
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
  'endRound',
  'endSession',
  'setClubName',
  'setRoundMinutes',
  'setOrganiserPin',
  'verifyPin',
];

type Async<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => infer R ? (...args: A) => Promise<R> : never;
};

/** The API the preload script exposes to the screens as window.acedraw. */
export interface AceDrawApi extends Async<ClubActions> {
  onState(listener: (state: ClubState) => void): () => void;
  onBell(listener: () => void): () => void;
}

export const CHANNELS = { call: 'acedraw:call', state: 'acedraw:state', bell: 'acedraw:bell' } as const;
