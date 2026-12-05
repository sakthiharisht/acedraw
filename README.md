# AceDraw

Club night check-in and doubles draw app for Avonhead Tennis Club, Christchurch. It replaces the club's 35-year-old draw program.

Players check in when they arrive. AceDraw draws doubles (and singles when a court is spare) for up to 6 courts, the organiser reviews it, and the draw goes up on the board with a 20-minute round timer. Every match is remembered, so draws avoid repeat partners and opponents across weeks, keep games close, and respect each player's preferences.

It runs fully offline on a Windows desktop, including the local AI assistant planned for Phase 2.

## Status

Phase 1 in progress: the draw engine comes first, then the database, check-in, the organiser desk and the board.

## Development

Requires Node.js 22 or later.

```sh
npm install
npm test          # run the tests
npm run typecheck # check types
npm run sim       # simulate weeks of club nights and report draw quality
```

## Layout

| Path | What's there |
| --- | --- |
| `src/engine` | The draw engine: pure TypeScript, no screens, no database |
| `src/sim` | A simulator that runs made-up club nights through the engine |
| `scripts` | Command-line tools |

## Data

This repository holds code and made-up test players only. Real member data lives in a database file on the club PC and must never be committed; `.gitignore` excludes database files.
