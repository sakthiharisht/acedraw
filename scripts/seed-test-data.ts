/**
 * Fills an AceDraw database with test data: members, past club nights drawn
 * by the real engine (so the history is realistic), and people checked in
 * for tonight. Takes a backup first. For trying the app out, never for the
 * club's real database.
 *
 *   npm run seed -- --db "%APPDATA%\AceDraw\acedraw.db" [--members 48] [--weeks 6]
 *                   [--tonight 22] [--logo path\to\logo.png] [--theme navy]
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { makeDraw, type Player } from '../src/engine';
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
    weeks: { type: 'string', default: '6' },
    tonight: { type: 'string', default: '22' },
    rounds: { type: 'string', default: '4' },
    logo: { type: 'string' },
    theme: { type: 'string' },
    seed: { type: 'string', default: '2026' },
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

repo.ensureCourts(6);

// 2. Members, with full names so long names show up on the board.
const taken = new Set(repo.listPlayers(true).map((p) => p.name));
const club = makeClub(Number(values.members), Number(values.seed));
const attendance = new Map<string, number>();
let added = 0;
transaction(db, () => {
  for (const [i, m] of club.entries()) {
    const first = m.name.split(' ')[0]!;
    let name = `${first} ${SURNAMES[Math.floor(random() * SURNAMES.length)]}`;
    for (let n = 2; taken.has(name); n++) name = `${first} ${SURNAMES[(i + n * 7) % SURNAMES.length]}`;
    taken.add(name);
    const band = m.level >= 7 ? 'A' : m.level >= 4 ? 'B' : 'C';
    const player = repo.addPlayer({ name, selfRating: band }, now.toISOString());
    const hasWtn = random() < 0.3;
    repo.updatePlayer(
      player.id,
      {
        level: m.level,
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
    added++;
  }
});
console.log(`Added ${added} test members`);

// 3. Past club nights, one a week, drawn by the engine.
const courts = repo.listCourts().filter((c) => c.available).map((c) => ({ id: c.id, name: c.name }));
const everyone = repo.listPlayers();
const roundsPerNight = Number(values.rounds);
const at = (date: string, hour: number, minutes: number) => {
  const d = new Date(`${date}T00:00:00`);
  d.setHours(hour, minutes, 0, 0);
  return d.toISOString();
};
const feedbackOf = (): Feedback | undefined => {
  const roll = random();
  return roll < 0.3 ? undefined : roll < 0.8 ? 'just-right' : roll < 0.9 ? 'too-easy' : 'too-hard';
};

let nights = 0;
let matches = 0;
for (let week = Number(values.weeks); week >= 1; week--) {
  const date = addDays(today, -7 * week);
  transaction(db, () => {
    const session = repo.startSession(date, at(date, 18, 0));
    const coming = everyone.filter((p) => random() < (attendance.get(p.id) ?? 0.4));
    // Most arrive for round 1; some come late or leave early.
    const arrives = new Map(coming.map((p) => [p.id, random() < 0.85 ? 1 : 2]));
    const leaves = new Map(coming.map((p) => [p.id, random() < 0.85 ? roundsPerNight : roundsPerNight - 1]));
    for (const p of coming) repo.checkIn(session.id, p.id, at(date, 18, arrives.get(p.id) === 1 ? 0 : 22));

    for (let round = 1; round <= roundsPerNight; round++) {
      const here: Player[] = coming.filter((p) => arrives.get(p.id)! <= round && leaves.get(p.id)! >= round);
      const draw = makeDraw({
        players: here,
        courts,
        history: repo.history(session.id, date, 28),
        seed: Number(values.seed) * 100 + week * 10 + round,
      });
      const published = at(date, 18, (round - 1) * 22);
      const endsAt = at(date, 18, (round - 1) * 22 + 20);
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
      matches += draw.courts.length;
    }
    for (const p of coming) repo.checkOut(session.id, p.id, at(date, 19, 40), feedbackOf());
    repo.endSession(session.id, at(date, 19, 45));
  });
  nights++;
}
console.log(`Played ${nights} past club nights (${matches} matches)`);

// 4. Tonight: check people in so there is something to draw.
const tonight = Number(values.tonight);
if (tonight > 0) {
  const open = repo.openSession();
  const session = open && open.date === today ? open : repo.startSession(today, now.toISOString());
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
