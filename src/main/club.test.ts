import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClubService, logoType } from './club';
import { openDatabase } from './db/database';
import { ClubRepo } from './db/repo';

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
    repo.startSession('2026-12-01', '2026-12-01T05:00:00.000Z');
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
