import { createHash, randomBytes } from 'node:crypto';
import {
  DEFAULT_CONFIG,
  evaluateDraw,
  gradeOf,
  makeDraw,
  suggestFix,
  suggestRatings,
  swapInLayout,
  type CourtId,
  type DrawInput,
  type DrawLayout,
  type DrawResult,
  type PlayerId,
  type PlayerPreferences,
} from '../engine';
import type {
  AiStatus,
  AttendanceReport,
  BoardKind,
  ClubState,
  Draft,
  Feedback,
  NewPlayer,
  NewRule,
  OutdoorStyle,
  PlayerChanges,
  PlayerProfile,
  PublishedRound,
  ReportPlayer,
  SessionType,
  SessionTypeChanges,
  StoredPlayer,
  Theme,
} from '../shared/types';
import { makeClub } from '../sim/club';
import { defaultAiSettings, memoryGb, type AiSettings } from './ai/assistant';
import { addDays, type ClubRepo } from './db/repo';

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

/** Local calendar date, YYYY-MM-DD. */
export function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** How far back the rating review looks. */
const REVIEW_DAYS = 42;
/** How long a suggestion the organiser said no to stays quiet. */
const DISMISSED_DAYS = 28;
/** How far back the Review screen lists players' comments. */
const COMMENT_DAYS = 14;
const DAY_MS = 86_400_000;
/** A session's usual time counts from this long before it starts: people arrive early. */
const EARLY_MINUTES = 60;
/** In the attendance report, a regular has stopped coming after this many days away... */
const AWAY_DAYS = 21;
/** ...having come this many times in the eight weeks before. */
const REGULAR_VISITS = 3;
const REGULAR_DAYS = 56;

interface DraftState {
  /** The draft as it stands, with the organiser's changes. */
  result: DrawResult;
  /** The engine's last draw before any hand changes, kept to count swaps. */
  engine: DrawResult;
  locked: Set<CourtId>;
  edited: Set<CourtId>;
  swaps: number;
}

type Listener = () => void;

/**
 * Runs a club night: sessions, check-in and out, the organiser's draft,
 * publishing rounds and the round timer. The screens read getState() and
 * call these methods; listeners hear about every change and every bell.
 */
export class ClubService {
  private draft: DraftState | null = null;
  private seed = 1;
  private bellTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly changeListeners = new Set<Listener>();
  private readonly bellListeners = new Set<Listener>();
  private aiStatus: AiStatus;
  private readingComments = false;

  constructor(
    private readonly repo: ClubRepo,
    private readonly clock: Clock = systemClock,
  ) {
    repo.ensureCourts(6);
    repo.ensureSessionTypes(repo.getSetting('roundMinutes', 20));
    // A session left open from an earlier day is over.
    const open = repo.openSession();
    if (open && open.date !== this.today()) repo.endSession(open.id, this.iso());
    // Catch up on a review missed while the app was closed (or before it had reviews).
    const lastEnded = repo.lastSessionEndedAt();
    if (lastEnded && lastEnded > repo.getSetting('lastReviewAt', '')) this.reviewRatings();
    this.scheduleBell();
    const ai = this.aiSettings();
    this.aiStatus = { state: 'off', enabled: ai.enabled, model: ai.model, models: [], memoryGb: memoryGb(), pulling: null };
  }

  onChange(listener: Listener): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  onBell(listener: Listener): () => void {
    this.bellListeners.add(listener);
    return () => this.bellListeners.delete(listener);
  }

  dispose(): void {
    clearTimeout(this.bellTimer);
  }

  getState(): ClubState {
    const session = this.repo.openSession() ?? null;
    const courts = this.repo.listCourts();
    const sessionType = this.sessionType();
    return {
      clubName: this.repo.getSetting('clubName', 'Avonhead Tennis Club'),
      clubLogoVersion: this.repo.getSetting<StoredLogo | null>('clubLogo', null)?.version ?? null,
      theme: this.repo.getSetting<Theme>('theme', 'green'),
      session,
      players: this.repo.listPlayers(true),
      present: session ? this.repo.presentPlayerIds(session.id) : [],
      courts,
      current: session ? (this.repo.latestRound(session.id) ?? null) : null,
      draft: this.draft ? toDraft(this.draft) : null,
      sessionType,
      sessionTypes: this.repo.listSessionTypes(),
      roundMinutes: sessionType.roundMinutes,
      organiserPinSet: this.repo.getSetting<string | null>('organiserPin', null) !== null,
      suggestions: this.repo.openSuggestions(),
      rules: this.repo.rules(session?.id),
      comments: this.repo
        .commentsSince(new Date(this.clock.now().getTime() - COMMENT_DAYS * DAY_MS).toISOString())
        .reverse()
        .map(({ at: _, ...c }) => c),
      ai: this.aiStatus,
      outdoorStyle: this.repo.getSetting<OutdoorStyle>('outdoorStyle', 'light'),
    };
  }

  // Kinds of session

  /**
   * The kind of session on now: the open session's; otherwise the one an
   * organiser chose for today, or the one whose usual time it is, or the default.
   */
  sessionType(): SessionType {
    const types = this.repo.listSessionTypes();
    const open = this.repo.openSession();
    if (open) return this.repo.getSessionType(open.typeId) ?? types[0]!;
    const chosen = this.repo.getSetting<{ typeId: string; date: string } | null>('nextSessionType', null);
    const picked = chosen?.date === this.today() ? types.find((t) => t.id === chosen.typeId) : undefined;
    return picked ?? this.scheduledType(types);
  }

  /** Changes the kind of today's session, or of the next one if none is open. */
  setSessionType(typeId: string): void {
    const type = this.repo.listSessionTypes().find((t) => t.id === typeId);
    if (!type) throw new Error('That kind of session no longer exists');
    const open = this.repo.openSession();
    if (open && open.date === this.today()) {
      this.repo.setSessionType(open.id, typeId);
      // Courts follow the kind of session until the first round goes up; after that the organiser's choice stands.
      if (!this.repo.hasRounds(open.id)) this.useCourtsFor(type);
      this.refreshDraft();
    } else {
      this.repo.setSetting('nextSessionType', { typeId, date: this.today() });
    }
    this.changed();
  }

  addSessionType(input: Omit<SessionType, 'id'>): SessionType {
    const type = this.repo.addSessionType(this.checkSessionType(input));
    this.changed();
    return type;
  }

  updateSessionType(id: string, changes: SessionTypeChanges): SessionType {
    const current = this.repo.getSessionType(id);
    if (!current) throw new Error('That kind of session no longer exists');
    const { id: _, ...rest } = current;
    const type = this.repo.updateSessionType(id, this.checkSessionType({ ...rest, ...changes }, id));
    this.changed();
    return type;
  }

  removeSessionType(id: string): void {
    const types = this.repo.listSessionTypes();
    if (!types.some((t) => t.id === id)) return;
    if (types.length === 1) throw new Error('The club needs at least one kind of session');
    this.repo.removeSessionType(id);
    this.changed();
  }

  /** The default is used when no usual time fits. */
  makeDefaultSessionType(id: string): void {
    if (!this.repo.listSessionTypes().some((t) => t.id === id)) throw new Error('That kind of session no longer exists');
    this.repo.makeDefaultSessionType(id);
    this.changed();
  }

  private checkSessionType(input: Omit<SessionType, 'id'>, id?: string): Omit<SessionType, 'id'> {
    const name = input.name.trim();
    if (!name) throw new Error('Give the session a name');
    if (this.repo.listSessionTypes().some((t) => t.id !== id && t.name.toLowerCase() === name.toLowerCase())) {
      throw new Error(`There is already a session called ${name}`);
    }
    const minutes = Math.round(input.roundMinutes);
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 120) throw new Error('Rounds must be 1 to 120 minutes');
    if (!['everyone', 'adults', 'juniors'].includes(input.who)) throw new Error('Choose who the session is for');
    const courts = new Set(this.repo.listCourts().map((c) => c.id));
    if (input.courts.some((c) => !courts.has(c))) throw new Error('That court no longer exists');
    for (const t of input.times) {
      if (!Number.isInteger(t.day) || t.day < 0 || t.day > 6) throw new Error('Choose a day');
      const from = minutesOf(t.from);
      const to = minutesOf(t.to);
      if (from === null || to === null) throw new Error('Times look like 9:30 or 13:00');
      if (from >= to) throw new Error('A session must finish after it starts');
    }
    return { name, roundMinutes: minutes, who: input.who, courts: [...new Set(input.courts)], times: input.times };
  }

  /** The kind of session whose usual time it is now, or the default. */
  private scheduledType(types: SessionType[]): SessionType {
    const now = this.clock.now();
    const minutes = now.getHours() * 60 + now.getMinutes();
    const fits = types.find((t) =>
      t.times.some((time) => time.day === now.getDay() && minutes >= (minutesOf(time.from) ?? 0) - EARLY_MINUTES && minutes < (minutesOf(time.to) ?? 0)),
    );
    return fits ?? types[0]!;
  }

  /** Opens the courts a kind of session uses and closes the rest. */
  private useCourtsFor(type: SessionType): void {
    for (const court of this.repo.listCourts()) {
      this.repo.setCourtAvailable(court.id, type.courts.length === 0 || type.courts.includes(court.id));
    }
  }

  // Feedback any time

  /** Something a player tells the organisers on the feedback screen, at any time. */
  leaveComment(playerId: PlayerId, comment: string): void {
    const player = this.repo.getPlayer(playerId);
    if (!player?.active) throw new Error('That player is not on the club list');
    const text = comment.trim().slice(0, 500);
    if (!text) throw new Error('Write something first');
    this.repo.addComment(playerId, this.today(), text, this.iso());
    this.changed();
  }

  // Attendance

  /**
   * Who came and how often between two dates (YYYY-MM-DD, both included), for
   * one kind of session or all of them. Also finds regulars who have stopped
   * coming, as of the last date.
   */
  attendanceReport(from: string, to: string, typeId: string | null = null): AttendanceReport {
    if (!isDate(from) || !isDate(to) || from > to) throw new Error('Choose a start date before the end date');
    const sessions = this.repo.sessionsBetween(from, to, typeId);
    const seen = this.repo.firstAndLastSeen(typeId);
    const visits = new Map<PlayerId, number>();
    const report = sessions.map((s) => {
      let newPlayers = 0;
      for (const id of s.players) {
        if (!visits.has(id) && (seen.get(id)?.first ?? from) >= from) newPlayers++;
        visits.set(id, (visits.get(id) ?? 0) + 1);
      }
      return { id: s.id, date: s.date, typeId: s.typeId, players: s.players.length, newPlayers };
    });
    const toPlayer = (playerId: PlayerId, n: number): ReportPlayer => ({
      playerId,
      visits: n,
      firstSeen: seen.get(playerId)?.first ?? from,
      lastSeen: seen.get(playerId)?.last ?? to,
    });
    const byVisits = (a: ReportPlayer, b: ReportPlayer) => b.visits - a.visits || b.lastSeen.localeCompare(a.lastSeen);

    // Regulars who have stopped coming: judged on the weeks before the last date, whatever the period.
    const awayFrom = addDays(to, -(AWAY_DAYS - 1));
    const recent = this.repo.sessionsBetween(addDays(awayFrom, -REGULAR_DAYS), to, typeId);
    const before = new Map<PlayerId, number>();
    const cameLately = new Set<PlayerId>();
    for (const s of recent) {
      for (const id of s.players) {
        if (s.date >= awayFrom) cameLately.add(id);
        else before.set(id, (before.get(id) ?? 0) + 1);
      }
    }
    const active = new Set(this.repo.listPlayers().map((p) => p.id));
    // After a break (the club shut for a few weeks), nobody has stopped coming.
    const heldLately = recent.filter((s) => s.date >= awayFrom).length;
    const missing =
      heldLately < 2
        ? []
        : [...before]
            // Anyone here today, in a session not yet ended, has not stopped coming either.
            .filter(([id, n]) => n >= REGULAR_VISITS && !cameLately.has(id) && active.has(id) && (seen.get(id)?.last ?? '') < awayFrom)
            .map(([id, n]) => toPlayer(id, n))
            .sort(byVisits);

    return {
      from,
      to,
      typeId,
      sessions: report,
      players: [...visits].map(([id, n]) => toPlayer(id, n)).sort(byVisits),
      missing,
    };
  }

  /** The attendance report as a spreadsheet: every check-in, or each player's totals. */
  attendanceCsv(kind: 'check-ins' | 'players', from: string, to: string, typeId: string | null = null): string {
    if (kind === 'check-ins') {
      if (!isDate(from) || !isDate(to) || from > to) throw new Error('Choose a start date before the end date');
      const rows = this.repo.checkInsBetween(from, to, typeId).map((r) => [
        r.date,
        weekday(r.date),
        r.session,
        r.name,
        timeOfDay(r.checkedInAt),
        r.checkedOutAt ? timeOfDay(r.checkedOutAt) : '',
        r.feedback ? FEEDBACK_WORDS[r.feedback] : '',
      ]);
      return toCsv([['Date', 'Day', 'Session', 'Player', 'Checked in', 'Checked out', 'Their games'], ...rows]);
    }
    const report = this.attendanceReport(from, to, typeId);
    const players = new Map(this.repo.listPlayers(true).map((p) => [p.id, p]));
    const rows = report.players.map((r) => {
      const p = players.get(r.playerId);
      return [p?.name ?? '', p?.junior ? 'Yes' : '', p ? gradeOf(p.level) : '', String(r.visits), String(report.sessions.length), r.firstSeen, r.lastSeen];
    });
    return toCsv([['Player', 'Junior', 'Grade', 'Sessions', 'Out of', 'First came', 'Last came'], ...rows]);
  }

  // Screens

  outdoorStyle(): OutdoorStyle {
    return this.repo.getSetting<OutdoorStyle>('outdoorStyle', 'light');
  }

  setOutdoorStyle(style: OutdoorStyle): void {
    if (style !== 'light' && style !== 'dark') throw new Error('Unknown style');
    this.repo.setSetting('outdoorStyle', style);
    this.changed();
  }

  /** What each extra screen shows, by the screen's id, as the organiser set it. */
  screenUses(): Record<string, BoardKind | null> {
    return this.repo.getSetting<Record<string, BoardKind | null>>('screens', {});
  }

  setScreenUse(screenId: string, shows: BoardKind | null): void {
    if (shows !== null && shows !== 'inside' && shows !== 'outdoor') throw new Error('Unknown board');
    const uses = { ...this.screenUses() };
    // One screen for each board: choosing a board for this screen takes it off any other.
    if (shows) for (const [id, use] of Object.entries(uses)) if (use === shows && id !== screenId) uses[id] = null;
    uses[screenId] = shows;
    this.repo.setSetting('screens', uses);
  }

  // Draw rules

  /** Adds rules for the draw (partners, keep apart, keep on a court) and redraws around them. */
  addRules(rules: NewRule[]): void {
    const players = new Map(this.repo.listPlayers(true).map((p) => [p.id, p]));
    const courts = new Set(this.repo.listCourts().map((c) => c.id));
    for (const rule of rules) {
      const wanted = rule.kind === 'court' ? 1 : 2;
      const ids = [...new Set(rule.players)];
      if (ids.length !== wanted || ids.some((id) => !players.has(id))) {
        throw new Error(rule.kind === 'court' ? 'Choose one player for a court rule' : 'Choose two different players');
      }
      if (rule.kind === 'court' && (!rule.courtId || !courts.has(rule.courtId))) throw new Error('Choose a court');
    }
    const session = rules.some((r) => r.today || r.kind === 'court') ? this.ensureSession() : this.repo.openSession();
    this.repo.transaction(() => {
      for (const rule of rules) this.repo.addRule({ ...rule, today: rule.today || rule.kind === 'court' }, session?.id ?? null, this.iso());
    });
    this.refreshDraft();
    this.changed();
  }

  removeRule(id: string): void {
    this.repo.removeRule(id);
    this.refreshDraft();
    this.changed();
  }

  // AI assistant

  aiSettings(): AiSettings {
    return { ...defaultAiSettings(), ...this.repo.getSetting<Partial<AiSettings>>('ai', {}) };
  }

  setAiSettings(changes: Partial<AiSettings>): void {
    const next = { ...this.aiSettings(), ...changes };
    if (!next.model.trim()) throw new Error('Choose a model');
    this.repo.setSetting('ai', next);
    this.changed();
  }

  /** The assistant reports here so the screens know whether to offer it. */
  setAiStatus(status: AiStatus): void {
    this.aiStatus = status;
    this.changed();
  }

  // Players

  checkIn(playerId: PlayerId): void {
    const player = this.repo.getPlayer(playerId);
    if (!player || !player.active) throw new Error('That player is not on the club list');
    const session = this.ensureSession();
    this.repo.checkIn(session.id, playerId, this.iso());
    this.refreshDraft();
    this.changed();
  }

  checkOut(playerId: PlayerId, feedback?: Feedback, comment?: string): void {
    const session = this.repo.openSession();
    if (!session) return;
    this.repo.checkOut(session.id, playerId, this.iso(), feedback, comment?.slice(0, 500));
    this.refreshDraft();
    this.changed();
  }

  /**
   * Takes back a check-in tapped by mistake. Someone who has already been in
   * a round tonight is checked out instead, so the night's record stays true.
   */
  undoCheckIn(playerId: PlayerId): void {
    const session = this.repo.openSession();
    if (!session) return;
    if (!this.repo.removeCheckIn(session.id, playerId)) this.repo.checkOut(session.id, playerId, this.iso());
    this.refreshDraft();
    this.changed();
  }

  addPlayer(input: NewPlayer, checkIn: boolean): StoredPlayer {
    const player = this.repo.addPlayer(input, this.iso());
    if (checkIn) this.checkIn(player.id);
    else this.changed();
    return player;
  }

  updatePlayer(id: PlayerId, changes: PlayerChanges): StoredPlayer {
    const before = this.repo.getPlayer(id);
    const player = this.repo.updatePlayer(id, changes, this.iso());
    // A grade set by hand overrides whatever was waiting for review.
    if (before && player.level !== before.level) this.repo.dropOpenSuggestions(id);
    if (!player.active) {
      const session = this.repo.openSession();
      if (session) this.repo.checkOut(session.id, id, this.iso());
    }
    this.refreshDraft();
    this.changed();
    return player;
  }

  /** Adds made-up players for trying the app out. Only when the club list is empty. */
  addDemoPlayers(count = 40): number {
    if (this.repo.listPlayers(true).length > 0) throw new Error('Demo players can only be added to an empty club');
    for (const m of makeClub(count, Date.now() % 1000)) {
      const added = this.repo.addPlayer({ name: m.name, selfRating: 'B' }, this.iso());
      this.repo.updatePlayer(
        added.id,
        { level: m.level, provisional: false, gender: m.gender, preferences: m.preferences },
        this.iso(),
      );
    }
    this.changed();
    return count;
  }

  setCourtAvailable(courtId: CourtId, available: boolean): void {
    this.repo.setCourtAvailable(courtId, available);
    this.refreshDraft();
    this.changed();
  }

  // The draft

  /** Makes a fresh draft, keeping courts the organiser locked or changed by hand. */
  makeDraft(keepEdits = true): void {
    this.ensureSession();
    const input = this.drawInput();
    const keep = keepEdits && this.draft ? new Set([...this.draft.locked, ...this.draft.edited]) : new Set<CourtId>();
    const lockedCourts = (this.draft?.result.courts ?? [])
      .filter((c) => keep.has(c.courtId))
      .map((c) => ({ courtId: c.courtId, teams: c.teams }));
    this.seed += 1;
    const result = makeDraw({ ...input, locks: { ...input.locks, courts: lockedCourts }, seed: this.seed });

    // A kept court the engine couldn't keep (someone left, court closed) is no longer kept.
    const keptNow = new Set(result.courts.filter((c) => c.locked).map((c) => c.courtId));
    const locked = new Set([...(this.draft?.locked ?? [])].filter((id) => keepEdits && keptNow.has(id)));
    const edited = new Set([...(this.draft?.edited ?? [])].filter((id) => keepEdits && keptNow.has(id)));
    this.draft = {
      result: this.markLocks(result, locked),
      engine: result,
      locked,
      edited,
      swaps: keepEdits ? (this.draft?.swaps ?? 0) : 0,
    };
    this.changed();
  }

  /** Swaps two players in the draft: on courts, or between a court and sitting out. */
  swapPlayers(a: PlayerId, b: PlayerId): void {
    const draft = this.requireDraft();
    const input = this.drawInput();
    const layout = swapInLayout(toLayout(draft.result), a, b);
    for (const court of layout.courts) {
      if (court.teams.flat().some((id) => id === a || id === b)) draft.edited.add(court.courtId);
    }
    draft.result = this.markLocks(evaluateDraw(input, layout), draft.locked);
    draft.swaps += 1;
    this.changed();
  }

  /**
   * Moves the match on one court to another. If the other court has a match,
   * the two swap courts. Locks and hand edits move with the match.
   */
  moveMatch(from: CourtId, to: CourtId): void {
    if (from === to) return;
    const draft = this.requireDraft();
    const input = this.drawInput();
    if (!input.courts.some((c) => c.id === to)) throw new Error('That court is not available');
    const layout = toLayout(draft.result);
    const moving = layout.courts.find((c) => c.courtId === from);
    if (!moving) throw new Error('There is no match on that court');
    const other = layout.courts.find((c) => c.courtId === to);
    moving.courtId = to;
    if (other) other.courtId = from;
    for (const set of [draft.locked, draft.edited]) {
      const hadFrom = set.delete(from);
      const hadTo = set.delete(to);
      if (hadFrom) set.add(to);
      if (hadTo) set.add(from);
    }
    draft.edited.add(to);
    if (other) draft.edited.add(from);
    draft.result = this.markLocks(evaluateDraw(input, layout), draft.locked);
    draft.swaps += 1;
    this.changed();
  }

  toggleCourtLock(courtId: CourtId): void {
    const draft = this.requireDraft();
    if (draft.locked.has(courtId)) draft.locked.delete(courtId);
    else draft.locked.add(courtId);
    draft.result = this.markLocks(draft.result, draft.locked);
    this.changed();
  }

  /** Applies the best single swap for a court. Returns the players swapped, or null if nothing helps. */
  fixCourt(courtId: CourtId): [PlayerId, PlayerId] | null {
    const draft = this.requireDraft();
    const fix = suggestFix(this.drawInput(), toLayout(draft.result), courtId);
    if (!fix) return null;
    this.swapPlayers(fix.swap[0], fix.swap[1]);
    return fix.swap;
  }

  // Rounds

  /** Puts the draft on the board and starts the timer; the next draft starts straight away. */
  publish(): void {
    const draft = this.requireDraft();
    const session = this.ensureSession();
    if (draft.result.courts.length === 0) throw new Error('There is nobody to draw yet');
    this.repo.publishRound(
      session.id,
      {
        courts: draft.result.courts,
        sittingOut: draft.result.sittingOut,
        engineDraft: toLayout(draft.engine),
        swaps: draft.swaps,
      },
      this.iso(),
    );
    this.draft = null;
    this.scheduleBell();
    this.makeDraft(false);
  }

  /** Starts the timer on the round that's on the board, once everyone is on court. */
  startRound(): void {
    const round = this.currentRound();
    if (!round || round.endedAt) throw new Error('There is no round on the board to start');
    if (round.startedAt) return;
    const now = this.clock.now();
    const endsAt = new Date(now.getTime() + this.roundMinutes() * 60_000).toISOString();
    this.repo.startRound(round.id, now.toISOString(), endsAt);
    this.scheduleBell();
    this.changed();
  }

  /** Ends the round on court now and rings the bell. */
  endRound(): void {
    const round = this.currentRound();
    if (!round || round.endedAt) return;
    this.repo.endRound(round.id, this.iso());
    clearTimeout(this.bellTimer);
    this.ring();
  }

  /** Ends the night: everyone is checked out and the draft is cleared. */
  endSession(): void {
    const session = this.repo.openSession();
    if (!session) return;
    this.repo.endSession(session.id, this.iso());
    this.draft = null;
    clearTimeout(this.bellTimer);
    this.reviewRatings();
  }

  // Rating review

  /**
   * The after-session review: reads the last six weeks of feedback and the
   * organiser's changes, and suggests grade changes for an organiser to
   * approve. Returns how many suggestions are waiting.
   */
  reviewRatings(): number {
    const now = this.clock.now();
    const since = new Date(now.getTime() - REVIEW_DAYS * DAY_MS).toISOString();
    const dismissed = this.repo.dismissedSince(new Date(now.getTime() - DISMISSED_DAYS * DAY_MS).toISOString());
    const found = suggestRatings({
      players: this.repo.listPlayers().map((p) => ({ id: p.id, level: p.level, provisional: p.provisional })),
      nights: this.repo.nightsSince(since),
      lastChange: this.repo.lastGradeChanges(),
    }).filter((s) => !dismissed.some((d) => d.playerId === s.playerId && d.kind === s.kind && d.to === s.to));
    this.repo.replaceRatingSuggestions(found, now.toISOString());
    this.repo.setSetting('lastReviewAt', now.toISOString());
    this.changed();
    return found.length;
  }

  /**
   * Has the assistant read check-out comments it hasn't read yet, and turns
   * any that ask for different games into preference changes to approve.
   * Stops at the first comment it can't read (the assistant is off or busy)
   * and picks up from there next time.
   */
  async readComments(read: (comment: string, player: StoredPlayer) => Promise<Partial<PlayerPreferences>>): Promise<number> {
    if (this.readingComments) return 0;
    this.readingComments = true;
    let added = 0;
    try {
      for (const c of this.repo.commentsSince(this.repo.getSetting('commentsReadUntil', ''))) {
        const player = this.repo.getPlayer(c.playerId);
        if (player?.active) {
          const asked = await read(c.comment, player);
          const changes = Object.fromEntries(
            Object.entries(asked).filter(([key, value]) => value !== undefined && player.preferences[key as keyof PlayerPreferences] !== value),
          ) as Partial<PlayerPreferences>;
          if (Object.keys(changes).length > 0) {
            const day = new Date(`${c.date}T12:00:00`).toLocaleDateString('en-NZ', { weekday: 'short', day: 'numeric', month: 'short' });
            this.repo.addPreferenceSuggestion(player.id, player.level, changes, [`Said on ${day}: "${c.comment}"`], this.iso());
            added++;
          }
        }
        this.repo.setSetting('commentsReadUntil', c.at);
      }
    } finally {
      this.readingComments = false;
      if (added > 0) this.changed();
    }
    return added;
  }

  /** A player at a glance: how often they come, how their games feel, who they play with. */
  playerProfile(playerId: PlayerId): PlayerProfile {
    if (!this.repo.getPlayer(playerId)) throw new Error('That player is not on the club list');
    const since = new Date(this.clock.now().getTime() - REVIEW_DAYS * DAY_MS).toISOString();
    const attended = this.repo.attendanceSince(playerId, since);
    const feedback: Record<Feedback, number> = { 'too-easy': 0, 'just-right': 0, 'too-hard': 0 };
    for (const a of attended) if (a.feedback) feedback[a.feedback]++;

    const dayCounts = new Map<string, number>();
    for (const a of attended) {
      const day = new Date(`${a.date}T12:00:00`).toLocaleDateString('en-NZ', { weekday: 'long' });
      dayCounts.set(day, (dayCounts.get(day) ?? 0) + 1);
    }
    const usualDays = [...dayCounts]
      .filter(([, n]) => n >= 2 && n >= attended.length / 4)
      .sort((a, b) => b[1] - a[1])
      .map(([day]) => day);

    const levels = new Map(this.repo.listPlayers(true).map((p) => [p.id, p.level]));
    const partners = new Map<PlayerId, number>();
    let companyTotal = 0;
    let companyCount = 0;
    for (const night of this.repo.nightsSince(since)) {
      for (const round of night.rounds) {
        for (const teams of round.published) {
          const mine = teams.find((t) => t.includes(playerId));
          if (!mine) continue;
          for (const id of teams.flat()) {
            if (id === playerId) continue;
            companyTotal += levels.get(id) ?? 0;
            companyCount++;
          }
          for (const id of mine) if (id !== playerId) partners.set(id, (partners.get(id) ?? 0) + 1);
        }
      }
    }

    return {
      playerId,
      sessionsHeld: this.repo.sessionsHeldSince(since),
      sessionsAttended: attended.length,
      usualDays,
      lastSeen: this.repo.lastSeen(playerId),
      feedback,
      usualCompany: companyCount > 0 ? companyTotal / companyCount : null,
      partners: [...partners]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([id, times]) => ({ playerId: id, times })),
      gradeChanges: this.repo.gradeChanges(playerId),
      comments: this.repo
        .commentsSince(since)
        .filter((c) => c.playerId === playerId)
        .reverse()
        .slice(0, 3)
        .map(({ at: _, ...c }) => c),
    };
  }

  /** Applies a suggestion: the new grade, confirmed, or the new preferences. */
  approveSuggestion(id: string): StoredPlayer {
    const suggestion = this.repo.getSuggestion(id);
    if (!suggestion || suggestion.status !== 'open') throw new Error('That suggestion has already been dealt with');
    const player = this.repo.getPlayer(suggestion.playerId);
    if (!player) throw new Error('That player is no longer on the club list');
    if (suggestion.kind === 'preferences') {
      const updated = this.repo.updatePlayer(player.id, { preferences: suggestion.changes ?? {} }, this.iso());
      this.repo.resolveSuggestion(id, 'approved', this.iso());
      this.refreshDraft();
      this.changed();
      return updated;
    }
    if (player.level !== suggestion.from) {
      this.repo.resolveSuggestion(id, 'dismissed', this.iso());
      this.changed();
      throw new Error(`${player.name}'s grade has changed since this was suggested`);
    }
    const reason =
      suggestion.kind === 'confirm' ? 'Confirmed from check-out feedback' : `Approved from review: ${suggestion.reasons[0] ?? ''}`;
    const updated = this.repo.updatePlayer(player.id, { level: suggestion.to, provisional: false }, this.iso(), reason);
    this.repo.resolveSuggestion(id, 'approved', this.iso());
    this.refreshDraft();
    this.changed();
    return updated;
  }

  dismissSuggestion(id: string): void {
    this.repo.resolveSuggestion(id, 'dismissed', this.iso());
    this.changed();
  }

  setClubName(name: string): void {
    if (!name.trim()) throw new Error('The club needs a name');
    this.repo.setSetting('clubName', name.trim());
    this.changed();
  }

  /** Saves the club logo in the database, so it travels with backups. */
  setClubLogo(fileName: string, bytes: Uint8Array): void {
    const mime = logoType(fileName, bytes);
    if (!mime) throw new Error('The logo must be a PNG, JPEG, WebP or SVG image');
    if (bytes.length > MAX_LOGO_BYTES) throw new Error('The logo must be smaller than 2 MB');
    const logo: StoredLogo = { mime, data: Buffer.from(bytes).toString('base64'), version: this.clock.now().getTime() };
    this.repo.setSetting('clubLogo', logo);
    this.changed();
  }

  clearClubLogo(): void {
    this.repo.setSetting('clubLogo', null);
    this.changed();
  }

  /** The logo as a data: URL, or null. */
  getClubLogo(): string | null {
    const logo = this.repo.getSetting<StoredLogo | null>('clubLogo', null);
    return logo ? `data:${logo.mime};base64,${logo.data}` : null;
  }

  setTheme(theme: Theme): void {
    if (theme !== 'green' && theme !== 'navy') throw new Error('Unknown colours');
    this.repo.setSetting('theme', theme);
    this.changed();
  }


  // Organiser PIN

  setOrganiserPin(pin: string, currentPin?: string): void {
    if (this.hasPin() && !this.verifyPin(currentPin ?? '')) throw new Error('The current PIN is wrong');
    if (!/^\d{4,8}$/.test(pin)) throw new Error('A PIN is 4 to 8 digits');
    const salt = randomBytes(16).toString('hex');
    this.repo.setSetting('organiserPin', { salt, hash: hashPin(pin, salt) });
    this.changed();
  }

  /** True if the PIN matches, or if no PIN has been set yet. */
  verifyPin(pin: string): boolean {
    const stored = this.repo.getSetting<{ salt: string; hash: string } | null>('organiserPin', null);
    return stored === null || hashPin(pin, stored.salt) === stored.hash;
  }

  private hasPin(): boolean {
    return this.repo.getSetting('organiserPin', null) !== null;
  }

  // Internals

  private drawInput(): DrawInput {
    const session = this.repo.openSession();
    const present = new Set(session ? this.repo.presentPlayerIds(session.id) : []);
    return {
      players: this.repo.listPlayers().filter((p) => present.has(p.id)),
      courts: this.repo.listCourts().filter((c) => c.available).map((c) => ({ id: c.id, name: c.name })),
      history: this.repo.history(session?.id, this.today(), DEFAULT_CONFIG.lookbackDays),
      requests: this.repo.requests(session?.id),
      locks: { pins: this.repo.pins(session?.id) },
    };
  }

  /** Keeps the draft up to date when people come and go, without losing the organiser's changes. */
  private refreshDraft(): void {
    if (this.draft) this.makeDraft(true);
  }

  private ensureSession() {
    const open = this.repo.openSession();
    if (open && open.date === this.today()) return open;
    if (open) {
      this.repo.endSession(open.id, this.iso());
      this.draft = null;
    }
    const type = this.sessionType();
    this.repo.setSetting('nextSessionType', null);
    this.useCourtsFor(type);
    return this.repo.startSession(this.today(), this.iso(), type.id);
  }

  private currentRound(): PublishedRound | undefined {
    const session = this.repo.openSession();
    return session ? this.repo.latestRound(session.id) : undefined;
  }

  private scheduleBell(): void {
    clearTimeout(this.bellTimer);
    const round = this.currentRound();
    if (!round || round.endedAt || !round.endsAt) return;
    const endsAt = round.endsAt;
    const wait = Date.parse(endsAt) - this.clock.now().getTime();
    const timeUp = () => {
      this.repo.endRound(round.id, endsAt);
      this.ring();
    };
    if (wait <= 0) timeUp();
    else this.bellTimer = setTimeout(timeUp, wait);
  }

  private ring(): void {
    for (const listener of this.bellListeners) listener();
    this.changed();
  }

  private requireDraft(): DraftState {
    if (!this.draft) throw new Error('There is no draft yet: press Make draw first');
    return this.draft;
  }

  private markLocks(result: DrawResult, locked: Set<CourtId>): DrawResult {
    return { ...result, courts: result.courts.map((c) => ({ ...c, locked: locked.has(c.courtId) })) };
  }

  private roundMinutes(): number {
    return this.sessionType().roundMinutes;
  }

  private today(): string {
    return localDate(this.clock.now());
  }

  private iso(): string {
    return this.clock.now().toISOString();
  }

  private changed(): void {
    for (const listener of this.changeListeners) listener();
  }
}

interface StoredLogo {
  mime: string;
  data: string;
  version: number;
}

const MAX_LOGO_BYTES = 2 * 1024 * 1024;

/** The image type, checked against the file's contents, or null if it isn't a supported image. */
export function logoType(fileName: string, bytes: Uint8Array): string | null {
  const ext = fileName.toLowerCase().split('.').pop();
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (ext === 'png' && starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if ((ext === 'jpg' || ext === 'jpeg') && starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (ext === 'webp' && starts(0x52, 0x49, 0x46, 0x46) && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp';
  if (ext === 'svg' && /<svg[\s>]/i.test(Buffer.from(bytes.slice(0, 4096)).toString('utf8'))) return 'image/svg+xml';
  return null;
}

function toLayout(result: DrawResult): DrawLayout {
  return {
    courts: result.courts.map((c) => ({ courtId: c.courtId, teams: c.teams, locked: c.locked })),
    sittingOut: result.sittingOut,
  };
}

function toDraft(d: DraftState): Draft {
  return {
    courts: d.result.courts,
    sittingOut: d.result.sittingOut,
    unusedCourts: d.result.unusedCourts,
    warnings: d.result.warnings,
    lockedCourts: [...d.locked],
    editedCourts: [...d.edited],
    swaps: d.swaps,
  };
}

/** Minutes after midnight from "9:30" or "13:00", or null if it isn't a time. */
export function minutesOf(time: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!m) return null;
  const hours = Number(m[1]);
  const minutes = Number(m[2]);
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : null;
}

const isDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`));
const weekday = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString('en-NZ', { weekday: 'long' });
/** "14:05", in this PC's time zone. */
const timeOfDay = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const FEEDBACK_WORDS: Record<Feedback, string> = { 'too-easy': 'Too easy', 'just-right': 'Just right', 'too-hard': 'Too hard' };

/**
 * Rows as CSV for Excel. A cell that starts like a formula gets a leading
 * apostrophe, so a name typed as "=..." stays text in the spreadsheet.
 */
export function toCsv(rows: string[][]): string {
  const cell = (value: string) => {
    const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

function hashPin(pin: string, salt: string): string {
  return createHash('sha256').update(`${salt}:${pin}`).digest('hex');
}
