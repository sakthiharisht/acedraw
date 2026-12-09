import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startingLevel } from '../shared/rating';
import type { PlayerId } from '../engine';
import type { Feedback } from '../shared/types';
import { ClubService, logoType } from './club';
import { openDatabase } from './db/database';
import { ClubRepo } from './db/repo';
import { clearPinIfAsked } from './pinReset';

const NIGHT = new Date('2026-12-08T18:00:00+13:00');

function setup() {
  const repo = new ClubRepo(openDatabase(':memory:'));
  const club = new ClubService(repo);
  return { repo, club };
}

function addPlayers(club: ClubService, count: number, checkIn = true) {
  const ratings = ['A', 'B', 'B', 'C'] as const;
  return Array.from({ length: count }, (_, i) =>
    club.addPlayer({ name: `Player ${String(i + 1).padStart(2, '0')}`, selfRating: ratings[i % 4]! }, checkIn),
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NIGHT);
});
afterEach(() => vi.useRealTimers());

describe('first run', () => {
  it('starts with six available courts and no session', () => {
    const { club } = setup();
    const state = club.getState();
    expect(state.courts.map((c) => c.name)).toEqual(['Court 1', 'Court 2', 'Court 3', 'Court 4', 'Court 5', 'Court 6']);
    expect(state.courts.every((c) => c.available)).toBe(true);
    expect(state.session).toBeNull();
    expect(state.roundMinutes).toBe(20);
  });

  it("draws the courts as Avonhead's: 1 to 4 synthetic, 5 and 6 hard, with court 1 on the right of the outdoor map", () => {
    const { club } = setup();
    const state = club.getState();
    expect(state.courts.map((c) => c.surface)).toEqual(['synthetic', 'synthetic', 'synthetic', 'synthetic', 'hard', 'hard']);
    expect(state.courtOneSide).toBe('right');
  });
});

describe('courts and boards', () => {
  it('keeps what each court is made of, and which end of the outdoor map court 1 is at', () => {
    const { club } = setup();
    club.setCourtSurface('court-5', 'synthetic');
    club.setCourtOneSide('left');
    const state = club.getState();
    expect(state.courts.find((c) => c.id === 'court-5')?.surface).toBe('synthetic');
    expect(state.courtOneSide).toBe('left');
  });

  it('turns away a surface or a court it does not know', () => {
    const { club } = setup();
    expect(() => club.setCourtSurface('court-1', 'clay' as never)).toThrow(/synthetic or hard/);
    expect(() => club.setCourtSurface('court-9', 'hard')).toThrow(/isn't on the list/);
    expect(() => club.setCourtOneSide('middle' as never)).toThrow(/left or the right/);
  });

  it("notes when the organiser last changed the draft, for the boards, but not when it updated by itself", () => {
    const { club } = setup();
    addPlayers(club, 16);
    club.makeDraft();
    const drawn = club.getState().draftChangedAt;

    vi.advanceTimersByTime(60_000);
    const draft = club.getState().draft!;
    club.swapPlayers(draft.courts[0]!.teams[0][0]!, draft.courts[1]!.teams[0][0]!);
    const swapped = club.getState().draftChangedAt;
    expect(swapped).toBe(new Date(NIGHT.getTime() + 60_000).toISOString());
    expect(swapped).not.toBe(drawn);

    vi.advanceTimersByTime(60_000);
    club.undo();
    const undone = club.getState().draftChangedAt;
    expect(undone).toBe(new Date(NIGHT.getTime() + 120_000).toISOString());

    vi.advanceTimersByTime(60_000);
    addPlayers(club, 2);
    expect(club.getState().draftChangedAt).toBe(undone);
  });
});

describe('check-in', () => {
  it('adds a new player as provisional at the middle of their self-rating', () => {
    const { club } = setup();
    const [ann] = addPlayers(club, 1);
    expect(ann!.level).toBe(8);
    expect(ann!.provisional).toBe(true);
    const state = club.getState();
    expect(state.session?.date).toBe('2026-12-08');
    expect(state.present).toEqual([ann!.id]);
  });

  it('records check-out feedback and can check the same player back in', () => {
    const { club, repo } = setup();
    const [ann] = addPlayers(club, 1);
    club.checkOut(ann!.id, 'just-right');
    expect(club.getState().present).toEqual([]);
    const row = repo.db.prepare('SELECT feedback FROM attendance').get() as { feedback: string };
    expect(row.feedback).toBe('just-right');
    club.checkIn(ann!.id);
    expect(club.getState().present).toEqual([ann!.id]);
  });

  it('takes back a check-in tapped by mistake, leaving no record of it', () => {
    const { club, repo } = setup();
    const [ann, ben] = addPlayers(club, 2);
    club.undoCheckIn(ben!.id);
    expect(club.getState().present).toEqual([ann!.id]);
    const rows = repo.db.prepare('SELECT player_id FROM attendance').all() as { player_id: string }[];
    expect(rows.map((r) => r.player_id)).toEqual([ann!.id]);
  });

  it('checks out instead when undoing someone who has already played tonight', () => {
    const { club, repo } = setup();
    const players = addPlayers(club, 8);
    club.makeDraft();
    club.publish();
    club.undoCheckIn(players[0]!.id);
    expect(club.getState().present).not.toContain(players[0]!.id);
    const row = repo.db.prepare('SELECT checked_out_at FROM attendance WHERE player_id = ?').get(players[0]!.id) as {
      checked_out_at: string | null;
    };
    expect(row.checked_out_at).not.toBeNull();
  });

  it('ends a session left open from an earlier day', () => {
    const { repo } = setup();
    repo.startSession('2026-12-01', '2026-12-01T05:00:00.000Z', 'scheduled-play');
    const club = new ClubService(repo);
    expect(club.getState().session).toBeNull();
  });
});

describe('a club night', () => {
  it('drafts, publishes, starts the timer, rings the bell and drafts the next round without repeats', () => {
    const { club } = setup();
    addPlayers(club, 20);
    club.makeDraft();
    const draft1 = club.getState().draft!;
    expect(draft1.courts).toHaveLength(5);

    club.publish();
    let state = club.getState();
    expect(state.current?.number).toBe(1);
    expect(state.current?.courts).toHaveLength(5);
    expect(state.current?.courts[0]!.courtName).toBe('Court 1');
    expect(state.current?.startedAt).toBeNull();
    expect(state.current?.endsAt).toBeNull();
    expect(state.draft).not.toBeNull();

    const partners = (courts: { teams: string[][] }[]) =>
      courts.flatMap((c) => c.teams.map((t) => [...t].sort().join('+')));
    const round1 = new Set(partners(state.current!.courts));
    expect(partners(state.draft!.courts).filter((p) => round1.has(p))).toEqual([]);

    // Players take a few minutes to reach their courts; nothing rings meanwhile.
    const bell = vi.fn();
    club.onBell(bell);
    vi.advanceTimersByTime(30 * 60_000);
    expect(bell).not.toHaveBeenCalled();
    expect(club.getState().current?.endedAt).toBeNull();

    club.startRound();
    state = club.getState();
    expect(state.current?.startedAt).toBe(new Date(NIGHT.getTime() + 30 * 60_000).toISOString());
    expect(Date.parse(state.current!.endsAt!) - Date.parse(state.current!.startedAt!)).toBe(20 * 60_000);
    club.startRound(); // a second press changes nothing
    expect(club.getState().current?.startedAt).toBe(state.current?.startedAt);
    vi.advanceTimersByTime(20 * 60_000);
    expect(bell).toHaveBeenCalledOnce();
    state = club.getState();
    expect(state.current?.endedAt).not.toBeNull();
    expect(() => club.startRound()).toThrow(/no round/);

    club.publish();
    expect(club.getState().current?.number).toBe(2);
  });

  it('keeps the timer running when the app restarts mid-round', () => {
    const { club, repo } = setup();
    addPlayers(club, 8);
    club.makeDraft();
    club.publish();
    club.startRound();
    club.dispose();
    vi.advanceTimersByTime(5 * 60_000);
    const reopened = new ClubService(repo);
    const bell = vi.fn();
    reopened.onBell(bell);
    vi.advanceTimersByTime(15 * 60_000);
    expect(bell).toHaveBeenCalledOnce();
  });

  it('rings the bell when the organiser ends a round early', () => {
    const { club } = setup();
    addPlayers(club, 8);
    club.makeDraft();
    club.publish();
    club.startRound();
    const bell = vi.fn();
    club.onBell(bell);
    vi.advanceTimersByTime(5 * 60_000);
    club.endRound();
    expect(bell).toHaveBeenCalledOnce();
    expect(club.getState().current?.endedAt).toBe(new Date(NIGHT.getTime() + 5 * 60_000).toISOString());
    vi.advanceTimersByTime(20 * 60_000);
    expect(bell).toHaveBeenCalledOnce();
  });

  it("keeps the organiser's swaps when someone new checks in", () => {
    const { club } = setup();
    addPlayers(club, 16);
    club.makeDraft();
    const before = club.getState().draft!;
    const [a] = before.courts[0]!.teams[0];
    const [b] = before.courts[1]!.teams[0];
    club.swapPlayers(a!, b!);
    const edited = club.getState().draft!;
    expect(edited.swaps).toBe(1);
    expect(edited.editedCourts.sort()).toEqual([before.courts[0]!.courtId, before.courts[1]!.courtId].sort());
    const editedTeams = edited.courts.slice(0, 2).map((c) => c.teams.map((t) => [...t].sort()).sort());

    addPlayers(club, 4);
    const after = club.getState().draft!;
    expect(after.courts).toHaveLength(5);
    const kept = after.courts
      .filter((c) => edited.editedCourts.includes(c.courtId))
      .map((c) => c.teams.map((t) => [...t].sort()).sort());
    expect(kept).toEqual(editedTeams);
    expect(after.swaps).toBe(1);
  });

  it('redraws a court that loses a player, even if the organiser changed it', () => {
    const { club } = setup();
    addPlayers(club, 17);
    club.makeDraft();
    const draft = club.getState().draft!;
    const court = draft.courts[0]!;
    club.toggleCourtLock(court.courtId);
    expect(club.getState().draft!.lockedCourts).toEqual([court.courtId]);
    club.checkOut(court.teams[0][0]!);
    const after = club.getState().draft!;
    expect(after.lockedCourts).toEqual([]);
    expect(after.courts.flatMap((c) => c.teams.flat())).not.toContain(court.teams[0][0]);
  });

  it('moves a match to a free court, and keeps it there on redraw', () => {
    const { club } = setup();
    addPlayers(club, 4);
    club.makeDraft();
    const before = club.getState().draft!;
    expect(before.courts.map((c) => c.courtId)).toEqual(['court-1']);
    club.moveMatch('court-1', 'court-4');
    const moved = club.getState().draft!;
    expect(moved.courts.map((c) => c.courtId)).toEqual(['court-4']);
    expect(moved.courts[0]!.teams).toEqual(before.courts[0]!.teams);
    expect(moved.courts[0]!.courtName).toBe('Court 4');
    expect(moved.editedCourts).toEqual(['court-4']);
    club.makeDraft(true);
    expect(club.getState().draft!.courts.map((c) => c.courtId)).toEqual(['court-4']);
  });

  it('swaps two matches between courts, carrying the lock with the match', () => {
    const { club } = setup();
    addPlayers(club, 8);
    club.makeDraft();
    const [one, two] = club.getState().draft!.courts;
    club.toggleCourtLock(one!.courtId);
    club.moveMatch(one!.courtId, two!.courtId);
    const draft = club.getState().draft!;
    const on = (id: string) => draft.courts.find((c) => c.courtId === id)!;
    expect(on(two!.courtId).teams).toEqual(one!.teams);
    expect(on(one!.courtId).teams).toEqual(two!.teams);
    expect(draft.lockedCourts).toEqual([two!.courtId]);
    expect(on(two!.courtId).locked).toBe(true);
  });

  it('will not move a match to a court that is unavailable', () => {
    const { club } = setup();
    addPlayers(club, 4);
    club.makeDraft();
    club.setCourtAvailable('court-2', false);
    expect(() => club.moveMatch('court-1', 'court-2')).toThrow(/not available/);
  });

  it('lets an organiser add a player with a confirmed grade', () => {
    const { club } = setup();
    const p = club.addPlayer({ name: 'Ana Tui', selfRating: 'A', level: 9 }, false);
    expect(p.level).toBe(9);
    expect(p.provisional).toBe(false);
  });

  it('stops using a court the organiser marks unavailable', () => {
    const { club } = setup();
    addPlayers(club, 24);
    club.makeDraft();
    club.setCourtAvailable('court-3', false);
    const draft = club.getState().draft!;
    expect(draft.courts.map((c) => c.courtId)).not.toContain('court-3');
    expect(draft.sittingOut).toHaveLength(4);
  });

  it('remembers last week when drawing this week', () => {
    const { club, repo } = setup();
    const players = addPlayers(club, 8);
    club.makeDraft();
    club.publish();
    club.endSession();

    vi.setSystemTime(new Date(NIGHT.getTime() + 7 * 86_400_000));
    for (const p of players) club.checkIn(p.id);
    const session = club.getState().session!;
    const history = repo.history(session.id, session.date, 28);
    expect(history).toHaveLength(1);
    expect(history[0]!.thisSession).toBe(false);
    expect(history[0]!.daysAgo).toBe(7);
  });
});

describe("undo and locked pairs on the organiser's desk", () => {
  const nameOf = (club: ClubService, id: string) => club.getState().players.find((p) => p.id === id)!.name;
  const layout = (club: ClubService) => {
    const draft = club.getState().draft!;
    return { courts: draft.courts.map((c) => [c.courtId, c.teams]), sittingOut: draft.sittingOut };
  };
  const partnered = (club: ClubService, a: string, b: string) =>
    club.getState().draft!.courts.some((c) => c.teams.some((t) => t.includes(a) && t.includes(b)));

  it('takes back changes one at a time, newest first, and says what each was', () => {
    const { club } = setup();
    addPlayers(club, 16);
    club.makeDraft();
    const original = layout(club);
    const draft = club.getState().draft!;
    expect(draft.undo).toBeNull();
    const [one, two] = draft.courts;
    const a = one!.teams[0][0]!;
    const b = two!.teams[1][1]!;
    const free = club.getState().courts.find((c) => !draft.courts.some((d) => d.courtId === c.id))!;

    club.swapPlayers(a, b);
    club.toggleCourtLock(one!.courtId);
    club.moveMatch(one!.courtId, free.id);
    expect(club.getState().draft!.undo).toBe(`moved the match on ${one!.courtName} to ${free.name}`);
    expect(club.getState().draft!.swaps).toBe(2);

    expect(club.undo()).toBe(`moved the match on ${one!.courtName} to ${free.name}`);
    expect(club.undo()).toBe(`locked ${one!.courtName}`);
    expect(club.getState().draft!.lockedCourts).toEqual([]);
    expect(club.undo()).toBe(`swapped ${nameOf(club, a)} and ${nameOf(club, b)}`);
    expect(layout(club)).toEqual(original);
    expect(club.getState().draft!).toMatchObject({ swaps: 0, editedCourts: [], undo: null });
    expect(club.undo()).toBeNull();
  });

  it('brings back the draft after Start over or Redraw the rest', () => {
    const { club } = setup();
    addPlayers(club, 16);
    club.makeDraft();
    const [one, two] = club.getState().draft!.courts;
    club.swapPlayers(one!.teams[0][0]!, two!.teams[0][0]!);
    const edited = layout(club);

    club.makeDraft(false);
    expect(club.getState().draft!).toMatchObject({ swaps: 0, undo: 'started over' });
    expect(club.undo()).toBe('started over');
    expect(layout(club)).toEqual(edited);
    expect(club.getState().draft!.swaps).toBe(1);

    club.makeDraft(true);
    expect(club.getState().draft!.undo).toBe('redrew the rest');
    club.undo();
    expect(layout(club)).toEqual(edited);
  });

  it('forgets earlier drafts once someone checks in or the round is published', () => {
    const { club } = setup();
    addPlayers(club, 16);
    club.makeDraft();
    const [one, two] = club.getState().draft!.courts;
    club.swapPlayers(one!.teams[0][0]!, two!.teams[0][0]!);
    expect(club.getState().draft!.undo).not.toBeNull();
    addPlayers(club, 1);
    expect(club.getState().draft!.undo).toBeNull();
    expect(club.undo()).toBeNull();

    club.toggleCourtLock(one!.courtId);
    club.publish();
    expect(club.getState().draft!.undo).toBeNull();
  });

  it('keeps a locked pair together when the rest is redrawn, until Start over', () => {
    const { club } = setup();
    addPlayers(club, 16);
    club.makeDraft();
    const [a, b] = club.getState().draft!.courts[0]!.teams[0] as [string, string];
    club.togglePairLock(a, b);
    expect(club.getState().draft!).toMatchObject({ lockedPairs: [[a, b]], undo: `kept ${nameOf(club, a)} and ${nameOf(club, b)} together` });
    for (let i = 0; i < 5; i++) {
      club.makeDraft(true);
      expect(partnered(club, a, b)).toBe(true);
      expect(club.getState().draft!.lockedPairs).toEqual([[a, b]]);
      expect(club.getState().draft!.warnings.filter((w) => w.code === 'lock-ignored')).toEqual([]);
    }
    // A check-in redraws the rest too.
    addPlayers(club, 4);
    expect(partnered(club, a, b)).toBe(true);
    club.makeDraft(false);
    expect(club.getState().draft!.lockedPairs).toEqual([]);
  });

  it('unlocks a pair split by hand or by someone leaving, and only locks partners', () => {
    const { club } = setup();
    addPlayers(club, 16);
    club.makeDraft();
    const court = club.getState().draft!.courts[0]!;
    const [a, b] = court.teams[0] as [string, string];
    const [c] = court.teams[1];
    expect(() => club.togglePairLock(a, c!)).toThrow(/not partners/);

    club.togglePairLock(a, b);
    club.togglePairLock(a, b);
    expect(club.getState().draft!).toMatchObject({ lockedPairs: [], undo: `stopped keeping ${nameOf(club, a)} and ${nameOf(club, b)} together` });

    club.togglePairLock(a, b);
    club.swapPlayers(b, c!);
    expect(club.getState().draft!.lockedPairs).toEqual([]);
    club.undo();
    expect(club.getState().draft!.lockedPairs).toEqual([[a, b]]);

    club.checkOut(b);
    expect(club.getState().draft!.lockedPairs).toEqual([]);
  });

  it('leaves a locked pair alone when fixing their court', () => {
    const { club } = setup();
    addPlayers(club, 16);
    club.makeDraft();
    for (const court of club.getState().draft!.courts) {
      const [a, b] = court.teams[0] as [string, string];
      club.togglePairLock(a, b);
      const swap = club.fixCourt(court.courtId);
      if (swap) {
        expect(swap).not.toContain(a);
        expect(swap).not.toContain(b);
        expect(club.getState().draft!.undo).toMatch(new RegExp(`^fixed ${court.courtName} by swapping `));
      }
      expect(partnered(club, a, b)).toBe(true);
    }
  });
});

describe('organiser PIN', () => {
  it('lets anyone in until a PIN is set, then checks it', () => {
    const { club } = setup();
    expect(club.verifyPin('')).toBe(true);
    club.setOrganiserPin('4321');
    expect(club.getState().organiserPinSet).toBe(true);
    expect(club.verifyPin('1111')).toBe(false);
    expect(club.verifyPin('4321')).toBe(true);
    expect(() => club.setOrganiserPin('9999', 'wrong')).toThrow(/current PIN/);
    club.setOrganiserPin('9999', '4321');
    expect(club.verifyPin('9999')).toBe(true);
  });

  it('gives a recovery code with each PIN, which sets a new PIN once', () => {
    const { club } = setup();
    const code = club.setOrganiserPin('4321');
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(club.getState().organiserPinRecoverable).toBe(true);
    expect(() => club.recoverOrganiserPin('AAAA-AAAA-AAAA', '1357')).toThrow(/recovery code isn't right/);
    expect(club.verifyPin('4321')).toBe(true);

    // Typed loosely: lower case, spaces, no dashes.
    const next = club.recoverOrganiserPin(` ${code.replace(/-/g, ' ').toLowerCase()} `, '1357');
    expect(club.verifyPin('1357')).toBe(true);
    expect(club.verifyPin('4321')).toBe(false);
    expect(next).not.toBe(code);
    // The old code is spent; the new one works.
    expect(() => club.recoverOrganiserPin(code, '2468')).toThrow(/recovery code isn't right/);
    expect(() => club.recoverOrganiserPin(next, '12')).toThrow(/4 to 8 digits/);
    club.recoverOrganiserPin(next, '2468');
    expect(club.verifyPin('2468')).toBe(true);
  });

  it('clears the PIN with the reset file, once, and says so until a new PIN is set', () => {
    const { club } = setup();
    club.setOrganiserPin('4321');
    const dir = mkdtempSync(join(tmpdir(), 'acedraw-pin-'));
    expect(clearPinIfAsked(dir, () => club.clearOrganiserPin())).toBe(false);
    expect(club.verifyPin('0000')).toBe(false);

    // Made in File Explorer with extensions hidden, typed with ".txt": still found.
    writeFileSync(join(dir, 'Reset-Organiser-PIN.txt.txt'), '');
    expect(clearPinIfAsked(dir, () => club.clearOrganiserPin())).toBe(true);
    expect(readdirSync(dir)).toEqual([]);
    const state = club.getState();
    expect(state.organiserPinSet).toBe(false);
    expect(state.organiserPinRecoverable).toBe(false);
    expect(state.organiserPinCleared).not.toBeNull();
    expect(club.verifyPin('')).toBe(true);

    club.setOrganiserPin('8642');
    expect(club.getState().organiserPinCleared).toBeNull();
  });
});

describe('backups', () => {
  it('writes a complete copy of the database', () => {
    const { repo } = setup();
    const file = join(mkdtempSync(join(tmpdir(), 'acedraw-')), 'backup.db');
    repo.backupTo(file);
    expect(existsSync(file)).toBe(true);
    const copy = new ClubRepo(openDatabase(file));
    expect(copy.listCourts()).toHaveLength(6);
    copy.db.close();
  });
});

describe('club logo and colours', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

  it('stores a logo and gives it back as an image URL', () => {
    const { club } = setup();
    expect(club.getState().clubLogoVersion).toBeNull();
    club.setClubLogo('C:/club/logo.png', png);
    expect(club.getState().clubLogoVersion).not.toBeNull();
    expect(club.getClubLogo()).toMatch(/^data:image\/png;base64,/);
    club.clearClubLogo();
    expect(club.getClubLogo()).toBeNull();
  });

  it('only accepts real images', () => {
    expect(logoType('logo.png', png)).toBe('image/png');
    expect(logoType('logo.jpg', new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(logoType('logo.svg', new TextEncoder().encode('<?xml version="1.0"?><svg xmlns="x">'))).toBe('image/svg+xml');
    expect(logoType('logo.png', new TextEncoder().encode('not a png'))).toBeNull();
    expect(logoType('notes.txt', png)).toBeNull();
    const { club } = setup();
    expect(() => club.setClubLogo('logo.exe', png)).toThrow(/PNG, JPEG/);
    expect(() => club.setClubLogo('big.png', new Uint8Array(3 * 1024 * 1024).fill(0x89, 0, 1).fill(0x50, 1, 2).fill(0x4e, 2, 3).fill(0x47, 3, 4))).toThrow(/2 MB/);
  });

  it('switches colours', () => {
    const { club } = setup();
    expect(club.getState().theme).toBe('green');
    club.setTheme('navy');
    expect(club.getState().theme).toBe('navy');
  });
});

describe('rating review', () => {
  /** Eight B2 players; the first says "too easy" after each session. */
  function weeksOfTooEasy(club: ClubService, weeks: number) {
    const players = Array.from({ length: 8 }, (_, i) => club.addPlayer({ name: `Bee ${i + 1}`, selfRating: 'B' }, false));
    for (let week = 0; week < weeks; week++) {
      vi.setSystemTime(new Date(NIGHT.getTime() + week * 7 * 86_400_000));
      for (const p of players) club.checkIn(p.id);
      club.makeDraft();
      club.publish();
      club.startRound();
      vi.advanceTimersByTime(20 * 60_000);
      club.checkOut(players[0]!.id, 'too-easy');
      club.endSession();
    }
    return players;
  }

  it('suggests a grade after sessions of the same feedback, and applies it when approved', () => {
    const { club, repo } = setup();
    const [ann] = weeksOfTooEasy(club, 3);
    const [suggestion, ...others] = club.getState().suggestions;
    expect(others).toEqual([]);
    expect(suggestion).toMatchObject({ playerId: ann!.id, kind: 'raise', from: 5, to: 6 });
    expect(suggestion!.reasons[0]).toBe('Said "too easy" after 3 of their last 3 sessions');

    const updated = club.approveSuggestion(suggestion!.id);
    expect(updated.level).toBe(6);
    expect(updated.provisional).toBe(false);
    expect(club.getState().suggestions).toEqual([]);
    const change = repo.db.prepare('SELECT from_level, to_level, reason FROM grade_changes').get() as Record<string, unknown>;
    expect(change).toMatchObject({ from_level: 5, to_level: 6 });
    expect(change.reason).toMatch(/^Approved from review/);

    // The old sessions don't count against the new grade.
    expect(club.reviewRatings()).toBe(0);
  });

  it('stays quiet about a suggestion the organiser said no to', () => {
    const { club } = setup();
    weeksOfTooEasy(club, 3);
    const [suggestion] = club.getState().suggestions;
    club.dismissSuggestion(suggestion!.id);
    expect(club.reviewRatings()).toBe(0);
    expect(club.getState().suggestions).toEqual([]);
  });

  it('drops a suggestion when an organiser sets the grade by hand', () => {
    const { club } = setup();
    const [ann] = weeksOfTooEasy(club, 3);
    club.updatePlayer(ann!.id, { level: 7 });
    expect(club.getState().suggestions).toEqual([]);
  });

  it('refuses a suggestion that the grade has moved past', () => {
    const { club, repo } = setup();
    const [ann] = weeksOfTooEasy(club, 3);
    const [suggestion] = club.getState().suggestions;
    repo.updatePlayer(ann!.id, { level: 4 }, new Date().toISOString());
    expect(() => club.approveSuggestion(suggestion!.id)).toThrow(/grade has changed/);
    expect(club.getState().suggestions).toEqual([]);
  });

  it('catches up on the review when the app opens after a session', () => {
    const { club, repo } = setup();
    weeksOfTooEasy(club, 3);
    repo.db.exec(`DELETE FROM suggestions`);
    repo.setSetting('lastReviewAt', '');
    club.dispose();
    const reopened = new ClubService(repo);
    expect(reopened.getState().suggestions).toHaveLength(1);
  });
});

describe('draw rules', () => {
  it('keeps partners together and a player on their court, and today\'s rules end with the session', () => {
    const { club } = setup();
    const [a, b, c] = addPlayers(club, 16);
    const court3 = club.getState().courts[2]!.id;
    club.addRules([
      { kind: 'partners', players: [a!.id, b!.id], courtId: null, today: false },
      { kind: 'court', players: [c!.id], courtId: court3, today: true },
    ]);
    club.makeDraft(false);
    const draft = club.getState().draft!;
    const teamOf = (id: string) => draft.courts.flatMap((m) => m.teams).find((t) => t.includes(id));
    expect(teamOf(a!.id)).toContain(b!.id);
    expect(draft.courts.find((m) => m.courtId === court3)!.teams.flat()).toContain(c!.id);
    expect(club.getState().rules.map((r) => [r.kind, r.today])).toEqual([
      ['partners', false],
      ['court', true],
    ]);

    club.endSession();
    // The standing rule stays; today's court rule went with the session.
    expect(club.getState().rules.map((r) => r.kind)).toEqual(['partners']);
    club.removeRule(club.getState().rules[0]!.id);
    expect(club.getState().rules).toEqual([]);
  });

  it('refuses a rule with the wrong number of players or no court', () => {
    const { club } = setup();
    const [a] = addPlayers(club, 4);
    expect(() => club.addRules([{ kind: 'apart', players: [a!.id, a!.id], courtId: null, today: true }])).toThrow('two different players');
    expect(() => club.addRules([{ kind: 'court', players: [a!.id], courtId: null, today: true }])).toThrow('Choose a court');
    expect(club.getState().rules).toEqual([]);
  });

  it('keeps what a player says at check-out', () => {
    const { club, repo } = setup();
    const [a] = addPlayers(club, 4);
    club.checkOut(a!.id, 'just-right', '  More mixed please ');
    const row = repo['db'].prepare('SELECT comment FROM attendance WHERE player_id = ?').get(a!.id) as { comment: string };
    expect(row.comment).toBe('More mixed please');
  });
});

describe('players\' comments', () => {
  it('turns a comment asking for different games into a preference change to approve', async () => {
    const { club } = setup();
    const [a, b] = addPlayers(club, 4);
    club.checkOut(a!.id, 'just-right', 'More mixed doubles please');
    club.checkOut(b!.id, 'just-right', 'Great night, thanks');
    club.endSession();
    expect(club.getState().comments.map((c) => c.comment)).toEqual(['Great night, thanks', 'More mixed doubles please']);

    const read: string[] = [];
    const added = await club.readComments(async (comment) => {
      read.push(comment);
      return comment.includes('mixed') ? { doublesFormat: 'mixed' as const, singles: false } : {};
    });
    // singles was already false, so only the real change is suggested.
    expect(added).toBe(1);
    const [s] = club.getState().suggestions;
    expect(s).toMatchObject({ playerId: a!.id, kind: 'preferences', changes: { doublesFormat: 'mixed' } });
    expect(s!.reasons[0]).toContain('"More mixed doubles please"');

    // Read once only; a grade review afterwards leaves it alone.
    expect(await club.readComments(async () => ({ singles: true }))).toBe(0);
    club.reviewRatings();
    expect(club.getState().suggestions).toHaveLength(1);

    club.approveSuggestion(s!.id);
    expect(club.getState().players.find((p) => p.id === a!.id)!.preferences.doublesFormat).toBe('mixed');
    expect(read).toHaveLength(2);
  });

  it('leaves comments for later when the assistant cannot read them', async () => {
    const { club } = setup();
    const [a] = addPlayers(club, 4);
    club.checkOut(a!.id, undefined, 'Could I play singles?');
    await expect(
      club.readComments(async () => {
        throw new Error('The AI assistant is switched off');
      }),
    ).rejects.toThrow('switched off');
    expect(await club.readComments(async () => ({ singles: true }))).toBe(1);
  });
});

describe('a player at a glance', () => {
  it('counts their sessions, feedback, company and partners', () => {
    const { club } = setup();
    const players = addPlayers(club, 8);
    for (let night = 0; night < 2; night++) {
      if (night > 0) for (const p of players) club.checkIn(p.id);
      club.makeDraft(false);
      club.publish();
      club.startRound();
      club.checkOut(players[0]!.id, 'just-right', night === 1 ? 'Lovely games' : undefined);
      club.endSession();
    }
    const profile = club.playerProfile(players[0]!.id);
    expect(profile).toMatchObject({ sessionsHeld: 2, sessionsAttended: 2, feedback: { 'just-right': 2, 'too-easy': 0, 'too-hard': 0 } });
    expect(profile.usualDays).toEqual(['Tuesday']);
    expect(profile.lastSeen).toBe('2026-12-08');
    expect(profile.usualCompany).toBeGreaterThan(0);
    expect(profile.partners.reduce((n, p) => n + p.times, 0)).toBe(2);
    expect(profile.comments.map((c) => c.comment)).toEqual(['Lovely games']);
  });
});

describe('new players and changes for today', () => {
  it('starts a new player at the grade their answers give, for an organiser to confirm', () => {
    const { club } = setup();
    const answers = { often: 'weekly', competition: 'middle', rally: 'strong', lastCompeted: 'recent' } as const;
    const ann = club.addPlayer({ name: 'Ann Lee', selfRating: 'B', answers }, true);
    expect(ann).toMatchObject({ level: startingLevel(answers), provisional: true, startingAnswers: answers });
    expect(ann.level).toBe(7);
    expect(() => club.addPlayer({ name: 'Bo Ng', selfRating: 'B', answers: { ...answers, rally: 'brilliant' } as never }, true)).toThrow(/the questions/);
    // Without answers, the A, B or C still works.
    expect(club.addPlayer({ name: 'Cy Ra', selfRating: 'C' }, false)).toMatchObject({ level: 2, startingAnswers: null });
  });

  it('draws a player the way they asked for today, and goes back to their usual next session', () => {
    const { club, repo } = setup();
    // Six players: one doubles court, and singles for the other two if two are willing.
    const players = addPlayers(club, 6);
    players.forEach((p, i) => club.updatePlayer(p.id, { preferences: { singles: i < 2 } }));
    const ann = players[0]!.id;
    club.makeDraft();
    const singles = () => club.getState().draft!.courts.find((c) => c.kind === 'singles');
    expect(singles()!.teams.flat().sort()).toEqual([ann, players[1]!.id].sort());

    club.changeForToday(ann, { singles: false, gameStyle: 'social' });
    expect(club.getState().changesForToday).toEqual([{ playerId: ann, preferences: { singles: false, gameStyle: 'social' } }]);
    expect(singles()).toBeUndefined();
    expect(repo.getPlayer(ann)!.preferences).toMatchObject({ singles: true, gameStyle: 'either' });

    // Choosing what they usually want is no change at all.
    club.changeForToday(ann, { singles: true, gameStyle: 'either' });
    expect(club.getState().changesForToday).toEqual([]);
    expect(singles()).toBeDefined();

    club.changeForToday(ann, { singles: false });
    club.endSession();
    vi.setSystemTime(new Date('2026-12-15T18:00:00+13:00'));
    club.checkIn(ann);
    expect(club.getState().changesForToday).toEqual([]);
  });

  it('sits out two players with courts free until both say yes to singles for today', () => {
    const { club } = setup();
    // Early in the evening: an A1 and a C3, neither of whom has said yes to singles.
    const ann = club.addPlayer({ name: 'Ann Lee', selfRating: 'A', level: 9 }, true);
    const bob = club.addPlayer({ name: 'Bob Ng', selfRating: 'C', level: 1 }, true);
    club.makeDraft();
    expect(club.getState().draft).toMatchObject({ courts: [], sittingOut: expect.arrayContaining([ann.id, bob.id]) });

    // The organiser asks, and marks them on the desk: one isn't enough for singles.
    club.changeForToday(ann.id, { singles: true });
    expect(club.getState().draft!.courts).toEqual([]);
    club.changeForToday(bob.id, { singles: true });
    const draft = club.getState().draft!;
    expect(draft.sittingOut).toEqual([]);
    expect(draft.courts).toHaveLength(1);
    expect(draft.courts[0]).toMatchObject({ kind: 'singles' });
    expect(draft.courts[0]!.teams.flat().sort()).toEqual([ann.id, bob.id].sort());
  });

  it('keeps the games a player likes on their profile, and passes their note to the organisers', () => {
    const { club, repo } = setup();
    const [ann] = addPlayers(club, 1);
    club.saveLikes(ann!.id, { preferences: { gameStyle: 'social', singles: true }, gender: 'female', note: ' Back after a knee op ' });
    const saved = repo.getPlayer(ann!.id)!;
    expect(saved.preferences).toMatchObject({ gameStyle: 'social', singles: true });
    expect(saved.gender).toBe('female');
    expect(club.playerProfile(ann!.id).comments.map((c) => c.comment)).toEqual(['Back after a knee op']);
    // Rather not say clears it.
    club.saveLikes(ann!.id, { gender: null });
    expect(repo.getPlayer(ann!.id)!.gender).toBeUndefined();
    // Nothing else about a player can be changed from the check-in screen.
    expect(() => club.saveLikes(ann!.id, { preferences: { level: 9 } as never })).toThrow(/isn't something/);
    expect(() => club.saveLikes(ann!.id, { preferences: { gameStyle: 'wild' } as never })).toThrow(/isn't something/);
    expect(() => club.saveLikes(ann!.id, { gender: 'robot' as never })).toThrow(/isn't something/);
    expect(repo.getPlayer(ann!.id)!.level).toBe(saved.level);
  });

  it('only takes changes for today from someone checked in, and only things they can change', () => {
    const { club } = setup();
    const [ann, bob] = addPlayers(club, 2);
    club.checkOut(bob!.id);
    expect(() => club.changeForToday(bob!.id, { singles: true })).toThrow(/Check in first/);
    expect(() => club.changeForToday(ann!.id, { gameStyle: 'wild' } as never)).toThrow(/isn't something/);
    expect(() => club.changeForToday(ann!.id, { level: 9 } as never)).toThrow(/isn't something/);
    expect(club.getState().changesForToday).toEqual([]);
  });
});

describe('kinds of session', () => {
  /** Juniors, on now: today, from an hour ago to two hours from now. */
  function juniorsNow(club: ClubService) {
    const now = new Date();
    const hh = (h: number) => `${String(Math.min(23, Math.max(0, h))).padStart(2, '0')}:00`;
    return club.addSessionType({
      name: 'Juniors',
      roundMinutes: 15,
      who: 'juniors',
      courts: ['court-5', 'court-6'],
      times: [{ day: now.getDay(), from: hh(now.getHours() - 1), to: hh(now.getHours() + 2) }],
    });
  }

  it('starts with Scheduled Play, and files earlier sessions under it', () => {
    const repo = new ClubRepo(openDatabase(':memory:'));
    repo.db.prepare(`INSERT INTO sessions (id, date, started_at, ended_at) VALUES ('old', '2026-11-03', '2026-11-03T20:00:00Z', '2026-11-03T22:00:00Z')`).run();
    const club = new ClubService(repo);
    const state = club.getState();
    expect(state.sessionTypes.map((t) => [t.name, t.who, t.roundMinutes])).toEqual([['Scheduled Play', 'adults', 20]]);
    expect(state.sessionType.id).toBe('scheduled-play');
    expect(repo.db.prepare(`SELECT type_id FROM sessions WHERE id = 'old'`).get()).toEqual({ type_id: 'scheduled-play' });
  });

  it("picks the session whose usual time it is, with its courts and round length", () => {
    const { club } = setup();
    const juniors = juniorsNow(club);
    expect(club.getState().sessionType.id).toBe(juniors.id);
    const kid = club.addPlayer({ name: 'Kid One', selfRating: 'C', junior: true }, true);
    const state = club.getState();
    expect(kid.junior).toBe(true);
    expect(state.session?.typeId).toBe(juniors.id);
    expect(state.roundMinutes).toBe(15);
    expect(state.courts.filter((c) => c.available).map((c) => c.id)).toEqual(['court-5', 'court-6']);

    addPlayers(club, 3);
    club.makeDraft(false);
    club.publish();
    club.startRound();
    const round = club.getState().current!;
    expect(Date.parse(round.endsAt!) - Date.parse(round.startedAt!)).toBe(15 * 60_000);
  });

  it('uses the default when no usual time fits, and opens every court again', () => {
    const { club } = setup();
    const other = club.addSessionType({ name: 'Twilight', roundMinutes: 20, who: 'everyone', courts: [], times: [{ day: (new Date().getDay() + 3) % 7, from: '17:30', to: '19:30' }] });
    club.setCourtAvailable('court-2', false);
    addPlayers(club, 1);
    const state = club.getState();
    expect(state.sessionType.id).toBe('scheduled-play');
    expect(state.sessionType.id).not.toBe(other.id);
    expect(state.courts.every((c) => c.available)).toBe(true);
  });

  it("lets the organiser change today's session; courts follow it until the first round", () => {
    const { club } = setup();
    const juniors = club.addSessionType({ name: 'Juniors', roundMinutes: 15, who: 'juniors', courts: ['court-6'], times: [] });
    const players = addPlayers(club, 4);
    club.setSessionType(juniors.id);
    expect(club.getState().session?.typeId).toBe(juniors.id);
    expect(club.getState().courts.filter((c) => c.available).map((c) => c.id)).toEqual(['court-6']);

    club.makeDraft(false);
    club.publish();
    club.setSessionType('scheduled-play');
    expect(club.getState().roundMinutes).toBe(20);
    expect(club.getState().courts.filter((c) => c.available).map((c) => c.id)).toEqual(['court-6']);
    expect(players).toHaveLength(4);
  });

  it('remembers a session chosen before anyone checks in, for that session only', () => {
    const { club } = setup();
    const juniors = club.addSessionType({ name: 'Juniors', roundMinutes: 15, who: 'juniors', courts: [], times: [] });
    club.setSessionType(juniors.id);
    expect(club.getState().session).toBeNull();
    expect(club.getState().sessionType.id).toBe(juniors.id);
    const [p] = addPlayers(club, 1);
    expect(club.getState().session?.typeId).toBe(juniors.id);
    club.endSession();
    club.checkIn(p!.id);
    expect(club.getState().session?.typeId).toBe('scheduled-play');
  });

  it('refuses a session it could not run, and keeps at least one', () => {
    const { club } = setup();
    const base = { name: 'Juniors', roundMinutes: 15, who: 'juniors' as const, courts: [], times: [] };
    expect(() => club.addSessionType({ ...base, name: ' ' })).toThrow('name');
    expect(() => club.addSessionType({ ...base, name: 'scheduled play' })).toThrow('already');
    expect(() => club.addSessionType({ ...base, roundMinutes: 0 })).toThrow('1 to 120');
    expect(() => club.addSessionType({ ...base, courts: ['court-9'] })).toThrow('court');
    expect(() => club.addSessionType({ ...base, times: [{ day: 6, from: '11:00', to: '9:00' }] })).toThrow('finish after');
    expect(() => club.removeSessionType('scheduled-play')).toThrow('at least one');

    const juniors = club.addSessionType(base);
    club.makeDefaultSessionType(juniors.id);
    expect(club.getState().sessionTypes[0]!.id).toBe(juniors.id);
    club.removeSessionType('scheduled-play');
    expect(club.getState().sessionTypes.map((t) => t.name)).toEqual(['Juniors']);
  });
});

describe('feedback at any time', () => {
  it('keeps what a player tells the organisers, and the assistant reads it like a check-out comment', async () => {
    const { club } = setup();
    const [ann] = addPlayers(club, 1, false);
    club.leaveComment(ann!.id, '  No singles for me this month  ');
    expect(club.getState().comments).toEqual([{ playerId: ann!.id, date: '2026-12-08', feedback: null, comment: 'No singles for me this month' }]);
    expect(() => club.leaveComment(ann!.id, '   ')).toThrow('Write something');

    const read = vi.fn(async () => ({ singles: false, gameStyle: 'social' as const }));
    expect(await club.readComments(read)).toBe(1);
    expect(club.getState().suggestions[0]).toMatchObject({ kind: 'preferences', changes: { gameStyle: 'social' } });
    expect(await club.readComments(read)).toBe(0);
  });
});

describe('attendance report', () => {
  /** Tuesday mornings from 6 October 2026. */
  const tuesday = (week: number) => new Date(2026, 9, 6 + 7 * week, 10, 0);
  const date = (week: number) => {
    const d = tuesday(week);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  it('counts sessions, players and new players, and finds regulars who stopped coming', () => {
    const { club } = setup();
    vi.setSystemTime(tuesday(0));
    const [a, b, c, d, e, f] = ['Ann', 'Ben', 'Cat', 'Dan', 'Eve', 'Fay'].map((name) => club.addPlayer({ name, selfRating: 'B' }, false));
    for (let week = 0; week < 8; week++) {
      vi.setSystemTime(tuesday(week));
      const coming = [a, b, c];
      if (week < 5) coming.push(d);
      if (week === 7) coming.push(e);
      if (week === 0) coming.push(f);
      for (const p of coming) club.checkIn(p!.id);
      club.endSession();
    }

    const report = club.attendanceReport(date(0), date(7));
    expect(report.sessions.map((s) => [s.players, s.newPlayers])).toEqual([
      [5, 5],
      [4, 0],
      [4, 0],
      [4, 0],
      [4, 0],
      [3, 0],
      [3, 0],
      [4, 1],
    ]);
    expect(report.players.map((p) => [p.playerId, p.visits])).toEqual([
      [a!.id, 8],
      [b!.id, 8],
      [c!.id, 8],
      [d!.id, 5],
      [e!.id, 1],
      [f!.id, 1],
    ]);
    expect(report.missing).toEqual([{ playerId: d!.id, visits: 5, firstSeen: date(0), lastSeen: date(4) }]);

    // A shorter period: only the last four weeks, so only Eve is new; Dan is still missed.
    const recent = club.attendanceReport(date(4), date(7));
    expect(recent.sessions).toHaveLength(4);
    expect(recent.sessions.reduce((n, s) => n + s.newPlayers, 0)).toBe(1);
    expect(recent.missing.map((p) => p.playerId)).toEqual([d!.id]);
    expect(() => club.attendanceReport(date(7), date(0))).toThrow('before the end');

    // Dan turns up again: while that session is still going he is no longer missed.
    vi.setSystemTime(tuesday(8));
    club.checkIn(d!.id);
    expect(club.attendanceReport(date(1), date(8)).missing).toEqual([]);
  });

  it('saves the report as a spreadsheet', () => {
    const { club } = setup();
    vi.setSystemTime(tuesday(0));
    const tricky = club.addPlayer({ name: '=Smith, Jo', selfRating: 'A' }, true);
    club.checkOut(tricky.id, 'too-easy');
    club.endSession();
    const players = club.attendanceCsv('players', date(0), date(0));
    expect(players).toBe(`Player,Junior,Grade,Sessions,Out of,First came,Last came\r\n"'=Smith, Jo",,A2,1,1,${date(0)},${date(0)}\r\n`);
    const checkIns = club.attendanceCsv('check-ins', date(0), date(0)).split('\r\n');
    expect(checkIns[0]).toBe('Date,Day,Session,Player,Checked in,Checked out,Their games');
    expect(checkIns[1]).toBe(`${date(0)},Tuesday,Scheduled Play,"'=Smith, Jo",10:00,10:00,Too easy`);
  });
});

describe('draw report', () => {
  type Court = [PlayerId[], PlayerId[]];
  interface Round {
    published: string;
    courts: Court[];
    out?: PlayerId[];
    swaps?: number;
    /** When the bell ended the round. */
    bell?: string;
    /** The timer ran, but the organiser published the next draw before the bell. */
    early?: boolean;
  }
  const at = (date: string, time: string) => `${date}T${time}.000Z`;
  const plus20 = (date: string, time: string) => new Date(Date.parse(at(date, time)) + 20 * 60_000).toISOString();

  function history() {
    const { club, repo } = setup();
    const type = club.getState().sessionType.id;
    const courts = repo.listCourts().map((c) => c.id);
    const player = (name: string, level: number) => repo.addPlayer({ name, selfRating: 'B', level }, '2026-11-01T00:00:00.000Z').id;
    const night = (date: string, here: PlayerId[], rounds: Round[], feedback: Record<PlayerId, Feedback> = {}) => {
      const session = repo.startSession(date, at(date, '09:55:00'), type);
      for (const id of here) repo.checkIn(session.id, id, at(date, '09:55:00'));
      for (const r of rounds) {
        const timed = r.bell || r.early ? { startedAt: at(date, r.published), endsAt: r.bell ? at(date, r.bell) : plus20(date, r.published) } : {};
        const roundId = repo.publishRound(
          session.id,
          {
            courts: r.courts.map((teams, i) => ({ courtId: courts[i]!, kind: 'doubles' as const, teams })),
            sittingOut: r.out ?? [],
            engineDraft: {},
            swaps: r.swaps ?? 0,
            ...timed,
          },
          at(date, r.published),
        );
        if (r.bell) repo.endRound(roundId, at(date, r.bell));
      }
      for (const id of here) repo.checkOut(session.id, id, at(date, '12:00:00'), feedback[id]);
      repo.endSession(session.id, at(date, '12:00:00'));
    };
    return { club, repo, player, night };
  }

  it('times the bell to the next draw, and counts changes, repeat partners, unfair sit-outs and feedback', () => {
    const { club, player, night } = history();
    const [a, b, c, d, e] = ['Ann', 'Ben', 'Cat', 'Dan', 'Eve'].map((name) => player(name, 5)) as [string, string, string, string, string];
    // Three weeks before: Ann and Eve partner, too long ago to count as recent.
    night('2026-11-05', [a, b, c, d, e], [{ published: '10:00:00', courts: [[[a, e], [b, c]]], out: [d] }]);
    // Six days before: Cat and Dan partner.
    night('2026-11-20', [a, b, c, d, e], [{ published: '10:00:00', courts: [[[c, d], [b, e]]], out: [a] }]);
    night(
      '2026-11-26',
      [a, b, c, d, e],
      [
        // Cat and Dan again, from last week.
        { published: '10:00:00', bell: '10:20:00', courts: [[[a, b], [c, d]]], out: [e], swaps: 1 },
        // 90 seconds after the bell. Ann and Ben partner again.
        { published: '10:21:30', bell: '10:41:30', courts: [[[a, b], [c, e]]], out: [d] },
        // 3 minutes after the bell. Eve sits out again while Ann, Ben and Cat haven't sat out at all.
        { published: '10:44:30', early: true, courts: [[[a, c], [b, d]]], out: [e], swaps: 2 },
        // Published before the bell, so there's no bell to time from. Cat and Dan partner again.
        { published: '10:55:00', courts: [[[a, e], [c, d]]], out: [b] },
      ],
      { [a]: 'just-right', [b]: 'just-right', [c]: 'too-hard', [e]: 'too-easy' },
    );

    const report = club.drawReport('2026-11-05', '2026-11-30');
    expect(report.sessions.map((s) => s.date)).toEqual(['2026-11-05', '2026-11-20', '2026-11-26']);
    const night3 = report.sessions[2]!;
    expect(night3).toMatchObject({
      rounds: 4,
      bellToDraw: [90, 180],
      swaps: 3,
      partnerships: 8,
      repeatPartners: 2,
      recentRepeats: 1,
      sitOuts: 4,
      unfairSitOuts: 1,
      lopsidedCourts: 0,
      poorInARow: 0,
      feedback: { 'too-easy': 1, 'just-right': 2, 'too-hard': 1 },
    });
    // On its own, the night still knows who partnered the week before.
    expect(club.drawReport('2026-11-26', '2026-11-26').sessions).toEqual([night3]);
    expect(() => club.drawReport('2026-11-30', '2026-11-05')).toThrow('before the end');
  });

  it("judges lopsided games on that night's grades, and counts two in a row", () => {
    const { club, player, night } = history();
    const [a, b, c, d] = ['Ann', 'Ben', 'Cat', 'Dan'].map((name) => player(name, 5)) as [string, string, string, string];
    const [f, g] = ['Fay', 'Gus'].map((name) => player(name, 9)) as [string, string];
    const [h, i] = ['Hal', 'Ivy'].map((name) => player(name, 1)) as [string, string];
    night('2026-11-28', [a, b, c, d, f, g, h, i], [
      // Two strong players against two beginners.
      { published: '10:00:00', courts: [[[f, g], [h, i]], [[a, b], [c, d]]] },
      // Lopsided again for Fay, Gus and Hal on one court, and Ivy on the other.
      { published: '10:22:00', courts: [[[f, g], [h, a]], [[i, b], [c, d]]] },
      // Even, on the night: 9 + 1 against 9 + 1.
      { published: '10:44:00', courts: [[[f, h], [g, i]], [[a, b], [c, d]]] },
    ]);
    // Hal goes up to the middle of B afterwards. Fay and Hal against Gus and Ivy would now look lopsided.
    vi.setSystemTime(new Date('2026-12-01T09:00:00Z'));
    club.updatePlayer(h, { level: 5 });

    const [session] = club.drawReport('2026-11-28', '2026-11-28').sessions;
    expect(session).toMatchObject({ courts: 6, lopsidedCourts: 3, poorInARow: 4, bellToDraw: [] });
  });
});

describe('screens', () => {
  it('shows each board on one screen at a time, and remembers the outdoor style', () => {
    const { club } = setup();
    club.setScreenUse('1', 'inside');
    club.setScreenUse('2', 'inside');
    expect(club.screenUses()).toEqual({ '1': null, '2': 'inside' });
    club.setScreenUse('1', 'outdoor');
    expect(club.screenUses()).toEqual({ '1': 'outdoor', '2': 'inside' });
    expect(club.getState().outdoorStyle).toBe('light');
    club.setOutdoorStyle('dark');
    expect(club.getState().outdoorStyle).toBe('dark');
  });
});
