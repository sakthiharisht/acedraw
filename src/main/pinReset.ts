import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { PIN_RESET_FILE } from './club';

/**
 * The last resort for a forgotten organiser PIN and recovery code: close
 * AceDraw, put a file called reset-organiser-pin.txt in its data folder, and
 * start it again. Returns true if a file was there: the PIN was cleared and the
 * file deleted, so it works once.
 */
export function clearPinIfAsked(dataDir: string, clear: () => void): boolean {
  const asks = readdirSync(dataDir, { withFileTypes: true }).filter(
    (entry) => entry.isFile() && entry.name.toLowerCase().startsWith(PIN_RESET_FILE),
  );
  if (asks.length === 0) return false;
  clear();
  for (const entry of asks) rmSync(join(dataDir, entry.name), { force: true });
  console.warn('The organiser PIN was cleared with the reset file.');
  return true;
}
