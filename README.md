# AceDraw

Club night check-in and doubles draw app for Avonhead Tennis Club, Christchurch. It replaces the club's 35-year-old draw program.

Players check in when they arrive. AceDraw draws doubles (and singles when a court is spare) for up to 6 courts, the organiser reviews it, and the draw goes up on the board with a 20-minute round timer. Every match is remembered, so draws avoid repeat partners and opponents across weeks, keep games close, and respect each player's preferences.

It runs fully offline on a Windows desktop, including the local AI assistant planned for Phase 2.

## Status

Phase 1, in testing on the `alpha` branch: draw engine, club database, check-in, organiser desk, players list, settings and the board are working. Still to come: the Windows installer and importing members from the old app.

## Screens

- **Check in**: players find their name (type it or tap the first letter) or add themselves with an A, B or C rating. Leaving asks how their games were.
- **Organiser** (PIN): the next round's draw. Tap two players to swap them; warnings update as you go. Lock a court to keep it when you redraw, or press Fix to make the single best swap for a court. Publish puts it on the board and starts the timer.
- **Players** (PIN): confirm grades (A1 to C3), preferences, WTN and notes.
- **Settings** (PIN): club name, round length and the organiser PIN.
- **Board**: opens on the second monitor, full screen. Shows the courts, the countdown and who's sitting out, and rings the bell when time is up.

## Installing on Windows

`npm run dist` builds `release/AceDraw-Setup-<version>.exe`. Run it on the club PC; it adds AceDraw to the Start menu and the desktop. The installer isn't code-signed yet, so Windows SmartScreen will warn the first time: choose **More info**, then **Run anyway**.

## Running it from source

Requires Node.js 22 or later.

```sh
npm install
npm run dev       # run the app with live reload
npm run build     # build it, then:
npm start         # run the built app
```

On first run the club list is empty: open Players and press "Add 40 demo players" to try it out. Use a separate data folder for experiments so they never mix with the club's real data:

```sh
ACEDRAW_DATA_DIR=./tmp-data npm start
```

Data lives in `acedraw.db` in the app's data folder (`%APPDATA%cedraw` on Windows). A copy goes into `backups` there once a day and at the end of each night; the newest 30 are kept.

## Development

```sh
npm test          # run the tests
npm run typecheck # check types
npm run sim       # simulate weeks of club nights and report draw quality
```

To check the screens without clicking through them, build and run with `ACEDRAW_CAPTURE_DIR` set and a new, empty data folder. AceDraw sets up a demo night, walks through each screen, saves screenshots there and quits. It refuses to run on a data folder that already has players:

```sh
npm run build
ACEDRAW_DATA_DIR=./tmp-data ACEDRAW_CAPTURE_DIR=./tmp-shots npx electron .
```

## Layout

| Path | What's there |
| --- | --- |
| `src/engine` | The draw engine: pure TypeScript, no screens, no database |
| `src/main` | Electron main process: the club database (`db`), the club night service and the windows |
| `src/preload` | The bridge that gives the screens the club API, and nothing else |
| `src/renderer` | The screens, in React |
| `src/shared` | Types and the API shared by the main process and the screens |
| `src/sim` | A simulator that runs made-up club nights through the engine |
| `scripts` | Command-line tools |

## Data

This repository holds code and made-up test players only. Real member data lives in a database file on the club PC and must never be committed; `.gitignore` excludes database files.
