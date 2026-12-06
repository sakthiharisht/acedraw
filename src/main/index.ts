import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, screen, shell } from 'electron';
import { ACTION_NAMES, CHANNELS, type ActionName, type ClubActions } from '../shared/api';
import { Assistant } from './ai/assistant';
import { commentTask, noteTask, profileTask } from './ai/tasks';
import { backup } from './backup';
import { runCapture } from './capture';
import { ClubService } from './club';
import { openDatabase } from './db/database';
import { ClubRepo } from './db/repo';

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

/** A screen other than the main one, where the players' board belongs. */
function secondScreen(): Electron.Display | undefined {
  const primary = screen.getPrimaryDisplay();
  return screen.getAllDisplays().find((d) => d.id !== primary.id);
}

/** Puts the board full screen on the second screen, if there is one. */
function placeBoard(win: BrowserWindow): boolean {
  const external = secondScreen();
  if (!external) return false;
  if (win.isFullScreen()) win.setFullScreen(false);
  win.setBounds(external.workArea);
  win.setFullScreen(true);
  return true;
}

let board: BrowserWindow | null = null;

function createWindow(view: 'main' | 'board'): BrowserWindow {
  const external = view === 'board' ? secondScreen() : undefined;

  const win = new BrowserWindow({
    title: view === 'board' ? 'AceDraw board' : 'AceDraw',
    width: view === 'board' ? 1280 : 1366,
    height: view === 'board' ? 720 : 860,
    minWidth: view === 'board' ? 640 : 1024,
    minHeight: view === 'board' ? 360 : 640,
    ...(external ? { x: external.bounds.x, y: external.bounds.y, fullscreen: true } : {}),
    backgroundColor: view === 'board' ? '#0d1f17' : '#f6f4ef',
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
  if (view === 'board') {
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
      if (board === win) board = null;
    });
    board = win;
  }

  const hash = view === 'board' ? 'board' : 'checkin';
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

  const actions: ClubActions = {
    getState: () => club.getState(),
    checkIn: (id) => club.checkIn(id),
    checkOut: (id, feedback, comment) => club.checkOut(id, feedback, comment),
    undoCheckIn: (id) => club.undoCheckIn(id),
    addPlayer: (input, checkIn) => club.addPlayer(input, checkIn),
    updatePlayer: (id, changes) => club.updatePlayer(id, changes),
    playerProfile: (id) => club.playerProfile(id),
    addDemoPlayers: (count) => club.addDemoPlayers(count),
    setCourtAvailable: (id, available) => club.setCourtAvailable(id, available),
    makeDraft: (keepEdits) => club.makeDraft(keepEdits),
    swapPlayers: (a, b) => club.swapPlayers(a, b),
    moveMatch: (from, to) => club.moveMatch(from, to),
    toggleCourtLock: (id) => club.toggleCourtLock(id),
    fixCourt: (id) => club.fixCourt(id),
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
      if (!board || board.isDestroyed()) createWindow('board');
      else {
        if (board.isMinimized()) board.restore();
        board.show();
        placeBoard(board);
      }
      board?.focus();
      return secondScreen() !== undefined;
    },
    setTheme: (theme) => club.setTheme(theme),
    setRoundMinutes: (minutes) => club.setRoundMinutes(minutes),
    setOrganiserPin: (pin, current) => club.setOrganiserPin(pin, current),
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
  createWindow('board');
  main.on('closed', () => app.quit());
  // Plugging in the second screen later moves the board onto it.
  screen.on('display-added', () => {
    if (board && !board.isDestroyed()) placeBoard(board);
  });

  if (process.env.ACEDRAW_CAPTURE_DIR) await runCapture(club, main, board!, process.env.ACEDRAW_CAPTURE_DIR, readComments);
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
