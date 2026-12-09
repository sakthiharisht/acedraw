import { createHash, randomBytes, randomInt } from 'node:crypto';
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
  CourtOneSide,
  CourtSurface,
  Draft,
  DrawReport,
  DrawSession,
  Feedback,
  NewPlayer,
  NewRule,
  OutdoorStyle,
  PlayerChanges,
  PlayerLikes,
  PlayerProfile,
  PublishedRound,
  ReportPlayer,
  SessionType,
  SessionTypeChanges,
  StoredPlayer,
  Theme,
} from '../shared/types';
import { tidyCode } from '../shared/signupCode';
import { COURT_SURFACES } from '../shared/types';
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
  /** Partners the organiser locked together: they stay partners when the rest is redrawn. */
  pairs: [PlayerId, PlayerId][];
  swaps: number;
}

/** How many of the organiser's changes Undo can take back. */
const UNDO_STEPS = 30;

/** In the draw report, a partnership from this many days before a session counts as a recent repeat. */
const RECENT_PARTNER_DAYS = 14;

/** What "Change for today" can set, and to what. */
const PREFERENCE_VALUES: { [K in keyof PlayerPreferences]: readonly PlayerPreferences[K][] } = {
  playWithStronger: [true, false],
  playWithWeaker: [true, false],
  gameStyle: ['competitive', 'social', 'either'],
  singles: [true, false],
  doublesFormat: ['any', 'mixed', 'same-gender'],
};

type Listener = () => void;

/**
 * Runs a club night: sessions, check-in and out, the organiser's draft,
 * publishing rounds and the round timer. The screens read getState() and
 * call these methods; listeners hear about every change and every bell.
 */
export class ClubService {
  private draft: DraftState | null = null;
  /** The draft before each of the organiser's changes, newest last, with what the change was. */
  private undoStack: { draft: DraftState; change: string }[] = [];
  /** When the organiser last changed the draft by hand. Not kept: it only matters tonight. */
  private draftChangedAt: string | null = null;
  private seed = 1;
  private bellTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly changeListeners = new Set<Listener>();
  private readonly bellListeners = new Set<Listener>();
  private aiStatus: AiStatus;
  private voiceTyping = false;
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
      clubName: this.clubName(),
      clubLogoVersion: this.repo.getSetting<StoredLogo | null>('clubLogo', null)?.version ?? null,
      theme: this.repo.getSetting<Theme>('theme', 'green'),
      session,
      players: this.repo.listPlayers(true),
      present: session ? this.repo.presentPlayerIds(session.id) : [],
      courts,
      current: session ? (this.repo.latestRound(session.id) ?? null) : null,
      draft: this.draft ? toDraft(this.draft, this.undoStack.at(-1)?.change ?? null) : null,
      draftChangedAt: this.draftChangedAt,
      changesForToday: session ? [...this.repo.dayPreferences(session.id)].map(([playerId, preferences]) => ({ playerId, preferences })) : [],
      sessionType,
      sessionTypes: this.repo.listSessionTypes(),
      roundMinutes: sessionType.roundMinutes,
      organiserPinSet: this.repo.getSetting<string | null>('organiserPin', null) !== null,
      organiserPinRecoverable: this.repo.getSetting<StoredSecret | null>('organiserPinRecovery', null) !== null,
      organiserPinCleared: this.repo.getSetting<string | null>('organiserPinCleared', null),
      suggestions: this.repo.openSuggestions(),
      rules: this.repo.rules(session?.id),
      comments: this.repo
        .commentsSince(new Date(this.clock.now().getTime() - COMMENT_DAYS * DAY_MS).toISOString())
        .reverse()
        .map(({ at: _, ...c }) => c),
      ai: this.aiStatus,
      voiceTyping: this.voiceTyping,
      outdoorStyle: this.repo.getSetting<OutdoorStyle>('outdoorStyle', 'light'),
      courtOneSide: this.repo.getSetting<CourtOneSide>('courtOneSide', 'right'),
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
    // Ties go A to Z, so the list doesn't shuffle between visits.
    const names = new Map(this.repo.listPlayers(true).map((p) => [p.id, p.name]));
    const byName = (a: ReportPlayer, b: ReportPlayer) =>
      (names.get(a.playerId) ?? '').localeCompare(names.get(b.playerId) ?? '', 'en-NZ', { sensitivity: 'base' });
    const byVisits = (a: ReportPlayer, b: ReportPlayer) => b.visits - a.visits || b.lastSeen.localeCompare(a.lastSeen) || byName(a, b);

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
  /**
   * How the draws went between two dates (YYYY-MM-DD, both included), for one
   * kind of session or all of them, against the targets in the brief: time
   * from the bell to the next draw, changes by hand, repeat partners, fair
   * sit-outs, lopsided games and how players said their games were.
   */
  drawReport(from: string, to: string, typeId: string | null = null): DrawReport {
    if (!isDate(from) || !isDate(to) || from > to) throw new Error('Choose a start date before the end date');
    const sessions = this.repo.sessionsBetween(from, to, typeId);
    const wanted = new Set(sessions.map((s) => s.id));
    const feedback = this.repo.feedbackBetween(from, to);
    // Each player's grade on the night: the grade before the first change made after it, or today's.
    const levels = new Map(this.repo.listPlayers(true).map((p) => [p.id, p.level]));
    const changes = this.repo.gradeHistory();
    const levelAt = (id: PlayerId, at: string) => changes.get(id)?.find((c) => c.changedAt > at)?.fromLevel ?? levels.get(id) ?? 0;
    const strength = (team: PlayerId[], at: string) => team.reduce((sum, id) => sum + levelAt(id, at), 0);

    // Earlier sessions of any kind count for recent repeats, so read from two weeks before.
    const bySession = new Map<string, ReturnType<ClubRepo['roundsBetween']>>();
    for (const round of this.repo.roundsBetween(addDays(from, -RECENT_PARTNER_DAYS), to)) {
      bySession.set(round.sessionId, [...(bySession.get(round.sessionId) ?? []), round]);
    }

    const results = new Map<string, DrawSession>();
    const lastPartnered = new Map<string, string>();
    for (const [sessionId, rounds] of bySession) {
      const date = rounds[0]!.date;
      const r: DrawSession = { ...blankDrawSession(sessionId, date, ''), rounds: rounds.length };
      const partnered = new Set<string>();
      const sitOuts = new Map<PlayerId, number>();
      const lopsidedLast = new Map<PlayerId, boolean>();
      let hereThroughout: Set<PlayerId> | null = null;

      rounds.forEach((round, i) => {
        const previous = rounds[i - 1];
        // A bell rang (the timer ran and ended) before this draw went up; publishing early ends a round at that same moment.
        if (previous?.startedAt && previous.endedAt && previous.endedAt !== round.publishedAt) {
          r.bellToDraw.push(Math.max(0, Math.round((Date.parse(round.publishedAt) - Date.parse(previous.endedAt)) / 1000)));
        }
        r.swaps += round.swaps;

        const playing = round.courts.flatMap((c) => c.teams.flat());
        const here = new Set([...playing, ...round.sittingOut]);
        hereThroughout = hereThroughout === null ? here : new Set([...hereThroughout].filter((id) => here.has(id)));
        for (const id of round.sittingOut) {
          const before = sitOuts.get(id) ?? 0;
          const someoneOwed = playing.some((other) => (sitOuts.get(other) ?? 0) === 0 && hereThroughout!.has(other));
          if (before >= 1 && someoneOwed) r.unfairSitOuts++;
        }
        for (const id of round.sittingOut) sitOuts.set(id, (sitOuts.get(id) ?? 0) + 1);
        r.sitOuts += round.sittingOut.length;

        for (const court of round.courts) {
          r.courts++;
          const lopsided = Math.abs(strength(court.teams[0], round.publishedAt) - strength(court.teams[1], round.publishedAt)) >= DEFAULT_CONFIG.teamGapRed;
          if (lopsided) r.lopsidedCourts++;
          for (const id of court.teams.flat()) {
            if (lopsided && lopsidedLast.get(id)) r.poorInARow++;
            lopsidedLast.set(id, lopsided);
          }
          if (court.kind !== 'doubles') continue;
          for (const team of court.teams) {
            const key = [...team].sort().join('+');
            r.partnerships++;
            if (partnered.has(key)) r.repeatPartners++;
            else if ((lastPartnered.get(key) ?? '') >= addDays(date, -RECENT_PARTNER_DAYS)) r.recentRepeats++;
            partnered.add(key);
          }
        }
      });
      for (const key of partnered) lastPartnered.set(key, date);
      if (wanted.has(sessionId)) results.set(sessionId, r);
    }

    return {
      from,
      to,
      typeId,
      sessions: sessions.map((s) => ({
        ...(results.get(s.id) ?? blankDrawSession(s.id, s.date, s.typeId)),
        typeId: s.typeId,
        feedback: feedback.get(s.id) ?? { 'too-easy': 0, 'just-right': 0, 'too-hard': 0 },
      })),
    };
  }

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

  /** Which end of the outdoor map court 1 is at. At Avonhead it's on the right: the courts run 6 to 1. */
  setCourtOneSide(side: CourtOneSide): void {
    if (side !== 'left' && side !== 'right') throw new Error('Court 1 is on the left or the right');
    this.repo.setSetting('courtOneSide', side);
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

  clubName(): string {
    return this.repo.getSetting('clubName', 'Avonhead Tennis Club');
  }

  /** Whether voice typing is installed, so the screens know whether to offer it. */
  setVoiceTyping(ready: boolean): void {
    this.voiceTyping = ready;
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

  /**
   * "Change for today": what a player who is here wants different this
   * session, such as relaxed games or no singles. Their profile stays as it
   * is, and null goes back to it.
   */
  changeForToday(playerId: PlayerId, preferences: Partial<PlayerPreferences> | null): void {
    const player = this.repo.getPlayer(playerId);
    const session = this.repo.openSession();
    if (!player || !session || !this.repo.presentPlayerIds(session.id).includes(playerId)) {
      throw new Error('Check in first, then change what you want for today');
    }
    const different: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(preferences ?? {})) {
      const allowed = PREFERENCE_VALUES[key as keyof PlayerPreferences] as readonly unknown[] | undefined;
      if (!allowed?.includes(value)) throw new Error("That isn't something you can change for today");
      if (player.preferences[key as keyof PlayerPreferences] !== value) different[key] = value;
    }
    this.repo.setDayPreferences(session.id, playerId, different as Partial<PlayerPreferences>, this.iso());
    this.refreshDraft();
    this.changed();
  }

  /**
   * The games a player likes, which they can tell the club from the check-in
   * screen at any time: kept on their profile for every session. Only these
   * can be changed there; a note goes to the organisers as a comment.
   */
  saveLikes(playerId: PlayerId, likes: PlayerLikes): void {
    const player = this.repo.getPlayer(playerId);
    if (!player?.active) throw new Error('That player is not on the club list');
    const preferences: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(likes.preferences ?? {})) {
      const allowed = PREFERENCE_VALUES[key as keyof PlayerPreferences] as readonly unknown[] | undefined;
      if (!allowed?.includes(value)) throw new Error("That isn't something you can change here");
      preferences[key] = value;
    }
    if (likes.gender !== undefined && likes.gender !== null && likes.gender !== 'female' && likes.gender !== 'male') {
      throw new Error("That isn't something you can change here");
    }
    this.repo.updatePlayer(
      playerId,
      { preferences: preferences as Partial<PlayerPreferences>, ...(likes.gender !== undefined ? { gender: likes.gender } : {}) },
      this.iso(),
    );
    const note = likes.note?.trim().slice(0, 500);
    if (note) this.repo.addComment(playerId, this.today(), note, this.iso());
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

  /** What a court is made of, so the boards draw it right. */
  setCourtSurface(courtId: CourtId, surface: CourtSurface): void {
    if (!COURT_SURFACES.includes(surface)) throw new Error('A court is synthetic or hard');
    if (!this.repo.listCourts().some((c) => c.id === courtId)) throw new Error("That court isn't on the list");
    this.repo.setCourtSurface(courtId, surface);
    this.changed();
  }

  // The draft

  /**
   * Makes a fresh draft. Redrawing (keepEdits) keeps the courts the organiser
   * locked or changed by hand and the pairs they locked together; starting
   * over keeps nothing. Either can be undone.
   */
  makeDraft(keepEdits = true): void {
    this.ensureSession();
    const before = this.draft;
    this.draw(keepEdits);
    if (before) this.remember(before, keepEdits ? 'redrew the rest' : 'started over');
    this.changed();
  }

  /** Swaps two players in the draft: on courts, or between a court and sitting out. */
  swapPlayers(a: PlayerId, b: PlayerId): void {
    this.edit(`swapped ${this.nameOf(a)} and ${this.nameOf(b)}`, (draft) => this.swapIn(draft, a, b));
  }

  /**
   * Moves the match on one court to another. If the other court has a match,
   * the two swap courts. Locks and hand edits move with the match.
   */
  moveMatch(from: CourtId, to: CourtId): void {
    if (from === to) return;
    const input = this.drawInput();
    if (!input.courts.some((c) => c.id === to)) throw new Error('That court is not available');
    const swapping = this.requireDraft().result.courts.some((c) => c.courtId === to);
    const change = swapping
      ? `swapped the matches on ${this.courtName(from)} and ${this.courtName(to)}`
      : `moved the match on ${this.courtName(from)} to ${this.courtName(to)}`;
    this.edit(change, (draft) => {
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
    });
  }

  toggleCourtLock(courtId: CourtId): void {
    const locking = !this.requireDraft().locked.has(courtId);
    this.edit(`${locking ? 'locked' : 'unlocked'} ${this.courtName(courtId)}`, (draft) => {
      if (locking) draft.locked.add(courtId);
      else draft.locked.delete(courtId);
      draft.result = this.markLocks(draft.result, draft.locked);
    });
  }

  /**
   * Locks two partners together, or unlocks them: when the rest is redrawn
   * they stay partners, though their court and opponents may change.
   */
  togglePairLock(a: PlayerId, b: PlayerId): void {
    const draft = this.requireDraft();
    if (!arePartners(draft.result, [a, b])) throw new Error(`${this.nameOf(a)} and ${this.nameOf(b)} are not partners in this draw`);
    const locked = draft.pairs.some((pair) => pair.includes(a) && pair.includes(b));
    const names = `${this.nameOf(a)} and ${this.nameOf(b)}`;
    this.edit(locked ? `stopped keeping ${names} together` : `kept ${names} together`, (next) => {
      next.pairs = locked ? next.pairs.filter((pair) => !(pair.includes(a) && pair.includes(b))) : [...next.pairs, [a, b]];
    });
  }

  /** Applies the best single swap for a court. Returns the players swapped, or null if nothing helps. */
  fixCourt(courtId: CourtId): [PlayerId, PlayerId] | null {
    const draft = this.requireDraft();
    const fix = suggestFix(this.drawInput(), toLayout(draft.result), courtId, draft.pairs.flat());
    if (!fix) return null;
    const [a, b] = fix.swap;
    this.edit(`fixed ${this.courtName(courtId)} by swapping ${this.nameOf(a)} and ${this.nameOf(b)}`, (next) => this.swapIn(next, a, b));
    return fix.swap;
  }

  /** Takes back the organiser's last change to the draft. Returns what the change was, or null if there was none. */
  undo(): string | null {
    const last = this.undoStack.pop();
    if (!last || !this.draft) return null;
    this.draft = last.draft;
    this.draftChangedAt = this.clock.now().toISOString();
    this.changed();
    return last.change;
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
    this.clearDraft();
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
    this.clearDraft();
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

  /** Sets the organiser PIN and returns its recovery code, which is shown once and never kept. */
  setOrganiserPin(pin: string, currentPin?: string): string {
    if (this.hasPin() && !this.verifyPin(currentPin ?? '')) throw new Error('The current PIN is wrong');
    return this.storePin(pin);
  }

  /** Sets a new PIN with the recovery code given with the last one, for when nobody remembers the PIN. Returns the next recovery code. */
  recoverOrganiserPin(code: string, pin: string): string {
    const stored = this.repo.getSetting<StoredSecret | null>('organiserPinRecovery', null);
    if (!stored || hashPin(tidyCode(code), stored.salt) !== stored.hash) throw new Error("That recovery code isn't right");
    return this.storePin(pin);
  }

  /**
   * The last resort, when the PIN and its recovery code are both lost: someone
   * with access to this PC's files asks for it (see PIN_RESET_FILE). Anyone who
   * can do that could change the database anyway, so it opens nothing new. The
   * organiser screens say the PIN was cleared until a new one is set.
   */
  clearOrganiserPin(): void {
    this.repo.setSetting('organiserPin', null);
    this.repo.setSetting('organiserPinRecovery', null);
    this.repo.setSetting('organiserPinCleared', this.iso());
    this.changed();
  }

  private storePin(pin: string): string {
    if (!/^\d{4,8}$/.test(pin)) throw new Error('A PIN is 4 to 8 digits');
    const code = Array.from({ length: RECOVERY_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
    const salt = randomBytes(16).toString('hex');
    const recoverySalt = randomBytes(16).toString('hex');
    this.repo.setSetting('organiserPin', { salt, hash: hashPin(pin, salt) });
    this.repo.setSetting('organiserPinRecovery', { salt: recoverySalt, hash: hashPin(code, recoverySalt) });
    this.repo.setSetting('organiserPinCleared', null);
    this.changed();
    return code.match(/.{4}/g)!.join('-');
  }

  /** True if the PIN matches, or if no PIN has been set yet. */
  verifyPin(pin: string): boolean {
    const stored = this.repo.getSetting<StoredSecret | null>('organiserPin', null);
    return stored === null || hashPin(pin, stored.salt) === stored.hash;
  }

  private hasPin(): boolean {
    return this.repo.getSetting('organiserPin', null) !== null;
  }

  // Internals

  private drawInput(): DrawInput {
    const session = this.repo.openSession();
    const present = new Set(session ? this.repo.presentPlayerIds(session.id) : []);
    // Anyone who changed what they want for today is drawn that way.
    const today = this.repo.dayPreferences(session?.id);
    return {
      players: this.repo
        .listPlayers()
        .filter((p) => present.has(p.id))
        .map((p) => (today.has(p.id) ? { ...p, preferences: { ...p.preferences, ...today.get(p.id) } } : p)),
      courts: this.repo.listCourts().filter((c) => c.available).map((c) => ({ id: c.id, name: c.name })),
      history: this.repo.history(session?.id, this.today(), DEFAULT_CONFIG.lookbackDays),
      requests: this.repo.requests(session?.id),
      locks: { pins: this.repo.pins(session?.id) },
    };
  }

  /** Keeps the draft up to date when people come and go, without losing the organiser's changes. */
  private refreshDraft(): void {
    if (!this.draft) return;
    this.ensureSession();
    // The draft's players or courts have changed, so earlier drafts no longer fit.
    this.undoStack = [];
    this.draw(true);
    this.changed();
  }

  private clearDraft(): void {
    this.draft = null;
    this.undoStack = [];
  }

  /** Draws the draft again. With keepEdits, kept courts and locked pairs survive if they still can. */
  private draw(keepEdits: boolean): void {
    const input = this.drawInput();
    const previous = keepEdits ? this.draft : null;
    const keep = new Set([...(previous?.locked ?? []), ...(previous?.edited ?? [])]);
    const lockedCourts = (previous?.result.courts ?? [])
      .filter((c) => keep.has(c.courtId))
      .map((c) => ({ courtId: c.courtId, teams: c.teams }));
    // Someone who has left can't be kept with their partner. A pair on a kept court stays together anyway.
    const here = new Set(input.players.map((p) => p.id));
    const onKeptCourt = new Set(lockedCourts.flatMap((c) => c.teams.flat()));
    const pairs = (previous?.pairs ?? []).filter(([a, b]) => here.has(a) && here.has(b));
    const partners = pairs.filter(([a, b]) => !onKeptCourt.has(a) && !onKeptCourt.has(b));
    this.seed += 1;
    const result = makeDraw({ ...input, locks: { ...input.locks, courts: lockedCourts, partners }, seed: this.seed });

    // A kept court or pair the engine couldn't keep (someone left, court closed) is no longer kept.
    const keptNow = new Set(result.courts.filter((c) => c.locked).map((c) => c.courtId));
    const locked = new Set([...(previous?.locked ?? [])].filter((id) => keptNow.has(id)));
    this.draft = {
      result: this.markLocks(result, locked),
      engine: result,
      locked,
      edited: new Set([...(previous?.edited ?? [])].filter((id) => keptNow.has(id))),
      pairs: pairs.filter((pair) => arePartners(result, pair)),
      swaps: previous?.swaps ?? 0,
    };
  }

  /** Makes one of the organiser's changes on a copy of the draft, keeping the old draft for Undo. */
  private edit(change: string, apply: (draft: DraftState) => void): void {
    const before = this.requireDraft();
    const after: DraftState = { ...before, locked: new Set(before.locked), edited: new Set(before.edited), pairs: [...before.pairs] };
    apply(after);
    this.draft = after;
    this.remember(before, change);
    this.changed();
  }

  private remember(draft: DraftState, change: string): void {
    this.draftChangedAt = this.clock.now().toISOString();
    this.undoStack.push({ draft, change });
    if (this.undoStack.length > UNDO_STEPS) this.undoStack.shift();
  }

  /** A hand swap: both courts count as changed, and a locked pair it splits is no longer locked. */
  private swapIn(draft: DraftState, a: PlayerId, b: PlayerId): void {
    const layout = swapInLayout(toLayout(draft.result), a, b);
    for (const court of layout.courts) {
      if (court.teams.flat().some((id) => id === a || id === b)) draft.edited.add(court.courtId);
    }
    draft.result = this.markLocks(evaluateDraw(this.drawInput(), layout), draft.locked);
    draft.pairs = draft.pairs.filter((pair) => arePartners(draft.result, pair));
    draft.swaps += 1;
  }

  private nameOf(id: PlayerId): string {
    return this.repo.getPlayer(id)?.name ?? 'a player';
  }

  private courtName(id: CourtId): string {
    return this.repo.listCourts().find((c) => c.id === id)?.name ?? id;
  }

  private ensureSession() {
    const open = this.repo.openSession();
    if (open && open.date === this.today()) return open;
    if (open) {
      this.repo.endSession(open.id, this.iso());
      this.clearDraft();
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

function toDraft(d: DraftState, undo: string | null): Draft {
  return {
    courts: d.result.courts,
    sittingOut: d.result.sittingOut,
    unusedCourts: d.result.unusedCourts,
    warnings: d.result.warnings,
    lockedCourts: [...d.locked],
    editedCourts: [...d.edited],
    lockedPairs: d.pairs,
    swaps: d.swaps,
    undo,
  };
}

function blankDrawSession(id: string, date: string, typeId: string): DrawSession {
  return {
    id,
    date,
    typeId,
    rounds: 0,
    bellToDraw: [],
    swaps: 0,
    partnerships: 0,
    repeatPartners: 0,
    recentRepeats: 0,
    sitOuts: 0,
    unfairSitOuts: 0,
    courts: 0,
    lopsidedCourts: 0,
    poorInARow: 0,
    feedback: { 'too-easy': 0, 'just-right': 0, 'too-hard': 0 },
  };
}

/** Whether two players are partners (on the same team) in a draw. */
function arePartners(result: DrawResult, [a, b]: [PlayerId, PlayerId]): boolean {
  return result.courts.some((c) => c.teams.some((team) => team.includes(a) && team.includes(b)));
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

/** A PIN or recovery code as kept: never the thing itself. */
interface StoredSecret {
  salt: string;
  hash: string;
}

/**
 * A file that, found in the data folder when AceDraw starts, clears the
 * organiser PIN; any name starting with this will do, so "reset-organiser-pin.txt"
 * made in File Explorer works whether or not it shows extensions.
 */
export const PIN_RESET_FILE = 'reset-organiser-pin';

/** Recovery codes: 12 characters of Crockford's base 32 (no I, L, O or U), shown in threes of four. */
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const RECOVERY_LENGTH = 12;

function hashPin(pin: string, salt: string): string {
  return createHash('sha256').update(`${salt}:${pin}`).digest('hex');
}
