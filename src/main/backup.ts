import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { ClubRepo } from './db/repo';

const KEEP = 30;

/**
 * Copies the database into the backups folder, at most once a day unless
 * forced, and keeps the newest 30 copies.
 */
export function backup(repo: ClubRepo, dir: string, now: Date, force = false): string | undefined {
  mkdirSync(dir, { recursive: true });
  const stamp = now.toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const today = stamp.slice(0, 10);
  const existing = readdirSync(dir).filter((f) => /^acedraw-.*\.db$/.test(f)).sort();
  if (!force && existing.some((f) => f.startsWith(`acedraw-${today}`))) return undefined;

  const file = join(dir, `acedraw-${stamp}.db`);
  rmSync(file, { force: true });
  repo.backupTo(file);
  const all = [...existing, `acedraw-${stamp}.db`].sort();
  for (const old of all.slice(0, Math.max(0, all.length - KEEP))) rmSync(join(dir, old), { force: true });
  return file;
}
