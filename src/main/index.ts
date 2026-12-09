import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, screen, shell } from 'electron';
import { ACTION_NAMES, CHANNELS, type ActionName, type ClubActions } from '../shared/api';
import type { BoardKind, ScreenInfo } from '../shared/types';
import { Assistant } from './ai/assistant';
import { commentTask, noteTask, profileTask } from './ai/tasks';
import { backup } from './backup';
import { runCapture, runSeededCapture } from './capture';
import { findSpeech, transcribe } from './speech';
import { ClubService } from './club';
import { openDatabase } from './db/database';
import { ClubRepo } from './db/repo';
import { clearPinIfAsked } from './pinReset';

// The board rings the bell without anyone touching it first.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// Screenshots must work even when other windows cover ours.
if (process.env.ACEDRAW_CAPTURE_DIR) {
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
}

// A separate data folder (for trying things out) gets everything, including
// the browser caches, so it never touches the club's real data or a running copy.
if (process.env.ACEDRAW_DATA_DIR) app.setPath('userData', resolve(process.env.ACEDRAW_DATA_DIR));
const dataDir = app.getPath('userData');
const windows = new Set<BrowserWindow>();

// One copy at a time per data folder: opening AceDraw again brings the running copy forward.
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on('second-instance', () => {
  const win = [...windows].find((w) => !w.isDestroyed() && w.getTitle() === 'AceDraw') ?? [...windows][0];
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

/** What each extra screen shows, as set in Settings; read from the club's settings once it opens. */
let screenUses: () => Record<string, BoardKind | null> = () => ({});

/** The screens other than the PC's own. */
function extraScreens(): Electron.Display[] {
  const primary = screen.getPrimaryDisplay();
  return screen.getAllDisplays().filter((d) => d.id !== primary.id);
}

/**
 * The board a screen shows. Screens nobody has set up show the boards in
 * turn: the first the inside board, the next the outdoor board, unless
 * another screen was set to show it.
 */
function boardOn(display: Electron.Display): BoardKind | null {
  const extras = extraScreens();
  const uses = screenUses();
  const set = uses[String(display.id)];
  if (set !== undefined) return set;
  const taken = new Set(extras.map((d) => uses[String(d.id)]).filter((u) => u));
  const free = (['inside', 'outdoor'] as const).filter((k) => !taken.has(k));
  const unset = extras.filter((d) => uses[String(d.id)] === undefined);
  return free[unset.findIndex((d) => d.id === display.id)] ?? null;
}

function screenFor(kind: BoardKind): Electron.Display | undefined {
  return extraScreens().find((d) => boardOn(d) === kind);
}

function listScreens(): ScreenInfo[] {
  const primary = screen.getPrimaryDisplay();
  return screen.getAllDisplays().map((d, i) => ({
    id: String(d.id),
    label: d.label || `Screen ${i + 1}`,
    width: Math.round(d.size.width * d.scaleFactor),
    height: Math.round(d.size.height * d.scaleFactor),
    main: d.id === primary.id,
    shows: d.id === primary.id ? null : boardOn(d),
  }));
}

/** Puts a board full screen on its screen, if it has one. */
function placeBoard(win: BrowserWindow, kind: BoardKind): boolean {
  const display = screenFor(kind);
  if (!display) return false;
  if (win.isFullScreen()) win.setFullScreen(false);
  win.setBounds(display.workArea);
  win.setFullScreen(true);
  return true;
}

const boards: Record<BoardKind, BrowserWindow | null> = { inside: null, outdoor: null };

/** Opens a board, or brings it back, on its screen if it has one. */
function showBoardWindow(kind: BoardKind): BrowserWindow {
  const win = boards[kind];
  if (!win || win.isDestroyed()) return createWindow(kind);
  if (win.isMinimized()) win.restore();
  win.show();
  placeBoard(win, kind);
  return win;
}

/** After screens come and go or are set up again: each board to its screen, and the outdoor board opened once it has one. */
function placeBoards(): void {
  for (const kind of ['inside', 'outdoor'] as const) {
    const win = boards[kind];
    if (win && !win.isDestroyed()) {
      if (!placeBoard(win, kind) && win.isFullScreen() && kind === 'outdoor') win.setFullScreen(false);
    } else if (kind === 'outdoor' && screenFor('outdoor')) {
      createWindow('outdoor');
    }
  }
}

function createWindow(view: 'main' | BoardKind): BrowserWindow {
  const isBoard = view !== 'main';
  const external = isBoard ? screenFor(view) : undefined;

  const win = new BrowserWindow({
    title: view === 'inside' ? 'AceDraw board' : view === 'outdoor' ? 'AceDraw outdoor board' : 'AceDraw',
    width: isBoard ? 1280 : 1366,
    height: isBoard ? 720 : 860,
    minWidth: isBoard ? 640 : 1024,
    minHeight: isBoard ? 360 : 640,
    ...(external ? { x: external.bounds.x, y: external.bounds.y, fullscreen: true } : {}),
    backgroundColor: view === 'inside' ? '#0d1f17' : view === 'outdoor' ? '#000000' : '#f6f4ef',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  // Offline, local-only app: no new windows, no navigating away.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => windows.delete(win));
  windows.add(win);
  if (isBoard) {
    // F11 switches full screen on and off; Escape leaves it.
    win.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      if (input.key === 'F11') {
        win.setFullScreen(!win.isFullScreen());
        event.preventDefault();
      } else if (input.key === 'Escape' && win.isFullScreen()) {
        win.setFullScreen(false);
      }
    });
    win.on('closed', () => {
      if (boards[view] === win) boards[view] = null;
    });
    boards[view] = win;
  }

  const hash = view === 'inside' ? 'board' : view === 'outdoor' ? 'outdoor' : 'checkin';
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}#/${hash}`);
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'), { hash: `/${hash}` });
  return win;
}

function broadcast(channel: string, payload?: unknown): void {
  for (const win of windows) if (!win.isDestroyed()) win.webContents.send(channel, payload);
}

async function start(): Promise<void> {
  mkdirSync(dataDir, { recursive: true });
  const repo = new ClubRepo(openDatabase(join(dataDir, 'acedraw.db')));
  backup(repo, join(dataDir, 'backups'), new Date());
  const club = new ClubService(repo);
  clearPinIfAsked(dataDir, () => club.clearOrganiserPin());
  screenUses = () => club.screenUses();
  const assistant = new Assistant(() => club.aiSettings());
  // After a session, and whenever the assistant becomes ready, it reads the comments it hasn't read yet.
  const readComments = () =>
    club
      .readComments((comment, player) => assistant.ask(commentTask(comment, player.preferences)))
      .catch((error: unknown) => console.warn('Comments left for later:', error instanceof Error ? error.message : error));
  assistant.onStatus((status) => {
    club.setAiStatus(status);
    if (status.state === 'ready') void readComments();
  });
  assistant.start();
  app.on('will-quit', () => assistant.stop());
  // Voice typing: in the installed app it sits beside it; running from the source, in vendor/speech.
  const speech = findSpeech([join(process.resourcesPath, 'speech'), join(app.getAppPath(), 'vendor', 'speech')]);
  club.setVoiceTyping(speech !== null);

  const actions: ClubActions = {
    getState: () => club.getState(),
    checkIn: (id) => club.checkIn(id),
    checkOut: (id, feedback, comment) => club.checkOut(id, feedback, comment),
    undoCheckIn: (id) => club.undoCheckIn(id),
    changeForToday: (id, preferences) => club.changeForToday(id, preferences),
    saveLikes: (id, likes) => club.saveLikes(id, likes),
    leaveComment: (id, comment) => {
      club.leaveComment(id, comment);
      void readComments();
    },
    addPlayer: (input, checkIn) => club.addPlayer(input, checkIn),
    updatePlayer: (id, changes) => club.updatePlayer(id, changes),
    playerProfile: (id) => club.playerProfile(id),
    addDemoPlayers: (count) => club.addDemoPlayers(count),
    setCourtAvailable: (id, available) => club.setCourtAvailable(id, available),
    setCourtSurface: (id, surface) => club.setCourtSurface(id, surface),
    makeDraft: (keepEdits) => club.makeDraft(keepEdits),
    swapPlayers: (a, b) => club.swapPlayers(a, b),
    moveMatch: (from, to) => club.moveMatch(from, to),
    toggleCourtLock: (id) => club.toggleCourtLock(id),
    togglePairLock: (a, b) => club.togglePairLock(a, b),
    fixCourt: (id) => club.fixCourt(id),
    undo: () => club.undo(),
    publish: () => club.publish(),
    startRound: () => club.startRound(),
    endRound: () => club.endRound(),
    endSession: () => {
      club.endSession();
      backup(repo, join(dataDir, 'backups'), new Date(), true);
      void readComments();
    },
    reviewRatings: () => club.reviewRatings(),
    approveSuggestion: (id) => club.approveSuggestion(id),
    dismissSuggestion: (id) => club.dismissSuggestion(id),
    addRules: (rules) => club.addRules(rules),
    removeRule: (id) => club.removeRule(id),
    setAiSettings: (changes) => {
      club.setAiSettings(changes);
      void assistant.check();
    },
    checkAi: () => assistant.check(),
    downloadAiModel: () => assistant.pull(),
    aiFillProfile: (words) => assistant.ask(profileTask(words)),
    transcribe: (audio) => {
      if (!speech) throw new Error("Voice typing isn't set up on this PC");
      if (!(audio instanceof Uint8Array)) throw new Error("That recording didn't come through. Try again.");
      return transcribe(speech, audio);
    },
    aiReadNote: (note) => {
      const state = club.getState();
      const here = new Set(state.present);
      const everyone = state.players.filter((p) => p.active);
      return assistant.ask(
        noteTask(
          note,
          everyone.filter((p) => here.has(p.id)),
          everyone,
          state.courts.map((c) => ({ id: c.id, name: c.name })),
        ),
      );
    },
    setClubName: (name) => club.setClubName(name),
    chooseClubLogo: async () => {
      const owner = BrowserWindow.getFocusedWindow() ?? main;
      const picked = await dialog.showOpenDialog(owner, {
        title: 'Choose the club logo',
        properties: ['openFile'],
        filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'svg'] }],
      });
      const file = picked.filePaths[0];
      if (picked.canceled || !file) return false;
      club.setClubLogo(file, readFileSync(file));
      return true;
    },
    clearClubLogo: () => club.clearClubLogo(),
    getClubLogo: () => club.getClubLogo(),
    showBoard: () => {
      if (screenFor('outdoor')) showBoardWindow('outdoor');
      showBoardWindow('inside').focus();
      return screenFor('inside') !== undefined;
    },
    showOutdoorBoard: () => {
      showBoardWindow('outdoor').focus();
      return screenFor('outdoor') !== undefined;
    },
    listScreens: () => listScreens(),
    setScreenUse: (id, shows) => {
      club.setScreenUse(id, shows);
      placeBoards();
    },
    setOutdoorStyle: (style) => club.setOutdoorStyle(style),
    setCourtOneSide: (side) => club.setCourtOneSide(side),
    setTheme: (theme) => club.setTheme(theme),
    setSessionType: (id) => club.setSessionType(id),
    addSessionType: (input) => club.addSessionType(input),
    updateSessionType: (id, changes) => club.updateSessionType(id, changes),
    removeSessionType: (id) => club.removeSessionType(id),
    makeDefaultSessionType: (id) => club.makeDefaultSessionType(id),
    attendanceReport: (from, to, typeId) => club.attendanceReport(from, to, typeId),
    drawReport: (from, to, typeId) => club.drawReport(from, to, typeId),
    saveAttendance: async (kind, from, to, typeId) => {
      const csv = club.attendanceCsv(kind, from, to, typeId);
      const owner = BrowserWindow.getFocusedWindow() ?? main;
      const picked = await dialog.showSaveDialog(owner, {
        title: 'Save the attendance as a spreadsheet',
        // Named for the club; characters Windows won't take in a file name are dropped.
        defaultPath: join(
          app.getPath('documents'),
          `${club.clubName().replace(/[\\/:*?"<>|]/g, '').trim() || 'Club'} ${kind === 'players' ? 'player totals' : 'check-ins'} ${from} to ${to}.csv`,
        ),
        filters: [{ name: 'Spreadsheet (CSV)', extensions: ['csv'] }],
      });
      if (picked.canceled || !picked.filePath) return false;
      // The byte-order mark tells Excel the file is UTF-8, so names like Māori keep their macrons.
      writeFileSync(picked.filePath, `\ufeff${csv}`, 'utf8');
      return true;
    },
    setOrganiserPin: (pin, current) => club.setOrganiserPin(pin, current),
    recoverOrganiserPin: (code, pin) => club.recoverOrganiserPin(code, pin),
    verifyPin: (pin) => club.verifyPin(pin),
  };

  ipcMain.handle(CHANNELS.call, (_event, name: ActionName, args: unknown[]) => {
    if (!ACTION_NAMES.includes(name)) throw new Error(`Unknown action ${String(name)}`);
    const action = actions[name] as (...a: unknown[]) => unknown;
    return action(...(Array.isArray(args) ? args : []));
  });

  club.onChange(() => broadcast(CHANNELS.state, club.getState()));
  club.onBell(() => broadcast(CHANNELS.bell));

  const main = createWindow('main');
  const inside = createWindow('inside');
  if (screenFor('outdoor')) createWindow('outdoor');
  main.on('closed', () => app.quit());
  // Plugging in a screen later puts its board on it.
  screen.on('display-added', () => placeBoards());
  screen.on('display-removed', () => placeBoards());

  if (process.env.ACEDRAW_CAPTURE_DIR) {
    const openOutdoor = () => showBoardWindow('outdoor');
    if (process.env.ACEDRAW_CAPTURE_SEEDED) await runSeededCapture(club, main, inside, process.env.ACEDRAW_CAPTURE_DIR, openOutdoor);
    else await runCapture(club, main, inside, process.env.ACEDRAW_CAPTURE_DIR, readComments, openOutdoor);
  }
}

app
  .whenReady()
  .then(start)
  .catch((error: unknown) => {
    console.error(error);
    if (process.env.ACEDRAW_CAPTURE_DIR) return app.exit(1);
    dialog.showErrorBox('AceDraw could not start', `${error instanceof Error ? error.message : String(error)}

Data folder: ${dataDir}`);
    app.exit(1);
  });

app.on('window-all-closed', () => app.quit());
