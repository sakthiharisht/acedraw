# AceDraw

Check-in and doubles draws for club nights, purpose-built for my local tennis club: Avonhead Tennis Club in Christchurch, New Zealand.

## Why it exists

Avonhead runs social doubles. Members turn up, check in, and are drawn into doubles for timed rounds on six courts, mixing with different people each round. For 35 years a home-made desktop program did the draw: players typed their name in, rated themselves A, B or C, and one button drew the courts. Its first draws were poor, so a volunteer at the desk fixed every round by hand while everyone waited.

AceDraw replaces it. The aim is a first draw good enough to publish as it is, and quick to fix when it isn't.

## How a club night works

1. Players check in on the desk PC when they arrive by tapping their name. Someone new adds themselves in three short steps, or types a code from the [sign-up page for phones](#signing-up-on-a-phone).
2. AceDraw drafts the next round as people check in. The organiser looks it over, swaps anyone with a drag, and publishes it.
3. The draw goes up on the screen inside and on the big screen by the courts. Once everyone is on court, the organiser starts the timer, and the boards count down to the bell.
4. Players come off, the organiser publishes the next round, already drafted, and it goes again.
5. Leaving, players say how their games were: too easy, just right or too hard.
6. After the session, the Review screen suggests grade changes from that feedback and from the organiser's own changes to the draws. Nothing changes until an organiser approves it.

## What makes a good draw

For each round AceDraw tries thousands of draws and keeps the best. It weighs:

- **Fair sit-outs, before anything else.** When there are more players than places, nobody sits out a second time while others haven't sat out once, and those who sat out recently go on first.
- **Close games.** The two pairs on a court are as even as their grades allow, and nobody is far above or below the others on their court unless they've said they're happy to be.
- **New partners and opponents.** Every match is remembered, so the draw avoids recent repeat partners most and repeat opponents next, across weeks as well as tonight.
- **What each player likes.** Relaxed or hard-fought games, mixed or men's and women's doubles, playing with stronger or newer players, and singles when a court is free.
- **The organiser's requests.** Keep two players together or apart, or keep someone on one court.

Grades run from A1 down to C3. A new player's grade starts from their answers to the sign-up questions and stays provisional until an organiser confirms it.

## Offline by design

The clubhouse has no internet and no Wi-Fi, so AceDraw runs entirely on the club PC: the database, the draws, the screens (connected by cable), and the optional AI assistant and voice typing. Nothing is sent anywhere, and new versions go over on a USB stick.

## Screens

- **Check in**: everyone on the club list, A to Z. Players tap their name to check in; the letters jump down the list and typing narrows it. The screen stays where it is after a check-in (and goes back to the top after a minute without use), and the welcome message has an Undo for a wrong tap. Messages show one at a time just under the menu bar, or inside a dialog under its title, and clear when you change screen. New players add themselves once, in three short steps: their name; three questions (how often they play now, any competition, how they rally, plus when they last competed if they have, since competition from over 5 years ago counts less), which set a starting grade for an organiser to confirm; then a check of it all. They can describe their tennis in their own words instead, typed or (with voice typing) spoken, and the AI assistant fills in what they made clear, for them to check. The check also asks, optionally, whether they'd like mixed doubles and their gender (which the draw needs for mixed, men's and ladies' doubles), with the rest of the games they like (relaxed or hard-fought, who with, singles) a tap away; Change for today offers them again later. Someone who answered the questions beforehand on the [sign-up page for phones](#signing-up-on-a-phone) taps **Have a sign-up code?** instead, types their name and code, and goes straight to the check. **Change for today**, on the welcome message or by tapping your name again, asks for relaxed or hard-fought games, who you're happy to play, or no singles, for this session only; the profile stays as it is, and "Change what you usually like" changes it for every session. Leaving asks how their games were, with room for a comment. **Tell the organisers something** takes a note from any player at any time, here today or not. At a juniors-only session the list shows juniors only, and at an adults-only one, adults only.
- **Organiser** (PIN): the next round's draw. The strip at the top shows today's kind of session, which can be changed there. Drag a player onto another (or tap two) to swap them, and drag a court's top bar to move the whole match to another court; warnings update as you go. Lock a court to keep it when you redraw, or press Fix to make the single best swap for a court. Tap the link between two partners to keep them together when you redraw the rest; their court and opponents can still change, and Fix leaves them be. **Undo** (or Ctrl+Z) takes back the last change, one at a time, including Redraw and Start over. Once someone checks in or out the draft updates, and Undo starts afresh from there. Publish puts the draw on the board, where it says "Head to your court"; once everyone is on court, press **Start the timer** and the countdown begins. **Requests** above the courts keep two players together as partners, keep two apart, or keep someone on one court today; type a note and the AI assistant turns it into requests for you to confirm. A note can also say who's happy to play singles today, or not ("Ana can play singles against Ben"): that goes in as their change for today. Singles is only for players who've said yes to it, so when people sit out with courts free, the desk says so under Sitting out, and tapping those happy to play singles today puts two of them on a free court.
- **Review** (PIN): after each session, suggested grade changes with their reasons, from six weeks of check-out feedback and the organiser's changes to the draws, and preference changes the AI assistant read in players' comments (such as wanting mixed doubles). The comments themselves are listed too. Nothing changes until an organiser approves. A comment such as "I'm better than my grade" never changes a grade on its own.
- **Players** (PIN): confirm grades (A1 to C3), preferences, WTN, notes and who is a junior. **Profile** shows a player at a glance from the last six weeks: how often they come and on which days, who they play with, how their games felt, grade changes, what they've said, and for someone who added themselves, their answers to the sign-up questions. It's all from the club's records, so nothing in it is guessed.
- **Reports** (PIN): attendance for the last 4 weeks, 3 months, 12 months or ever, for one kind of session or all: players at each session, the busiest days, how often each player came, new players, and regulars not seen lately. **Save player totals** and **Save every check-in** write a spreadsheet that opens in Excel. **How the draws are going** measures the same sessions against the product brief's targets: time from the bell to the next draw, changes by hand, repeat partners, fair sit-outs, two lopsided games in a row and how many players said their games were "just right", with each session in a table.
- **Settings** (PIN): kinds of session, courts and their surfaces, screens, club name, club logo, colours, the AI assistant, voice typing and the organiser PIN. Setting a PIN shows a recovery code, once, to keep away from the desk: **Forgot the PIN?** on the PIN screen takes it and sets a new PIN (with a new code). If the code is lost too, see [Forgotten PIN](#forgotten-pin).
- **Board**: what the players see. Each court is drawn as a court, synthetic or hard, with each pair on their own side of the net, in first names (with a surname initial where two people share a first name). When a round goes up the names walk onto their courts under big court numbers; once the timer starts the time left takes the top of the screen, with a ball rolling along a line under it, and for the last 2 minutes it turns orange and says "Last 2 minutes"; at time the bell rings and swings with "Finish your point and come off court". Before the first round, and between rounds, a ball rallies across a court beside the number checked in: the board goes back to it a minute after the bell, or as soon as the organiser starts changing the next draft.
- **Outdoor board**: the same draw for a big screen by the courts, as a map: the courts side by side in the order they sit (Settings → Screens says whether court 1 is on the left or the right), names in type as large as the courts allow. Big court numbers while players find their court, then the time left across the top third of the screen, turning red (yellow on dark) with "Last 2 minutes" at the end. Light for sunshine or dark for shade. It shows the bell at time but leaves the ringing to the inside board.

## Kinds of session

Settings → Sessions lists the kinds of session the club runs, such as Scheduled Play and Juniors. Each has a name, who it's for (everyone, adults only or juniors only), its round length, its courts and its usual days and times. When the first player checks in, AceDraw picks the kind whose usual time it is (from an hour before it starts until it ends), or the default when none fits. The organiser can change it on the Organiser screen, before anyone checks in or during the session. Each new session starts with its own courts open, so a court closed for juniors on Saturday morning is open again for the afternoon.

## The players' boards

AceDraw opens the desk (check-in and organiser) and the inside board, and the outdoor board when it has a screen.

- With a TV or second monitor connected and Windows set to **Extend** (press Windows+P), the inside board opens full screen on it. A third screen gets the outdoor board. Plugging a screen in later moves the boards across.
- Settings → Screens says which board shows on which screen, and whether the outdoor board is light or dark. **Open the outdoor board** opens it in a window to try it.
- With one screen, the board opens in its own window: find **AceDraw board** on the taskbar, or press **Show board** on the top bar.
- **Show board** brings the board back if it was closed or hidden. **F11** switches full screen on and off; **Escape** leaves it.

## Club logo and colours

Settings → Club logo takes a PNG, JPEG, WebP or SVG up to 2 MB. It's stored in the club database, so it goes into the backups too. The top bar and the board are dark, so use a white or light version of the logo. Settings → Colours switches between court green and the club's navy and gold.

The club's logo belongs to the club and isn't in this repository; choose it on the club PC.

## The AI assistant

A small language model (Qwen3.5 4B) that [Ollama](https://ollama.com) runs on the club PC. AceDraw only talks to it on the PC itself (127.0.0.1): nothing goes over the internet. It suggests and a person confirms, and the draw never waits for it. Without it, everything works the same and you fill things in by hand.

To set it up on a PC with the internet:

1. Install Ollama for Windows from ollama.com.
2. Open AceDraw → Settings → AI assistant. AceDraw starts Ollama if it isn't running. Press **Download the model** (about 3 GB).
3. When it says **Ready**, press **Try it**.

The clubhouse has no internet, so the club PC gets the model on a USB stick: see the kit under Installing on Windows.

It wants about 16 GB of memory and is switched off by default on smaller PCs. It doesn't need a graphics card: on a recent laptop it answers in about 6 seconds on the processor alone, under a second with a graphics card. The larger `qwen3.5:9b` was no more accurate on AceDraw's jobs and took twice as long; pick another downloaded model in Settings if you want to try one.

## Signing up on a phone

On the first night most members are new to AceDraw at once, and the check-in screen takes one person at a time. So members can sign up before they come: `npm run signup-page -- --club "Club name" [--logo <file>]` builds the sign-up page for phones into one file, `release/signup/index.html`, to put on the club's website and share the address of (in a newsletter, or as a QR code on the noticeboard and by the desk). It asks the same questions as the check-in screen and gives back a 5-character code that holds the answers, with a check character that catches a mistyped or swapped character. It sends nothing anywhere and loads nothing else, so the clubhouse needs no internet: the answers stay on the phone until the member types the code at check-in, under **Have a sign-up code?**. They see their answers there before they add themselves. Members can also answer on their phone while they queue, over mobile data. Codes already given out keep working in later versions (see `src/shared/signupCode.ts`).

## Voice typing

In **Tell the organisers something**, and in **Tell us in words** when a new player signs up, players can press **Speak instead** and say it. It's written down on the club PC by [whisper.cpp](https://github.com/ggml-org/whisper.cpp) with the small English Whisper model (about 60 MB), separate from the AI assistant: it needs no internet, no Ollama and no graphics card, and the recording is deleted as soon as it's written down. The player checks the words and can change them before sending. It needs a microphone; without one, or without the speech files, the button doesn't show.

`npm run speech` downloads the two parts into `vendor/speech` (not in the repository), checking each against a pinned SHA-256. `npm run dist` runs it first, so the installer carries them. `ACEDRAW_TEST_SPEECH=1 npx vitest run src/main/speech.test.ts` tries them on a short recorded sentence.

## Installing on Windows

`npm run dist` builds `release/AceDraw-Setup-<version>.exe`. Run it on the club PC; it adds AceDraw to the Start menu and the desktop. The installer isn't code-signed yet, so Windows SmartScreen will warn the first time: choose **More info**, then **Run anyway**.

The clubhouse has no internet, so everything goes over on a USB stick. `npm run kit -- <folder>` gathers it into one folder: the installer (voice typing is inside it), the AI assistant's model laid out as Ollama keeps it, and a READ-ME-FIRST.txt with the steps for the club PC. Add `--logo <file>` for the club's logo and `--ollama <OllamaSetup.exe>` for Ollama's installer from ollama.com. Copy the folder onto the stick. The club PC starts with an empty database: don't copy a test database across.

## Forgotten PIN

If nobody has the PIN or its recovery code, someone with access to the club PC's files can clear it: close AceDraw, make a file called `reset-organiser-pin.txt` (it can be empty) in `%APPDATA%\AceDraw`, and start AceDraw again. The PIN is cleared, the file is deleted, and Settings says the PIN was cleared until a new one is set. Anyone who can reach those files could change the database anyway, so this opens nothing new. The same steps are in the USB kit's READ-ME-FIRST.txt.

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

Data lives in `acedraw.db` in the app's data folder (`%APPDATA%\AceDraw` on Windows). A copy goes into `backups` there once a day and at the end of each night; the newest 30 are kept.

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

To try AceDraw with a realistic club (48 members and 14 juniors, six weeks of past sessions drawn by the engine, including Saturday juniors, and 22 people checked in tonight), fill a test database. It makes a backup first, in `backups` next to the database. Don't use it on the club's real database:

```sh
npm run seed -- --db ./tmp-data/acedraw.db
npm run seed -- --db ./tmp-data/acedraw.db --members 60 --weeks 8 --tonight 26 --theme navy --logo path/to/logo.png
```

Close AceDraw before seeding the database it is using, or restart it afterwards.

To screenshot the screens that need weeks of history (reports, kinds of session, juniors and the outdoor board), run the capture on a seeded data folder with `ACEDRAW_CAPTURE_SEEDED=1` as well.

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

## Licence

Copyright (c) 2026 sakthiharisht. All rights reserved. The code is public so it can be read, but it isn't open source: using, copying or changing it needs permission. Avonhead Tennis Club may install and use it. See [LICENSE](LICENSE), and [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt) for the parts that come from others under their own licences.
