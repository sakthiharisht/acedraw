import { mkdtempSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDatabase, transaction } from './database';
import { MIGRATIONS } from './migrations';

describe('database', () => {
  it('upgrades a database from before rounds had a start time', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'acedraw-')), 'old.db');
    const old = new DatabaseSync(file);
    old.exec(MIGRATIONS[0]!);
    old.exec('PRAGMA user_version = 1');
    old.exec(`INSERT INTO sessions (id, date, started_at) VALUES ('s1', '2026-12-01', '2026-12-01T05:00:00.000Z')`);
    old.exec(`INSERT INTO rounds (id, session_id, number, published_at, ends_at, engine_draft)
              VALUES ('r1', 's1', 1, '2026-12-01T05:00:00.000Z', '2026-12-01T05:20:00.000Z', '{}')`);
    old.close();

    const db = openDatabase(file);
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: MIGRATIONS.length });
    expect(db.prepare('SELECT started_at FROM rounds').get()).toEqual({ started_at: '2026-12-01T05:00:00.000Z' });
    db.close();
  });

  it("gives the club's existing courts their surfaces: 1 to 4 synthetic, the rest hard", () => {
    const file = join(mkdtempSync(join(tmpdir(), 'acedraw-')), 'courts.db');
    const old = new DatabaseSync(file);
    for (const migration of MIGRATIONS.slice(0, -1)) old.exec(migration);
    old.exec(`PRAGMA user_version = ${MIGRATIONS.length - 1}`);
    for (let i = 1; i <= 6; i++) old.exec(`INSERT INTO courts (id, name, sort_order) VALUES ('court-${i}', 'Court ${i}', ${i})`);
    old.close();

    const db = openDatabase(file);
    const rows = db.prepare('SELECT id, surface FROM courts ORDER BY sort_order').all();
    expect(rows.map((r) => r.surface)).toEqual(['synthetic', 'synthetic', 'synthetic', 'synthetic', 'hard', 'hard']);
    db.close();
  });

  it('nests transactions, rolling back only the inner one that fails', () => {
    const db = openDatabase(':memory:');
    const count = () => (db.prepare('SELECT COUNT(*) AS n FROM settings').get() as { n: number }).n;
    transaction(db, () => {
      db.exec(`INSERT INTO settings (key, value) VALUES ('a', '1')`);
      expect(() =>
        transaction(db, () => {
          db.exec(`INSERT INTO settings (key, value) VALUES ('b', '1')`);
          throw new Error('stop');
        }),
      ).toThrow('stop');
    });
    expect(count()).toBe(1);
  });
});
