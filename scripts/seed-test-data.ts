/**
 * Fills an AceDraw database with test data: members, past club nights drawn
 * by the real engine (so the history is realistic), and people checked in
 * for tonight. Takes a backup first. For trying the app out, never for the
 * club's real database.
 *
 * About a third of the members are graded wrongly on purpose: they play a
 * grade or two above or below their grade, and their check-out feedback
 * says so, so the after-session review has something to find.
 *
 * There are juniors too, with their own Saturday morning session.
 *
 *   npm run seed -- --db "%APPDATA%\AceDraw\acedraw.db" [--members 48] [--juniors 14] [--weeks 6]
 *                   [--tonight 22] [--logo path\to\logo.png] [--theme navy] [--reset]
 *
 * --reset empties the database first (after the backup).
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { makeDraw, type Player, type Teams } from '../src/engine';
import { createRandom } from '../src/engine/random';
import { localDate, logoType } from '../src/main/club';
import { openDatabase, transaction } from '../src/main/db/database';
import { addDays, ClubRepo } from '../src/main/db/repo';
import { makeClub } from '../src/sim/club';
import type { Feedback } from '../src/shared/types';

const { values } = parseArgs({
  options: {
    db: { type: 'string' },
    members: { type: 'string', default: '48' },
    juniors: { type: 'string', default: '14' },
    weeks: { type: 'string', default: '6' },
    tonight: { type: 'string', default: '22' },
    rounds: { type: 'string', default: '4' },
    logo: { type: 'string' },
    theme: { type: 'string' },
    seed: { type: 'string', default: '2026' },
    reset: { type: 'boolean', default: false },
  },
});
if (!values.db) {
  console.error('Give the database file with --db');
  process.exit(1);
}

const SURNAMES = [
  'Anderson', 'Bennett', 'Campbell', 'Chen', 'Clarke', 'Davies', 'Edwards', 'Fraser', 'Gray', 'Harris',
  'Henare', 'Hughes', 'Kerr', 'Kim', 'King', 'Lee', 'Martin', 'McDonald', 'Mitchell', 'Morris',
  'Murray', 'Ngata', 'Nguyen', 'Parata', 'Patel', 'Reid', 'Robinson', 'Ross', 'Scott', 'Singh',
  'Smith', 'Stewart', 'Taylor', 'Te Rangi', 'Thompson', 'Tipene', 'Walker', 'Wang', 'Whaanga', 'Williams',
  'Wilson', 'Wright', 'Young', 'Bell', 'Cooper', 'Hall', 'Jones', 'Moore',
];

const dbPath = resolve(values.db);
// A new folder is fine: the database is created in it.
mkdirSync(dirname(dbPath), { recursive: true });
const db = openDatabase(dbPath);
const repo = new ClubRepo(db);
const random = createRandom(Number(values.seed));
const now = new Date();
const today = localDate(now);

// 1. A backup before anything changes.
const backups = join(dirname(dbPath), 'backups');
mkdirSync(backups, { recursive: true });
const backupFile = join(backups, `acedraw-before-test-data-${now.toISOString().slice(0, 16).replace(/[:T]/g, '-')}.db`);
repo.backupTo(backupFile);
console.log(`Backup: ${backupFile}`);

if (values.reset) {
  transaction(db, () => {
    for (const table of [
      'suggestions', 'grade_changes', 'requests', 'court_pins', 'comments', 'day_preferences', 'sit_outs', 'match_players', 'matches', 'rounds', 'attendance', 'sessions', 'players',
    ]) {
      db.exec(`DELETE FROM ${table}`);
    }
    db.exec(`DELETE FROM settings WHERE key = 'lastReviewAt'`);
  });
  console.log('Emptied the database');
}

repo.ensureCourts(6);
repo.ensureSessionTypes(repo.getSetting('roundMinutes', 20));
const scheduledPlay = repo.listSessionTypes()[0]!;
const juniorsType =
  repo.listSessionTypes().find((t) => t.who === 'juniors') ??
  repo.addSessionType({ name: 'Juniors', roundMinutes: 15, who: 'juniors', courts: ['court-4', 'court-5', 'court-6'], times: [{ day: 6, from: '09:00', to: '10:30' }] });

// 2. Members, with full names so long names show up on the board.
const taken = new Set(repo.listPlayers(true).map((p) => p.name));
const club = makeClub(Number(values.members), Number(values.seed));
const attendance = new Map<string, number>();
/** How well each member really plays; for a third of them, not their grade. */
const trueLevel = new Map<string, number>();
let added = 0;
transaction(db, () => {
  for (const [i, m] of club.entries()) {
    const first = m.name.split(' ')[0]!;
    let name = `${first} ${SURNAMES[Math.floor(random() * SURNAMES.length)]}`;
    for (let n = 2; taken.has(name); n++) name = `${first} ${SURNAMES[(i + n * 7) % SURNAMES.length]}`;
    taken.add(name);
    const band = m.level >= 7 ? 'A' : m.level >= 4 ? 'B' : 'C';
    // Joined with this grade, so it isn't recorded as a change today (which would hide their history from the review).
    const player = repo.addPlayer({ name, selfRating: band, level: m.level }, addDays(today, -7 * Number(values.weeks) - 7));
    const hasWtn = random() < 0.3;
    repo.updatePlayer(
      player.id,
      {
        // A few new members still to be confirmed by an organiser.
        provisional: i % 12 === 5,
        gender: m.gender ?? null,
        preferences: m.preferences,
        wtnDoubles: hasWtn ? Math.round((30 - m.level * 2 + random() * 4) * 10) / 10 : null,
        notes: 'Test player',
      },
      now.toISOString(),
    );
    attendance.set(player.id, m.attendance);
    const off = random() < 0.35 ? (random() < 0.5 ? -1 : 1) * (random() < 0.7 ? 1 : 2) : 0;
    trueLevel.set(player.id, Math.min(9.5, Math.max(0.5, m.level + off)));
    added++;
  }
});
console.log(`Added ${added} test members`);

// Juniors: newer players, most of them at the C grades, who come to their own session on Saturday mornings.
const juniorIds: string[] = [];
transaction(db, () => {
  for (const [i, m] of makeClub(Number(values.juniors), Number(values.seed) + 7).entries()) {
    const first = m.name.split(' ')[0]!;
    let name = `${first} ${SURNAMES[Math.floor(random() * SURNAMES.length)]}`;
    for (let n = 2; taken.has(name); n++) name = `${first} ${SURNAMES[(i + n * 11) % SURNAMES.length]}`;
    taken.add(name);
    const level = Math.max(1, Math.min(6, Math.round(m.level * 0.6)));
    const player = repo.addPlayer(
      { name, selfRating: level >= 4 ? 'B' : 'C', level, junior: true, gender: m.gender, notes: 'Test player' },
      addDays(today, -7 * Number(values.weeks) - 7),
    );
    juniorIds.push(player.id);
    attendance.set(player.id, 0.75);
  }
});
if (juniorIds.length > 0) console.log(`Added ${juniorIds.length} test juniors`);
const misgraded = repo
  .listPlayers()
  .filter((p) => trueLevel.has(p.id) && trueLevel.get(p.id) !== p.level)
  .map((p) => `${p.name} ${(trueLevel.get(p.id)! - p.level > 0 ? '+' : '')}${trueLevel.get(p.id)! - p.level}`);
console.log(`Graded wrongly on purpose (${misgraded.length}): ${misgraded.join(', ')}`);

// 3. Past sessions on the club's timetable (Tuesday and Thursday mornings, Saturday afternoon), drawn by the engine.
const allCourts = repo.listCourts().map((c) => ({ id: c.id, name: c.name }));
const juniorCourts = allCourts.filter((c) => juniorsType.courts.includes(c.id));
const everyone = repo.listPlayers().filter((p) => !p.junior);
const juniors = repo.listPlayers().filter((p) => p.junior);
const roundsPerNight = Number(values.rounds);
const at = (date: string, hour: number, minutes: number) => {
  const d = new Date(`${date}T00:00:00`);
  d.setHours(hour, minutes, 0, 0);
  return d.toISOString();
};
const levelOf = new Map(everyone.map((p) => [p.id, p.level]));
/** What a member says at check-out: how their games felt against how well they really play. */
const feedbackOf = (playerId: string, matches: Teams[]): Feedback | undefined => {
  if (random() < 0.25) return undefined;
  const others = matches.filter((t) => t.flat().includes(playerId)).flatMap((t) => t.flat().filter((id) => id !== playerId));
  if (others.length === 0) return undefined;
  const company = others.reduce((sum, id) => sum + (levelOf.get(id) ?? 5), 0) / others.length;
  const gap = (trueLevel.get(playerId) ?? levelOf.get(playerId) ?? 5) - company;
  const easy = Math.min(0.85, Math.max(0.04, 0.12 + 0.3 * gap));
  const hard = Math.min(0.85, Math.max(0.04, 0.12 - 0.3 * gap));
  const roll = random();
  return roll < easy ? 'too-easy' : roll < easy + hard ? 'too-hard' : 'just-right';
};

let nights = 0;
let matches = 0;
const SESSION_START: Record<number, [number, number]> = { 2: [9, 30], 4: [9, 30], 6: [13, 0] };
const sessionDays: { date: string; junior: boolean; hour: number; minute: number }[] = [];
for (let back = 7 * Number(values.weeks); back >= 1; back--) {
  const date = addDays(today, -back);
  const day = new Date(`${date}T12:00:00`).getDay();
  if (day === 6 && juniors.length > 0) sessionDays.push({ date, junior: true, hour: 9, minute: 0 });
  const start = SESSION_START[day];
  if (start) sessionDays.push({ date, junior: false, hour: start[0], minute: start[1] });
}
for (const [dayIndex, { date, junior, hour, minute }] of sessionDays.entries()) {
  const time = (minutesIn: number) => at(date, hour, minute + minutesIn);
  const courts = junior ? juniorCourts : allCourts;
  const roundMinutes = junior ? juniorsType.roundMinutes : scheduledPlay.roundMinutes;
  transaction(db, () => {
    const session = repo.startSession(date, time(0), junior ? juniorsType.id : scheduledPlay.id);
    // Regulars come to more of the week's three sessions than occasional players.
    // A few members stop coming in the last three weeks, so the attendance report has someone to miss.
    const pool = junior ? juniors : everyone;
    const lastWeeks = date >= addDays(today, -20);
    const coming = pool.filter((p, i) => !(lastWeeks && !junior && i % 9 === 4) && random() < (attendance.get(p.id) ?? 0.4) * 0.8);
    // Most arrive for round 1; some come late or leave early.
    const arrives = new Map(coming.map((p) => [p.id, random() < 0.85 ? 1 : 2]));
    const leaves = new Map(coming.map((p) => [p.id, random() < 0.85 ? roundsPerNight : roundsPerNight - 1]));
    for (const p of coming) repo.checkIn(session.id, p.id, time(arrives.get(p.id) === 1 ? 0 : 22));

    const played: Teams[] = [];
    // The organiser publishes each draw a varying time after the bell: 45 seconds to about 3 minutes.
    // Worked out from the session and round, not drawn at random, so the rest of the data stays the same.
    let published = time(0);
    for (let round = 1; round <= roundsPerNight; round++) {
      const here: Player[] = coming.filter((p) => arrives.get(p.id)! <= round && leaves.get(p.id)! >= round);
      const draw = makeDraw({
        players: here,
        courts,
        history: repo.history(session.id, date, 28),
        seed: Number(values.seed) * 1000 + dayIndex * 10 + round,
      });
      const endsAt = new Date(Date.parse(published) + roundMinutes * 60_000).toISOString();
      const roundId = repo.publishRound(
        session.id,
        {
          courts: draw.courts,
          sittingOut: draw.sittingOut,
          engineDraft: { courts: draw.courts.map((c) => ({ courtId: c.courtId, teams: c.teams })), sittingOut: draw.sittingOut },
          swaps: random() < 0.3 ? 1 : 0,
          startedAt: published,
          endsAt,
        },
        published,
      );
      repo.endRound(roundId, endsAt);
      published = new Date(Date.parse(endsAt) + (45 + ((dayIndex * 37 + round * 53) % 140)) * 1000).toISOString();
      matches += draw.courts.length;
      played.push(...draw.courts.map((c) => c.teams));
    }
    for (const p of coming) repo.checkOut(session.id, p.id, time(100), feedbackOf(p.id, played));
    repo.endSession(session.id, time(105));
  });
  nights++;
}
console.log(`Played ${nights} past sessions (${matches} matches)`);

// 4. Tonight: check people in so there is something to draw.
const tonight = Number(values.tonight);
if (tonight > 0) {
  const open = repo.openSession();
  const session = open && open.date === today ? open : repo.startSession(today, now.toISOString(), scheduledPlay.id);
  const present = new Set(repo.presentPlayerIds(session.id));
  const regulars = [...everyone].sort((a, b) => (attendance.get(b.id) ?? 0) - (attendance.get(a.id) ?? 0));
  let checkedIn = 0;
  for (const p of regulars) {
    if (checkedIn >= tonight) break;
    if (present.has(p.id)) continue;
    repo.checkIn(session.id, p.id, now.toISOString());
    checkedIn++;
  }
  console.log(`Checked in ${checkedIn} for tonight (${present.size + checkedIn} here now)`);
}

// 5. Branding, if asked for.
if (values.logo) {
  const bytes = readFileSync(values.logo);
  const mime = logoType(values.logo, bytes);
  if (!mime) throw new Error('The logo must be a PNG, JPEG, WebP or SVG image');
  repo.setSetting('clubLogo', { mime, data: bytes.toString('base64'), version: now.getTime() });
  console.log('Club logo set');
}
if (values.theme === 'navy' || values.theme === 'green') {
  repo.setSetting('theme', values.theme);
  console.log(`Colours: ${values.theme}`);
}

db.close();
