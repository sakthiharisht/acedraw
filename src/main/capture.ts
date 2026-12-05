import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
  if (process.env.ACEDRAW_CAPTURE_LOGO) {
    const file = process.env.ACEDRAW_CAPTURE_LOGO;
    club.setClubLogo(file, readFileSync(file));
  }
  if (process.env.ACEDRAW_CAPTURE_THEME === 'navy') club.setTheme('navy');
  club.addDemoPlayers(40);
  for (const p of club.getState().players.slice(0, 23)) club.checkIn(p.id);
  club.makeDraft();
  club.publish();
  club.startRound();
  await Promise.all([loaded(main), loaded(board)]);
  await wait(1000);

  const run = (js: string) => main.webContents.executeJavaScript(js);
  // Capturing now and then fails while the GPU is busy; try again before giving up.
  const shot = async (win: BrowserWindow, name: string, settle = 700) => {
    await wait(settle);
    for (let attempt = 1; ; attempt++) {
      try {
        writeFileSync(join(dir, `${name}.png`), (await win.webContents.capturePage()).toPNG());
        return;
      } catch (error) {
        if (attempt === 4) throw new Error(`Screenshot ${name} failed: ${String(error)}`);
        await wait(500);
      }
    }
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

  const center = (selector: string, index = 0): Promise<{ x: number; y: number }> =>
    run(`(() => {
      const r = document.querySelectorAll(${JSON.stringify(selector)})[${index}].getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    })()`);
  const mouse = (type: 'mouseDown' | 'mouseMove' | 'mouseUp', x: number, y: number) =>
    main.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 });
  /** Drags with the real mouse pipeline, screenshotting halfway. */
  const dragTo = async (from: { x: number; y: number }, to: { x: number; y: number }, midShot: string) => {
    mouse('mouseDown', from.x, from.y);
    for (let i = 1; i <= 12; i++) {
      mouse('mouseMove', Math.round(from.x + ((to.x - from.x) * i) / 12), Math.round(from.y + ((to.y - from.y) * i) / 12));
      await wait(25);
    }
    await shot(main, midShot, 300);
    mouse('mouseUp', to.x, to.y);
  };
  const choose = (selector: string, index: number, value: string) =>
    run(`(() => {
      const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
      const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
  const escape = () => run(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);

  // Check-in
  await go('checkin');
  await shot(main, '01-checkin');
  // Jump to a letter, then tap a name: the list stays where it is.
  await run(`[...document.querySelectorAll('.letter:not(:disabled)')].at(-4).click()`);
  await shot(main, '01a-checkin-letter');
  await run(`document.querySelector('.letter.active').textContent`).then((letter: string) =>
    run(`document.querySelector('[data-letter="${letter}"] .result:not(.here)')?.click()`),
  );
  await shot(main, '01b-checkin-tapped', 250);
  await click('.toast-action');
  await shot(main, '01c-checkin-undone');
  await type('.search', 'b');
  await shot(main, '02-checkin-search');
  await type('.search', 'Zara');
  await click('.prompt .btn');
  await click('.dialog .toggle-row .toggle', 0); // woman
  await click('.dialog .field-pair .field:nth-child(2) .toggle', 0); // mixed: yes
  await shot(main, '03-add-yourself');
  await escape();
  await type('.search', '');
  await click('.here-row', 2);
  await shot(main, '04-leaving');
  await escape();

  // Organiser desk: tap to select, swap, lock, then drag players and matches
  await go('desk');
  await shot(main, '05-desk');
  await click('.court .chip', 0);
  await shot(main, '06-desk-selected', 400);
  await click('.court .chip', 5);
  await click('.court .btn.small.ghost', 1);
  await shot(main, '07-desk-swapped-and-locked');
  await dragTo(await center('.court .chip', 8), await center('.court .chip', 13), '08-desk-dragging-player');
  await shot(main, '09-desk-player-dropped');
  await dragTo(await center('.court .grip', 3), await center('.court', 0), '10-desk-dragging-match');
  await shot(main, '11-desk-match-moved');

  // Players and settings
  await go('players');
  await shot(main, '12-players');
  await click('.players-bar .btn.primary');
  await click('.grade-grid .choice', 3);
  await shot(main, '13-add-player');
  await escape();
  await go('settings');
  await shot(main, '14-settings');

  // The board, and the bell
  await shot(board, '15-board', 0);
  club.endRound();
  await shot(board, '16-board-bell', 900);
  await shot(board, '17-board-after-bell', 6500);

  // Publish round 2: it goes on the board, and the timer waits for the organiser.
  await go('desk');
  await click('.desk-bar .btn.primary.big');
  await shot(main, '17a-desk-published');
  await shot(board, '17b-board-walk-on', 0);
  await click('.now-strip .btn.start');
  await shot(main, '17c-desk-timer-started');

  // A quiet night: four players land on Court 1; move them to Court 3.
  club.endSession();
  for (const p of club.getState().players.slice(0, 4)) club.checkIn(p.id);
  club.makeDraft();
  await go('desk');
  await shot(main, '18-four-players');
  await choose('.court-name select', 0, 'court-3');
  await shot(main, '19-four-players-moved');

  // Three quick sessions of feedback, then the after-session review.
  const here = new Set(club.getState().present);
  const four = club.getState().players.filter((p) => here.has(p.id)).sort((a, b) => a.level - b.level);
  for (let i = 0; i < 3; i++) {
    club.endSession();
    for (const p of four) club.checkIn(p.id);
    club.makeDraft();
    club.publish();
    club.startRound();
    club.checkOut(four[0]!.id, 'too-easy');
    club.checkOut(four[3]!.id, 'too-hard');
  }
  club.endSession();
  await go('review');
  await shot(main, '19a-review');

  club.setOrganiserPin('2468');
  await go('players');
  await shot(main, '20-pin');
  app.quit();
}
