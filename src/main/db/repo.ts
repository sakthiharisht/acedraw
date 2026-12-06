import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CourtAssignment, CourtId, GameFeedback, PlayerPreferences, NightRecord, PairRequest, PastRound, PlayerId, RatingSuggestion, Teams } from '../../engine';
import {
  SELF_RATING_LEVEL,
  type DrawRule,
  type Feedback,
  type NewPlayer,
  type NewRule,
  type PlayerComment,
  type PlayerProfile,
  type PlayerChanges,
  type PublishedCourt,
  type PublishedRound,
  type RuleKind,
  type Session,
  type StoredCourt,
  type StoredPlayer,
  type Suggestion,
} from '../../shared/types';
import { transaction } from './database';

type Row = Record<string, unknown>;

/** All reads and writes of club data. Times are ISO strings; dates are local YYYY-MM-DD. */
export class ClubRepo {
  constructor(readonly db: DatabaseSync) {}

  // Players

  listPlayers(includeInactive = false): StoredPlayer[] {
    const rows = this.db
      .prepare(`SELECT * FROM players ${includeInactive ? '' : 'WHERE active = 1'} ORDER BY name COLLATE NOCASE`)
      .all() as Row[];
    return rows.map(toPlayer);
  }

  getPlayer(id: PlayerId): StoredPlayer | undefined {
    const row = this.db.prepare('SELECT * FROM players WHERE id = ?').get(id) as Row | undefined;
    return row ? toPlayer(row) : undefined;
  }

  addPlayer(input: NewPlayer, now: string): StoredPlayer {
    const name = input.name.trim();
    if (!name) throw new Error('A player needs a name');
    if (input.level !== undefined && !(input.level >= 1 && input.level <= 9)) throw new Error('Grades run from C3 to A1');
    const id = randomUUID();
    const prefs = input.preferences ?? {};
    this.db
      .prepare(
        `INSERT INTO players (id, name, level, provisional, gender, play_with_stronger, play_with_weaker,
           game_style, singles, doubles_format, wtn_doubles, notes, created_at, updated_at)
         VALUES (:id, :name, :level, :provisional, :gender, :stronger, :weaker, :style, :singles, :format, :wtn, :notes, :now, :now)`,
      )
      .run({
        id,
        name,
        level: input.level ?? SELF_RATING_LEVEL[input.selfRating],
        provisional: bit(input.level === undefined),
        gender: input.gender ?? null,
        stronger: bit(prefs.playWithStronger ?? true),
        weaker: bit(prefs.playWithWeaker ?? true),
        style: prefs.gameStyle ?? 'either',
        singles: bit(prefs.singles ?? false),
        format: prefs.doublesFormat ?? 'any',
        wtn: input.wtnDoubles ?? null,
        notes: input.notes?.trim() ?? '',
        now,
      });
    return this.getPlayer(id)!;
  }

  /** Updates a player. A grade change is recorded with the reason given. */
  updatePlayer(id: PlayerId, changes: PlayerChanges, now: string, reason = 'Changed by an organiser'): StoredPlayer {
    const current = this.getPlayer(id);
    if (!current) throw new Error(`No player ${id}`);
    if (changes.level !== undefined && changes.level !== current.level) {
      this.db
        .prepare('INSERT INTO grade_changes (player_id, from_level, to_level, reason, changed_at) VALUES (?, ?, ?, ?, ?)')
        .run(id, current.level, changes.level, reason, now);
    }
    const prefs = { ...current.preferences, ...changes.preferences };
    const next = { ...current, ...changes, preferences: prefs };
    const gender = 'gender' in changes ? (changes.gender ?? null) : (current.gender ?? null);
    if (!next.name.trim()) throw new Error('A player needs a name');
    this.db
      .prepare(
        `UPDATE players SET name = :name, level = :level, provisional = :provisional, gender = :gender,
           play_with_stronger = :stronger, play_with_weaker = :weaker, game_style = :style, singles = :singles,
           doubles_format = :format, wtn_doubles = :wtn, notes = :notes, active = :active, updated_at = :now
         WHERE id = :id`,
      )
      .run({
        id,
        name: next.name.trim(),
        level: next.level,
        provisional: bit(next.provisional),
        gender,
        stronger: bit(prefs.playWithStronger),
        weaker: bit(prefs.playWithWeaker),
        style: prefs.gameStyle,
        singles: bit(prefs.singles),
        format: prefs.doublesFormat,
        wtn: next.wtnDoubles,
        notes: next.notes,
        active: bit(next.active),
        now,
      });
    return this.getPlayer(id)!;
  }

  // Courts

  listCourts(): StoredCourt[] {
    const rows = this.db.prepare('SELECT * FROM courts ORDER BY sort_order').all() as Row[];
    return rows.map((r) => ({
      id: r.id as string,
      name: r.name as string,
      sortOrder: r.sort_order as number,
      available: r.available === 1,
    }));
  }

  /** Creates Court 1 to Court n the first time the app runs. */
  ensureCourts(count: number): void {
    const existing = this.db.prepare('SELECT COUNT(*) AS n FROM courts').get() as { n: number };
    if (existing.n > 0) return;
    const insert = this.db.prepare('INSERT INTO courts (id, name, sort_order) VALUES (?, ?, ?)');
    transaction(this.db, () => {
      for (let i = 1; i <= count; i++) insert.run(`court-${i}`, `Court ${i}`, i);
    });
  }

  setCourtAvailable(id: string, available: boolean): void {
    this.db.prepare('UPDATE courts SET available = ? WHERE id = ?').run(bit(available), id);
  }

  // Sessions and attendance

  /** The session still open, if any. */
  openSession(): Session | undefined {
    const row = this.db
      .prepare('SELECT * FROM sessions WHERE ended_at IS NULL ORDER BY started_at DESC LIMIT 1')
      .get() as Row | undefined;
    return row ? toSession(row) : undefined;
  }

  startSession(date: string, now: string): Session {
    const id = randomUUID();
    this.db.prepare('INSERT INTO sessions (id, date, started_at) VALUES (?, ?, ?)').run(id, date, now);
    return toSession(this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as Row);
  }

  /** Ends the session: everyone still here is checked out, and any round still running ends. */
  endSession(id: string, now: string): void {
    transaction(this.db, () => {
      this.db.prepare('UPDATE attendance SET checked_out_at = ? WHERE session_id = ? AND checked_out_at IS NULL').run(now, id);
      this.db.prepare('UPDATE rounds SET ended_at = ? WHERE session_id = ? AND ended_at IS NULL').run(now, id);
      this.db.prepare('UPDATE sessions SET ended_at = ? WHERE id = ?').run(now, id);
    });
  }

  checkIn(sessionId: string, playerId: PlayerId, now: string): void {
    this.db
      .prepare(
        `INSERT INTO attendance (session_id, player_id, checked_in_at) VALUES (?, ?, ?)
         ON CONFLICT (session_id, player_id) DO UPDATE SET checked_out_at = NULL`,
      )
      .run(sessionId, playerId, now);
  }

  checkOut(sessionId: string, playerId: PlayerId, now: string, feedback?: Feedback, comment?: string): void {
    this.db
      .prepare(
        `UPDATE attendance SET checked_out_at = ?, feedback = COALESCE(?, feedback), comment = COALESCE(?, comment)
         WHERE session_id = ? AND player_id = ?`,
      )
      .run(now, feedback ?? null, comment?.trim() || null, sessionId, playerId);
  }

  /**
   * Removes a check-in made by mistake. Changes nothing and returns false if
   * the player is already in a published round tonight.
   */
  removeCheckIn(sessionId: string, playerId: PlayerId): boolean {
    const used = this.db
      .prepare(
        `SELECT 1 FROM rounds r
         WHERE r.session_id = ?
           AND (EXISTS (SELECT 1 FROM matches m JOIN match_players mp ON mp.match_id = m.id
                        WHERE m.round_id = r.id AND mp.player_id = ?)
                OR EXISTS (SELECT 1 FROM sit_outs s WHERE s.round_id = r.id AND s.player_id = ?))
         LIMIT 1`,
      )
      .get(sessionId, playerId, playerId);
    if (used) return false;
    this.db.prepare('DELETE FROM attendance WHERE session_id = ? AND player_id = ?').run(sessionId, playerId);
    return true;
  }

  presentPlayerIds(sessionId: string): PlayerId[] {
    const rows = this.db
      .prepare('SELECT player_id FROM attendance WHERE session_id = ? AND checked_out_at IS NULL ORDER BY checked_in_at')
      .all(sessionId) as Row[];
    return rows.map((r) => r.player_id as string);
  }

  // Rounds

  publishRound(
    sessionId: string,
    round: {
      courts: Pick<CourtAssignment, 'courtId' | 'kind' | 'teams'>[];
      sittingOut: PlayerId[];
      engineDraft: unknown;
      swaps: number;
      /** Set for a round whose timer starts as it is published (past nights in test data). */
      startedAt?: string;
      endsAt?: string;
    },
    now: string,
  ): string {
    return transaction(this.db, () => {
      this.db.prepare('UPDATE rounds SET ended_at = ? WHERE session_id = ? AND ended_at IS NULL').run(now, sessionId);
      const last = this.db.prepare('SELECT MAX(number) AS n FROM rounds WHERE session_id = ?').get(sessionId) as {
        n: number | null;
      };
      const roundId = randomUUID();
      this.db
        .prepare(
          `INSERT INTO rounds (id, session_id, number, published_at, started_at, ends_at, engine_draft, swaps)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          roundId,
          sessionId,
          (last.n ?? 0) + 1,
          now,
          round.startedAt ?? null,
          round.endsAt ?? now,
          JSON.stringify(round.engineDraft),
          round.swaps,
        );
      const insertMatch = this.db.prepare('INSERT INTO matches (id, round_id, court_id, kind) VALUES (?, ?, ?, ?)');
      const insertPlayer = this.db.prepare('INSERT INTO match_players (match_id, player_id, team) VALUES (?, ?, ?)');
      for (const court of round.courts) {
        const matchId = randomUUID();
        insertMatch.run(matchId, roundId, court.courtId, court.kind);
        court.teams.forEach((team, t) => team.forEach((p) => insertPlayer.run(matchId, p, t)));
      }
      const insertSitOut = this.db.prepare('INSERT INTO sit_outs (round_id, player_id) VALUES (?, ?)');
      for (const p of round.sittingOut) insertSitOut.run(roundId, p);
      return roundId;
    });
  }

  /** Starts a published round's timer. Does nothing if it has started or ended. */
  startRound(roundId: string, startedAt: string, endsAt: string): void {
    this.db
      .prepare('UPDATE rounds SET started_at = ?, ends_at = ? WHERE id = ? AND started_at IS NULL AND ended_at IS NULL')
      .run(startedAt, endsAt, roundId);
  }

  endRound(roundId: string, now: string): void {
    this.db.prepare('UPDATE rounds SET ended_at = ? WHERE id = ? AND ended_at IS NULL').run(now, roundId);
  }

  /** The session's most recent round, with its courts in display order. */
  latestRound(sessionId: string): PublishedRound | undefined {
    const row = this.db
      .prepare('SELECT * FROM rounds WHERE session_id = ? ORDER BY number DESC LIMIT 1')
      .get(sessionId) as Row | undefined;
    if (!row) return undefined;
    const { matches, sitOuts } = this.roundDetails([row.id as string]);
    return {
      id: row.id as string,
      number: row.number as number,
      publishedAt: row.published_at as string,
      startedAt: (row.started_at as string | null) ?? null,
      endsAt: row.started_at ? (row.ends_at as string) : null,
      endedAt: (row.ended_at as string | null) ?? null,
      courts: matches.get(row.id as string) ?? [],
      sittingOut: sitOuts.get(row.id as string) ?? [],
    };
  }

  /** Sessions with their round count and attendance, newest first. */
  recentSessions(limit: number): (Session & { rounds: number; players: number })[] {
    const rows = this.db
      .prepare(
        `SELECT s.*, (SELECT COUNT(*) FROM rounds r WHERE r.session_id = s.id) AS rounds,
                (SELECT COUNT(*) FROM attendance a WHERE a.session_id = s.id) AS players
         FROM sessions s ORDER BY s.started_at DESC LIMIT ?`,
      )
      .all(limit) as Row[];
    return rows.map((r) => ({ ...toSession(r), rounds: r.rounds as number, players: r.players as number }));
  }

  /**
   * Match history for the engine: every round of the current session, plus
   * rounds from sessions in the last `lookbackDays` days.
   */
  history(currentSessionId: string | undefined, today: string, lookbackDays: number): PastRound[] {
    const since = addDays(today, -lookbackDays);
    const rows = this.db
      .prepare(
        `SELECT r.id, r.number, r.session_id, s.date FROM rounds r JOIN sessions s ON s.id = r.session_id
         WHERE s.id = ? OR s.date >= ? ORDER BY s.date, s.started_at, r.number`,
      )
      .all(currentSessionId ?? '', since) as Row[];
    const { matches, sitOuts } = this.roundDetails(rows.map((r) => r.id as string));
    return rows.map((r) => {
      const thisSession = r.session_id === currentSessionId;
      return {
        thisSession,
        daysAgo: thisSession ? 0 : Math.max(1, daysBetween(r.date as string, today)),
        roundNumber: r.number as number,
        matches: (matches.get(r.id as string) ?? []).map(({ courtId, teams }) => ({ courtId, teams })),
        sittingOut: sitOuts.get(r.id as string) ?? [],
      };
    });
  }

  private roundDetails(roundIds: string[]) {
    const matches = new Map<string, PublishedCourt[]>();
    const sitOuts = new Map<string, PlayerId[]>();
    if (roundIds.length === 0) return { matches, sitOuts };
    const ids = JSON.stringify(roundIds);
    const matchRows = this.db
      .prepare(
        `SELECT m.id, m.round_id, m.court_id, COALESCE(c.name, m.court_id) AS court_name, m.kind, mp.player_id, mp.team
         FROM matches m JOIN match_players mp ON mp.match_id = m.id
         LEFT JOIN courts c ON c.id = m.court_id
         WHERE m.round_id IN (SELECT value FROM json_each(?))
         ORDER BY c.sort_order, mp.team, mp.rowid`,
      )
      .all(ids) as Row[];
    const byMatch = new Map<string, PublishedCourt & { roundId: string }>();
    for (const r of matchRows) {
      let match = byMatch.get(r.id as string);
      if (!match) {
        match = {
          roundId: r.round_id as string,
          courtId: r.court_id as string,
          courtName: r.court_name as string,
          kind: r.kind as PublishedCourt['kind'],
          teams: [[], []],
        };
        byMatch.set(r.id as string, match);
      }
      match.teams[r.team as 0 | 1].push(r.player_id as string);
    }
    for (const { roundId, ...match } of byMatch.values()) {
      const list = matches.get(roundId) ?? [];
      list.push(match);
      matches.set(roundId, list);
    }
    const sitRows = this.db
      .prepare('SELECT round_id, player_id FROM sit_outs WHERE round_id IN (SELECT value FROM json_each(?))')
      .all(ids) as Row[];
    for (const r of sitRows) {
      const list = sitOuts.get(r.round_id as string) ?? [];
      list.push(r.player_id as string);
      sitOuts.set(r.round_id as string, list);
    }
    return { matches, sitOuts };
  }

  // Requests

  /** Standing requests plus this session's. */
  requests(sessionId: string | undefined): PairRequest[] {
    const rows = this.db
      .prepare('SELECT player_a, player_b, kind FROM requests WHERE session_id IS NULL OR session_id = ?')
      .all(sessionId ?? '') as Row[];
    return rows.map((r) => ({ players: [r.player_a as string, r.player_b as string], kind: r.kind as PairRequest['kind'] }));
  }

  /** Players kept on a court this session. */
  pins(sessionId: string | undefined): { playerId: PlayerId; courtId: CourtId }[] {
    const rows = this.db.prepare('SELECT player_id, court_id FROM court_pins WHERE session_id = ?').all(sessionId ?? '') as Row[];
    return rows.map((r) => ({ playerId: r.player_id as string, courtId: r.court_id as string }));
  }

  /** Every rule in force: standing pair rules, and this session's pair and court rules. */
  rules(sessionId: string | undefined): DrawRule[] {
    const pairs = this.db
      .prepare(
        `SELECT id, player_a, player_b, kind, session_id, note FROM requests
         WHERE session_id IS NULL OR session_id = ? ORDER BY created_at`,
      )
      .all(sessionId ?? '') as Row[];
    const pins = this.db
      .prepare('SELECT id, player_id, court_id, note FROM court_pins WHERE session_id = ? ORDER BY created_at')
      .all(sessionId ?? '') as Row[];
    return [
      ...pairs.map((r) => ({
        id: r.id as string,
        kind: r.kind as RuleKind,
        players: [r.player_a as string, r.player_b as string],
        courtId: null,
        today: r.session_id !== null,
        note: (r.note as string | null) ?? null,
      })),
      ...pins.map((r) => ({
        id: r.id as string,
        kind: 'court' as const,
        players: [r.player_id as string],
        courtId: r.court_id as string,
        today: true,
        note: (r.note as string | null) ?? null,
      })),
    ];
  }

  /** Adds a rule; court rules need a session. */
  addRule(rule: NewRule, sessionId: string | null, now: string): string {
    const id = randomUUID();
    if (rule.kind === 'court') {
      if (!sessionId || !rule.courtId) throw new Error('A court rule needs a session and a court');
      this.db
        .prepare('INSERT INTO court_pins (id, player_id, court_id, session_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, rule.players[0]!, rule.courtId, sessionId, rule.note ?? null, now);
    } else {
      this.db
        .prepare('INSERT INTO requests (id, player_a, player_b, kind, session_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, rule.players[0]!, rule.players[1]!, rule.kind, rule.today ? sessionId : null, rule.note ?? null, now);
    }
    return id;
  }

  /** Runs several changes as one: all of them or none. */
  transaction<T>(fn: () => T): T {
    return transaction(this.db, fn);
  }

  removeRule(id: string): boolean {
    const a = this.db.prepare('DELETE FROM requests WHERE id = ?').run(id).changes;
    const b = this.db.prepare('DELETE FROM court_pins WHERE id = ?').run(id).changes;
    return Number(a) + Number(b) > 0;
  }

  // Settings

  // Rating review

  /** Finished sessions that started at or after the given time, oldest first, as the rating review reads them. */
  nightsSince(since: string): NightRecord[] {
    const sessions = this.db
      .prepare('SELECT id, started_at FROM sessions WHERE ended_at IS NOT NULL AND started_at >= ? ORDER BY started_at')
      .all(since) as Row[];
    if (sessions.length === 0) return [];
    const ids = JSON.stringify(sessions.map((s) => s.id));
    const rounds = this.db
      .prepare('SELECT id, session_id, engine_draft FROM rounds WHERE session_id IN (SELECT value FROM json_each(?)) ORDER BY number')
      .all(ids) as Row[];
    const { matches } = this.roundDetails(rounds.map((r) => r.id as string));
    const feedback = this.db
      .prepare(
        'SELECT session_id, player_id, feedback FROM attendance WHERE feedback IS NOT NULL AND session_id IN (SELECT value FROM json_each(?))',
      )
      .all(ids) as Row[];

    return sessions.map((s) => ({
      startedAt: s.started_at as string,
      rounds: rounds
        .filter((r) => r.session_id === s.id)
        .map((r) => ({
          published: (matches.get(r.id as string) ?? []).map((m) => m.teams),
          drafted: draftedTeams(r.engine_draft as string),
        })),
      feedback: new Map(
        feedback.filter((f) => f.session_id === s.id).map((f) => [f.player_id as string, f.feedback as GameFeedback]),
      ),
    }));
  }

  /** The sessions a player came to since the given time, oldest first. */
  attendanceSince(playerId: PlayerId, since: string): { date: string; feedback: Feedback | null }[] {
    const rows = this.db
      .prepare(
        `SELECT s.date, a.feedback FROM attendance a JOIN sessions s ON s.id = a.session_id
         WHERE a.player_id = ? AND s.started_at >= ? AND s.ended_at IS NOT NULL ORDER BY s.started_at`,
      )
      .all(playerId, since) as Row[];
    return rows.map((r) => ({ date: r.date as string, feedback: (r.feedback as Feedback | null) ?? null }));
  }

  sessionsHeldSince(since: string): number {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE started_at >= ? AND ended_at IS NOT NULL').get(since) as { n: number };
    return Number(row.n);
  }

  lastSeen(playerId: PlayerId): string | null {
    const row = this.db
      .prepare('SELECT MAX(s.date) AS date FROM attendance a JOIN sessions s ON s.id = a.session_id WHERE a.player_id = ?')
      .get(playerId) as { date: string | null };
    return row.date ?? null;
  }

  gradeChanges(playerId: PlayerId, limit = 5): PlayerProfile['gradeChanges'] {
    const rows = this.db
      .prepare('SELECT from_level, to_level, reason, changed_at FROM grade_changes WHERE player_id = ? ORDER BY changed_at DESC, rowid DESC LIMIT ?')
      .all(playerId, limit) as Row[];
    return rows.map((r) => ({ from: Number(r.from_level), to: Number(r.to_level), reason: r.reason as string, changedAt: r.changed_at as string }));
  }

  /** When each player's grade last changed. */
  lastGradeChanges(): Map<PlayerId, string> {
    const rows = this.db.prepare('SELECT player_id, MAX(changed_at) AS at FROM grade_changes GROUP BY player_id').all() as Row[];
    return new Map(rows.map((r) => [r.player_id as string, r.at as string]));
  }

  /** When the most recent session ended, if any has. */
  lastSessionEndedAt(): string | undefined {
    const row = this.db.prepare('SELECT MAX(ended_at) AS at FROM sessions').get() as { at: string | null };
    return row.at ?? undefined;
  }

  openSuggestions(): Suggestion[] {
    const rows = this.db.prepare(`SELECT * FROM suggestions WHERE status = 'open' ORDER BY created_at, rowid`).all() as Row[];
    return rows.map(toSuggestion);
  }

  getSuggestion(id: string): (Suggestion & { status: string }) | undefined {
    const row = this.db.prepare('SELECT * FROM suggestions WHERE id = ?').get(id) as Row | undefined;
    return row ? { ...toSuggestion(row), status: row.status as string } : undefined;
  }

  /** Suggestions an organiser said no to since the given time. */
  dismissedSince(since: string): Pick<Suggestion, 'playerId' | 'kind' | 'to'>[] {
    const rows = this.db
      .prepare(`SELECT * FROM suggestions WHERE status = 'dismissed' AND resolved_at >= ?`)
      .all(since) as Row[];
    return rows.map(toSuggestion);
  }

  /**
   * Makes the open rating suggestions match the latest review: ones that still
   * hold keep their place in the list, new ones are added and the rest go.
   */
  replaceRatingSuggestions(fresh: RatingSuggestion[], now: string): void {
    transaction(this.db, () => {
      const open = (this.db.prepare(`SELECT * FROM suggestions WHERE status = 'open' AND source = 'history'`).all() as Row[]).map(toSuggestion);
      const keep = new Set<string>();
      const update = this.db.prepare('UPDATE suggestions SET reasons = ? WHERE id = ?');
      const insert = this.db.prepare(
        `INSERT INTO suggestions (id, player_id, kind, payload, reasons, source, created_at) VALUES (?, ?, ?, ?, ?, 'history', ?)`,
      );
      for (const s of fresh) {
        const same = open.find((o) => o.playerId === s.playerId && o.kind === s.kind && o.to === s.to);
        if (same) {
          update.run(JSON.stringify(s.reasons), same.id);
          keep.add(same.id);
        } else {
          const id = randomUUID();
          insert.run(id, s.playerId, s.kind, JSON.stringify({ from: s.from, to: s.to }), JSON.stringify(s.reasons), now);
          keep.add(id);
        }
      }
      const remove = this.db.prepare(`DELETE FROM suggestions WHERE id = ? AND status = 'open'`);
      for (const o of open) if (!keep.has(o.id)) remove.run(o.id);
    });
  }

  /** Drops a player's open grade suggestions, when an organiser changes their grade by hand. */
  dropOpenSuggestions(playerId: PlayerId): void {
    this.db.prepare(`DELETE FROM suggestions WHERE player_id = ? AND status = 'open' AND source = 'history'`).run(playerId);
  }

  /** A preference change the assistant read from a player's comment. */
  addPreferenceSuggestion(playerId: PlayerId, level: number, changes: Partial<PlayerPreferences>, reasons: string[], now: string): void {
    this.db
      .prepare(`INSERT INTO suggestions (id, player_id, kind, payload, reasons, source, created_at) VALUES (?, ?, 'preferences', ?, ?, 'comment', ?)`)
      .run(randomUUID(), playerId, JSON.stringify({ from: level, to: level, changes }), JSON.stringify(reasons), now);
  }

  /** Check-out comments since the given time, oldest first. */
  commentsSince(since: string): (PlayerComment & { checkedOutAt: string })[] {
    const rows = this.db
      .prepare(
        `SELECT a.player_id, a.feedback, a.comment, a.checked_out_at, s.date FROM attendance a JOIN sessions s ON s.id = a.session_id
         WHERE a.comment IS NOT NULL AND a.checked_out_at > ? ORDER BY a.checked_out_at`,
      )
      .all(since) as Row[];
    return rows.map((r) => ({
      playerId: r.player_id as string,
      date: r.date as string,
      feedback: (r.feedback as Feedback | null) ?? null,
      comment: r.comment as string,
      checkedOutAt: r.checked_out_at as string,
    }));
  }

  resolveSuggestion(id: string, status: 'approved' | 'dismissed', now: string): void {
    this.db.prepare(`UPDATE suggestions SET status = ?, resolved_at = ? WHERE id = ? AND status = 'open'`).run(status, now, id);
  }

  getSetting<T>(key: string, fallback: T): T {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as T) : fallback;
  }

  setSetting(key: string, value: unknown): void {
    this.db
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value));
  }

  /** Writes a complete, consistent copy of the database to another file. */
  backupTo(path: string): void {
    this.db.prepare('VACUUM INTO ?').run(path);
  }
}

function toPlayer(r: Row): StoredPlayer {
  return {
    id: r.id as string,
    name: r.name as string,
    level: r.level as number,
    provisional: r.provisional === 1,
    ...(r.gender ? { gender: r.gender as 'male' | 'female' } : {}),
    preferences: {
      playWithStronger: r.play_with_stronger === 1,
      playWithWeaker: r.play_with_weaker === 1,
      gameStyle: r.game_style as StoredPlayer['preferences']['gameStyle'],
      singles: r.singles === 1,
      doublesFormat: r.doubles_format as StoredPlayer['preferences']['doublesFormat'],
    },
    wtnDoubles: (r.wtn_doubles as number | null) ?? null,
    notes: r.notes as string,
    active: r.active === 1,
    createdAt: r.created_at as string,
  };
}

function toSuggestion(r: Row): Suggestion {
  const payload = JSON.parse(r.payload as string) as { from: number; to: number; changes?: Partial<PlayerPreferences> };
  return {
    id: r.id as string,
    playerId: r.player_id as string,
    kind: r.kind as Suggestion['kind'],
    from: payload.from,
    to: payload.to,
    ...(payload.changes ? { changes: payload.changes } : {}),
    reasons: JSON.parse(r.reasons as string) as string[],
    createdAt: r.created_at as string,
  };
}

/** The engine's first draw of a round, as saved at publish. */
function draftedTeams(json: string): Teams[] | null {
  try {
    const draft = JSON.parse(json) as { courts?: { teams?: Teams }[] };
    const teams = (draft.courts ?? []).map((c) => c.teams).filter((t): t is Teams => Array.isArray(t));
    return teams.length > 0 ? teams : null;
  } catch {
    return null;
  }
}

function toSession(r: Row): Session {
  return {
    id: r.id as string,
    date: r.date as string,
    startedAt: r.started_at as string,
    endedAt: (r.ended_at as string | null) ?? null,
  };
}

const bit = (value: boolean) => (value ? 1 : 0);

/** Days from one YYYY-MM-DD date to another. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
