import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, type BrowserWindow } from 'electron';
import type { ClubService } from './club';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function loaded(win: BrowserWindow): Promise<void> {
  return win.webContents.isLoading()
    ? new Promise((resolve) => win.webContents.once('did-finish-load', () => resolve()))
    : Promise.resolve();
}

/**
 * Development aid, run only when ACEDRAW_CAPTURE_DIR is set: sets up a demo
 * club night in an empty database, walks through the screens the way people
 * use them, screenshots each step, then quits. It swaps players, rings the
 * bell and sets a PIN, so it refuses to run on a database that has players.
 */
export async function runCapture(club: ClubService, main: BrowserWindow, board: BrowserWindow, dir: string) {
  if (club.getState().players.length > 0) {
    console.error('Capture mode needs an empty data folder: set ACEDRAW_DATA_DIR to a new folder.');
    app.exit(1);
    return;
  }
  mkdirSync(dir, { recursive: true });
  club.addDemoPlayers(40);
  for (const p of club.getState().players.slice(0, 23)) club.checkIn(p.id);
  club.makeDraft();
  club.publish();
  await Promise.all([loaded(main), loaded(board)]);
  await wait(1000);

  const run = (js: string) => main.webContents.executeJavaScript(js);
  const shot = async (win: BrowserWindow, name: string, settle = 700) => {
    await wait(settle);
    writeFileSync(join(dir, `${name}.png`), (await win.webContents.capturePage()).toPNG());
  };
  const go = (route: string) => run(`location.hash = '#/${route}'`);
  const click = (selector: string, index = 0) => run(`document.querySelectorAll(${JSON.stringify(selector)})[${index}]?.click()`);
  const type = (selector: string, text: string) =>
    run(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      set.call(el, ${JSON.stringify(text)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);

  await go('checkin');
  await shot(main, '01-checkin');
  await type('.search', 'b');
  await shot(main, '02-checkin-search');
  await type('.search', 'Zara');
  await click('.prompt .btn');
  await shot(main, '03-add-yourself');
  await run(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
  await type('.search', '');
  await click('.here-row', 2);
  await shot(main, '04-leaving');
  await run(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);

  await go('desk');
  await shot(main, '05-desk');
  await click('.court .chip', 0);
  await shot(main, '06-desk-selected', 400);
  await click('.court .chip', 5);
  await shot(main, '07-desk-swapped');
  await click('.court .btn.small.ghost', 1);
  await shot(main, '08-desk-locked');

  await go('players');
  await shot(main, '09-players');
  await go('settings');
  await shot(main, '10-settings');

  await shot(board, '11-board', 0);
  club.endRound();
  await shot(board, '12-board-bell', 900);
  await shot(board, '13-board-after-bell', 6500);
  club.setOrganiserPin('2468');
  await go('desk');
  await shot(main, '14-pin');
  app.quit();
}
