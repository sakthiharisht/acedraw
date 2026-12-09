import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, type BrowserWindow } from 'electron';
import type { ClubService } from './club';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Screenshot helpers for one window. */
function helpers(win: BrowserWindow, dir: string) {
  const run = (js: string) => win.webContents.executeJavaScript(js);
  const shot = async (target: BrowserWindow, name: string, settle = 700) => {
    await wait(settle);
    for (let attempt = 1; ; attempt++) {
      try {
        writeFileSync(join(dir, `${name}.png`), (await target.webContents.capturePage()).toPNG());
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
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const set = Object.getOwnPropertyDescriptor(proto, 'value').set;
      set.call(el, ${JSON.stringify(text)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
  const scrollTo = (selector: string) => run(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'start' })`);
  const center = (selector: string, index = 0): Promise<{ x: number; y: number }> =>
    run(`(() => {
      const r = document.querySelectorAll(${JSON.stringify(selector)})[${index}].getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    })()`);
  return { run, shot, go, click, type, scrollTo, center };
}

/**
 * Development aid, run when ACEDRAW_CAPTURE_DIR and ACEDRAW_CAPTURE_SEEDED are
 * set, on a data folder filled by the test-data script: screenshots the
 * screens that need weeks of history (reports, sessions, juniors, the outdoor
 * board), then quits.
 */
export async function runSeededCapture(club: ClubService, main: BrowserWindow, inside: BrowserWindow, dir: string, openOutdoor: () => BrowserWindow) {
  if (!club.getState().players.some((p) => p.notes === 'Test player')) {
    console.error('Seeded capture needs a data folder filled by npm run seed.');
    app.exit(1);
    return;
  }
  mkdirSync(dir, { recursive: true });
  // A logo (ACEDRAW_CAPTURE_LOGO) and a board size such as 1920x1200 (ACEDRAW_CAPTURE_BOARD_SIZE), to see the boards as a club has them.
  if (process.env.ACEDRAW_CAPTURE_LOGO) club.setClubLogo(process.env.ACEDRAW_CAPTURE_LOGO, readFileSync(process.env.ACEDRAW_CAPTURE_LOGO));
  const [boardWidth = 1920, boardHeight = 1080] = (process.env.ACEDRAW_CAPTURE_BOARD_SIZE ?? '1920x1080').split('x').map(Number);
  const { run, shot, go, click, type, scrollTo, center } = helpers(main, dir);
  await Promise.all([loaded(main), loaded(inside)]);
  await wait(800);

  // Reports: the last three months, a hover on one session, then the players.
  await go('reports');
  await wait(1200);
  await shot(main, '30-reports');
  const column = await center('.turnout .column path', 10);
  main.webContents.sendInputEvent({ type: 'mouseMove', x: column.x, y: column.y });
  await shot(main, '30a-reports-hover', 400);
  await scrollTo('.meter-list');
  await shot(main, '31-reports-players');
  await go('checkin');
  await go('reports');
  await wait(300);
  await run(`(() => {
    const el = document.querySelector('.reports-bar select');
    const option = [...el.options].find((o) => o.textContent === 'Juniors');
    if (!option) return;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, option.value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await shot(main, '31a-reports-juniors', 1200);

  // How the draws are going: the scorecard, a hover on one session, then every session.
  await go('checkin');
  await go('reports');
  await wait(300);
  await run(`document.querySelectorAll('.report-tab')[1].click()`);
  await shot(main, '31b-draws', 1200);
  const bar = await center('.just-right .column path', 12);
  main.webContents.sendInputEvent({ type: 'mouseMove', x: bar.x, y: bar.y });
  await shot(main, '31c-draws-hover', 400);
  await run(`document.querySelector('.reports details')?.setAttribute('open', '')`);
  await scrollTo('.table-scroll');
  await shot(main, '31d-draws-sessions');
  await scrollTo('.measured');
  await shot(main, '31e-draws-measured');

  // Settings: kinds of session, and screens.
  await go('settings');
  await wait(400);
  await scrollTo('.sessions-card');
  await shot(main, '32-settings-sessions');
  await scrollTo('.screens-card');
  await shot(main, '33-settings-screens');

  // Juniors on the club list.
  await go('players');
  await wait(300);
  await run(`[...document.querySelectorAll('.players-bar .toggle')].find((b) => b.textContent.startsWith('Juniors'))?.click()`);
  await shot(main, '34-players-juniors');

  // Telling the organisers something, any time.
  await go('checkin');
  await wait(300);
  await shot(main, '35-checkin');
  await click('.checkin-head .btn.ghost');
  const someone = club.getState().players.find((p) => !p.junior)!;
  await type('.dialog .input.large', someone.name.split(' ')[0]!);
  await shot(main, '36-tell-us-who', 400);
  await click('.tell-names .result');
  await type('.dialog textarea', 'Could I have a few more hard-fought games? Happy with anyone.');
  await shot(main, '36a-tell-us-words', 400);
  await run(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);

  // The inside board before the first round, then a round going up, on court and at time, inside and out.
  inside.setContentSize(boardWidth, boardHeight);
  await shot(inside, '36b-board-welcome', 1600);
  club.makeDraft(false);
  club.publish();
  await go('desk');
  await shot(main, '37-desk-session');
  await shot(inside, '37a-board-walk-on-start', 400);
  await shot(inside, '37b-board-walk-on', 3200);
  const outdoor = openOutdoor();
  await loaded(outdoor);
  outdoor.setContentSize(boardWidth, boardHeight);
  await shot(outdoor, '38-outdoor-walk-on', 3500);
  club.startRound();
  await shot(inside, '37c-board-playing', 800);
  await shot(outdoor, '38a-outdoor-light', 800);
  club.setOutdoorStyle('dark');
  await shot(outdoor, '39-outdoor-dark', 800);
  club.endRound();
  await shot(outdoor, '40-outdoor-time', 1200);
  club.setOutdoorStyle('light');
  await shot(inside, '41-board-time', 1200);
  await shot(inside, '41a-board-time-later', 6000);
  // The organiser gets on with the next round, and TIME gives way to the welcome screen.
  club.makeDraft(true);
  await shot(inside, '41b-board-next-round', 1500);
  await shot(outdoor, '40a-outdoor-next-round', 500);
  // A short round, so it starts in its last two minutes, when the clock turns.
  club.updateSessionType(club.sessionType().id, { roundMinutes: 2 });
  club.makeDraft(false);
  club.publish();
  club.startRound();
  await shot(inside, '42-board-last-minutes', 1500);
  await shot(outdoor, '42a-outdoor-last-minutes', 800);
  app.quit();
}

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
export async function runCapture(
  club: ClubService,
  main: BrowserWindow,
  board: BrowserWindow,
  dir: string,
  /** What the app does after a session: the assistant reads players' comments. */
  afterSession: () => Promise<unknown>,
  /** Opens the outdoor board's window. */
  openOutdoor: () => BrowserWindow,
) {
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
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const set = Object.getOwnPropertyDescriptor(proto, 'value').set;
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
  await click('.message-action', 1); // Undo
  await shot(main, '01c-checkin-undone');
  await type('.search', 'b');
  await shot(main, '02-checkin-search');
  await type('.search', 'Zara');
  await click('.prompt .btn');
  // Signing up: name, three questions, then check it over.
  await shot(main, '03-signup-name');
  await click('.dialog-footer .btn.primary');
  await click('.dialog-footer .btn.primary'); // Next with nothing answered: each question says so
  await shot(main, '03a-signup-tennis-unanswered');
  // Weekly, club or lower-grade competition, steady with pace; then when: in the last 5 years.
  await click('.dialog .questions > .pick .opt', 1);
  await click('.dialog .pick-pair > .pick:first-child .opt', 1);
  await click('.dialog .pick-pair > .pick:last-child .opt', 2);
  await click('.dialog .questions > .pick:last-child .opt', 0);
  await shot(main, '03b-signup-tennis');
  await click('.dialog-footer .btn.primary');
  await shot(main, '03c-signup-check');
  await click('.dialog-footer .btn.primary');
  await shot(main, '03d-signed-up', 300);
  // The games you like, from the welcome message.
  await click('.message-action');
  await click('.dialog .opt', 1); // relaxed
  await shot(main, '03e-games-you-like');
  await escape();
  // Signing up with the code from the sign-up page for phones: a typo first, then the right code.
  await type('.search', 'Mere');
  await click('.prompt .btn', 1);
  await type('.dialog .input.huge', 'Mere Tane');
  await type('.dialog .code-input', '1VD5X');
  await click('.dialog-footer .btn.primary');
  await shot(main, '03f-signup-code-typo');
  await type('.dialog .code-input', '1vd5h');
  await shot(main, '03g-signup-code');
  await click('.dialog-footer .btn.primary');
  await shot(main, '03h-signup-code-check');
  await click('.dialog-footer .btn.primary');
  await shot(main, '03i-signed-up-with-code', 300);
  await type('.search', '');
  await click('.here-row', 2);
  await shot(main, '04-leaving');
  // Staying, but relaxed games and no singles today.
  await click('.dialog .leave-change');
  await click('.dialog .opt', 1);
  await click('.dialog .opt', 6);
  await shot(main, '04a-change-for-today');
  await click('.dialog .btn.primary');
  await shot(main, '04b-changed-for-today', 300);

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
  // Link two partners, redraw the rest around them, then take the redraw back with Ctrl+Z.
  await click('.court .pair-link', 8);
  await shot(main, '11a-desk-pair-linked');
  await click('.desk-bar .btn', 1);
  await shot(main, '11b-desk-redrawn-with-pair');
  await run(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }))`);
  await shot(main, '11c-desk-undone', 400);

  // Players and settings
  await go('players');
  await shot(main, '12-players');
  await click('.players-bar .btn.primary');
  await type('.dialog .input.large', 'Mere Tane');
  await click('.dialog .opt', 3);
  await shot(main, '13-add-player');
  await escape();
  await go('settings');
  await shot(main, '14-settings');

  // The board, the outdoor board, and the bell
  await shot(board, '15-board', 0);
  const outdoor = openOutdoor();
  await loaded(outdoor);
  await shot(outdoor, '15a-outdoor', 800);
  outdoor.close();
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
  // Asks for something they don't have yet, so the assistant has a change to suggest.
  club.checkOut(
    four[1]!.id,
    'just-right',
    four[1]!.preferences.singles
      ? "Lovely morning. I'd rather not play singles any more, doubles only please."
      : "Lovely morning. Could I play singles when a court's spare? I'd love a proper hit.",
  );
  club.checkOut(four[2]!.id, 'just-right', 'Court 3 is slippery near the net after the rain.');
  club.endSession();
  await afterSession();
  await go('review');
  await shot(main, '19a-review');

  // The AI assistant, if Ollama and its model are on this PC.
  const waitFor = async (selector: string, seconds: number) => {
    for (let i = 0; i < seconds * 4; i++) {
      if (await run(`!!document.querySelector(${JSON.stringify(selector)})`)) return true;
      await wait(250);
    }
    return false;
  };
  for (let i = 0; i < 40 && club.getState().ai.state !== 'ready'; i++) await wait(500);
  await go('settings');
  await wait(300);
  await run(`document.querySelector('.ai-card')?.scrollIntoView({ block: 'start' })`);
  await shot(main, '21-settings-ai');
  if (club.getState().ai.state === 'ready') {
    const players = club.getState().players;
    for (const p of players.slice(0, 16)) club.checkIn(p.id);
    club.makeDraft(false);
    const first = (i: number) => players[i]!.name.split(' ')[0]!;
    await go('desk');
    await click('.rules-row .btn.small');
    await type('.read-note input', `${first(2)}'s knee is sore, keep them on Court 1 today. ${first(5)} and ${first(9)} want to partner up. ${first(11)} has to leave at 11.`);
    await click('.read-note button[type=submit]');
    if (await waitFor('.note-reading', 90)) {
      await shot(main, '22a-desk-note');
      await click('.note-reading .btn.primary');
      await waitFor('.rule-chip', 10);
      await click('.rules-row .btn.small');
      await shot(main, '22b-desk-requests');
    }
    await go('checkin');
    await click('.checkin-head .btn.primary');
    await wait(400);
    await type('.dialog .input.huge', 'Margaret Ellis');
    await click('.dialog-footer .btn.primary');
    await click('.in-words .btn');
    await type('.in-words textarea', 'Played interclub years ago, back after a knee op, just want fun games. Happy to play anyone, not singles though.');
    await shot(main, '23-signup-words');
    await click('.in-words .btn.primary');
    if (await waitFor('.in-words-reading', 5)) await shot(main, '23a-signup-reading');
    if (await waitFor('.from-words', 90)) await shot(main, '23b-signup-ai', 1200);
    await run(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
  }

  // A player at a glance: one of the four from the quick sessions.
  await go('players');
  await wait(300);
  const profileRow: number = await run(
    `[...document.querySelectorAll('.roster tbody tr')].findIndex((tr) => tr.querySelector('.name-input')?.value === ${JSON.stringify(four[1]!.name)})`,
  );
  await click('.row-actions .btn', Math.max(0, profileRow) * 2);
  if (await waitFor('.profile', 10)) await shot(main, '19b-profile');
  await click('.dialog .btn.primary');

  // Two early arrivals who haven't said yes to singles, and courts free: the desk offers singles today.
  club.endSession();
  const early = club.getState().players.filter((p) => p.active && !p.junior && !p.preferences.singles).slice(0, 2);
  for (const p of early) club.checkIn(p.id);
  club.makeDraft();
  await go('desk');
  await shot(main, '24-desk-singles-offer');
  await click('.singles-toggle', 0);
  await shot(main, '24a-desk-singles-one', 600);
  await click('.singles-toggle', 1);
  await shot(main, '24b-desk-singles-court', 600);

  const code = club.setOrganiserPin('2468');
  await go('players');
  await shot(main, '20-pin');
  // Forgot the PIN: a new one with the recovery code, which brings a new code.
  await click('.pin .link');
  await type('.forgot-pin label:nth-of-type(1) input', code.toLowerCase());
  await type('.forgot-pin label:nth-of-type(2) input', '1357');
  await type('.forgot-pin label:nth-of-type(3) input', '1357');
  await shot(main, '20a-forgot-pin', 300);
  await click('.forgot-pin .btn.primary');
  await shot(main, '20b-new-recovery-code', 500);
  await click('.dialog-footer .btn.primary');
  // The last resort: the reset file cleared it, and Settings says so.
  club.clearOrganiserPin();
  await go('settings');
  await run(`document.querySelector('.pin-cleared')?.scrollIntoView({ block: 'center' })`);
  await shot(main, '20c-pin-cleared', 400);
  app.quit();
}
