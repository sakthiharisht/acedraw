/**
 * The assistant's jobs. Each one is instructions, a JSON shape the model must
 * answer in (Ollama holds it to the shape), and code that checks the answer.
 * Names and courts are matched here, not by the model.
 */
import type { CourtId, PlayerId, PlayerPreferences } from '../../engine';
import { STARTING_QUESTIONS } from '../../shared/rating';
import type { NewRule, NoteReading, ProfileGuess, StartingAnswers } from '../../shared/types';
import type { AiTask } from './assistant';

const nullable = (schema: object) => ({ anyOf: [schema, { type: 'null' }] });

// A new player's words, for the sign-up form

const PROFILE_SCHEMA = {
  type: 'object',
  properties: {
    // Each starting question comes with the player's own words that answer it: quoting first keeps a small model from inventing answers.
    ...Object.fromEntries(
      STARTING_QUESTIONS.map((q) => [
        q.key,
        {
          type: 'object',
          properties: { words: { type: 'string' }, answer: nullable({ type: 'string', enum: q.options.map((o) => o.value) }) },
          required: ['words', 'answer'],
        },
      ]),
    ),
    playWithStronger: nullable({ type: 'boolean' }),
    playWithWeaker: nullable({ type: 'boolean' }),
    gameStyle: nullable({ type: 'string', enum: ['competitive', 'social', 'either'] }),
    singles: nullable({ type: 'boolean' }),
    doublesFormat: nullable({ type: 'string', enum: ['any', 'mixed', 'same-gender'] }),
    note: { type: 'string' },
  },
  required: [...STARTING_QUESTIONS.map((q) => q.key), 'playWithStronger', 'playWithWeaker', 'gameStyle', 'singles', 'doublesFormat', 'note'],
};

const PROFILE_SYSTEM = `You help a new member of a tennis club sign up for social doubles. Read what they say about their tennis and fill in their profile.
Answer with JSON only. Use null for anything they don't say. Never guess: the player checks every answer.
often, competition, rally and lastCompeted: for each, words = their own words that answer it, copied exactly, or "" if they say nothing about it; answer = null when words is "". The same words can answer several: "total beginner" answers competition and rally; "back after a knee op" answers often; "played premier interclub 20 years ago" answers competition and lastCompeted.
competition: the highest competition they have played. none = never, or a total beginner; lower = club tournaments, or interclub with no grade given; middle = mid-grade interclub, such as division 2 or 3; top = premier or top-grade interclub, representative or higher.
lastCompeted: when they last played competition, only if they have. recent = now, or in the last 5 years; 5-10 = 5 to 10 years ago; over-10 = more than 10 years ago, or at school or university long ago. "Years ago" with no number doesn't say which: null.
often: how often they play now. rarely = rarely, or getting back after a break or injury; weekly = about once a week; more = two or more times a week.
rally: how they hit or rally. learning = still learning to keep the ball going, or a total beginner; steady = steady at an easy pace; strong = pace or placement; advanced = pace, spin and control together.
Exercise, fun or an injury alone says nothing about these.
playWithStronger / playWithWeaker: whether they're happy to share a court with stronger or weaker (newer) players. Happy to play anyone, or don't mind who with, means true for both.
gameStyle: competitive = wants hard-fought games; social = relaxed games for fun or exercise; either = says they don't mind.
singles: only if they mention singles.
doublesFormat: mixed = wants mixed doubles; same-gender = wants men's or women's doubles only; any = says they don't mind the format.
note: anything else the organisers should know for the draw, such as an injury or a partner they come with, in a few plain words; "" if nothing.`;

interface ProfileAnswer extends Partial<Record<keyof StartingAnswers, { words?: string; answer?: string | null } | null>> {
  playWithStronger: boolean | null;
  playWithWeaker: boolean | null;
  gameStyle: 'competitive' | 'social' | 'either' | null;
  singles: boolean | null;
  doublesFormat: 'any' | 'mixed' | 'same-gender' | null;
  note: string;
}

export function profileTask(words: string): AiTask<ProfileGuess> {
  return {
    system: PROFILE_SYSTEM,
    text: words.trim().slice(0, 1000),
    schema: PROFILE_SCHEMA,
    read: (answer) => {
      const a = answer as ProfileAnswer;
      const guess: ProfileGuess = {};
      const answers: Record<string, string> = {};
      for (const q of STARTING_QUESTIONS) {
        // An answer counts only with the words it came from.
        const said = a[q.key];
        const option = q.options.find((o) => o.value === said?.answer);
        if (option && said?.words?.trim()) answers[q.key] = option.value;
      }
      // "When" only goes with competition they have played.
      if (!answers.competition || answers.competition === 'none') delete answers.lastCompeted;
      if (Object.keys(answers).length > 0) guess.answers = answers as Partial<StartingAnswers>;
      if (typeof a.playWithStronger === 'boolean') guess.playWithStronger = a.playWithStronger;
      if (typeof a.playWithWeaker === 'boolean') guess.playWithWeaker = a.playWithWeaker;
      if (a.gameStyle === 'competitive' || a.gameStyle === 'social' || a.gameStyle === 'either') guess.gameStyle = a.gameStyle;
      if (typeof a.singles === 'boolean') guess.singles = a.singles;
      if (a.doublesFormat === 'mixed') guess.mixed = true;
      if (a.doublesFormat === 'same-gender') guess.mixed = false;
      const note = typeof a.note === 'string' ? a.note.trim().slice(0, 200) : '';
      if (note) guess.note = note;
      return guess;
    },
  };
}

// An organiser's note, for the draw

export interface NamedPlayer {
  id: PlayerId;
  name: string;
}
export interface NamedCourt {
  id: CourtId;
  name: string;
}

const NOTE_SCHEMA = {
  type: 'object',
  properties: {
    rules: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['partners', 'apart', 'court', 'singles', 'no-singles', 'other'] },
          players: { type: 'array', items: { type: 'string' } },
          court: nullable({ type: 'string' }),
          always: { type: 'boolean' },
          words: { type: 'string' },
        },
        required: ['kind', 'players', 'court', 'always', 'words'],
      },
    },
  },
  required: ['rules'],
};

interface NoteAnswer {
  rules: { kind: string; players: string[]; court: string | null; always: boolean; words: string }[];
}

export function noteTask(note: string, here: NamedPlayer[], everyone: NamedPlayer[], courts: NamedCourt[]): AiTask<NoteReading> {
  const system = `You turn a tennis club organiser's note into rules for the doubles draw. Answer with JSON only.
Players here today: ${here.map((p) => p.name).join(', ') || 'nobody yet'}.
Courts: ${courts.map((c) => c.name).join(', ')}.
Rule kinds:
- partners: two players who should play on the same team.
- apart: two players who should not be on the same court.
- court: keep one player on one court today; court is the court's name as listed.
- singles: players happy to play singles today if a court is free, such as "Ana can play singles against Ben": players lists everyone named for singles.
- no-singles: players who don't want singles today.
- other: anything else, such as someone leaving early. The draw can't do these.
players: full names exactly as listed. A name not listed: write it as the note does.
always: true only if the note says it should apply every session from now on.
words: the part of the note the rule comes from.`;
  return {
    system,
    text: note.trim().slice(0, 1000),
    schema: NOTE_SCHEMA,
    read: (answer) => readNote(answer as NoteAnswer, here, everyone, courts),
  };
}

export function readNote(answer: NoteAnswer, here: NamedPlayer[], everyone: NamedPlayer[], courts: NamedCourt[]): NoteReading {
  const rules: NewRule[] = [];
  const singles: NoteReading['singles'] = [];
  const leftOver: string[] = [];
  for (const r of answer.rules ?? []) {
    const words = (r.words ?? '').trim();
    if (r.kind === 'singles' || r.kind === 'no-singles') {
      // A change for today, so only for someone here. Not someone already listed.
      for (const name of r.players ?? []) {
        const player = matchPlayer(name, here, everyone);
        if (!player) leftOver.push(`Couldn't tell who "${name}" is${words ? ` in "${words}"` : ''}. Add it by hand.`);
        else if (!here.some((p) => p.id === player.id)) leftOver.push(`${player.name} isn't checked in, so singles today can't be set for them yet.`);
        else if (!singles.some((s) => s.playerId === player.id)) singles.push({ playerId: player.id, singles: r.kind === 'singles', note: words || undefined });
      }
      continue;
    }
    if (r.kind !== 'partners' && r.kind !== 'apart' && r.kind !== 'court') {
      if (words) leftOver.push(`"${words}" isn't something the draw can do. Keep it in mind when you check the draw.`);
      continue;
    }
    const found = (r.players ?? []).map((name) => ({ name, player: matchPlayer(name, here, everyone) }));
    const unknown = found.filter((f) => !f.player).map((f) => f.name);
    if (unknown.length > 0) {
      leftOver.push(`Couldn't tell who ${unknown.map((n) => `"${n}"`).join(' and ')} ${unknown.length === 1 ? 'is' : 'are'}${words ? ` in "${words}"` : ''}. Add it by hand.`);
      continue;
    }
    const players = [...new Set(found.map((f) => f.player!.id))];
    if (r.kind === 'court') {
      const court = r.court ? matchCourt(r.court, courts) : null;
      if (players.length !== 1 || !court) {
        leftOver.push(`Couldn't tell which court or who${words ? ` in "${words}"` : ''}. Add it by hand.`);
        continue;
      }
      rules.push({ kind: 'court', players, courtId: court.id, today: true, note: words || undefined });
    } else {
      if (players.length !== 2) {
        leftOver.push(`A ${r.kind === 'partners' ? 'partners' : 'keep-apart'} rule needs two players${words ? `: "${words}"` : ''}. Add it by hand.`);
        continue;
      }
      rules.push({ kind: r.kind, players, courtId: null, today: !r.always, note: words || undefined });
    }
  }
  return { rules, singles, leftOver };
}

/** A full name, or a first name only one person here (or failing that, at the club) has. */
export function matchPlayer(name: string, here: NamedPlayer[], everyone: NamedPlayer[]): NamedPlayer | null {
  const wanted = name.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!wanted) return null;
  for (const group of [here, everyone]) {
    const exact = group.filter((p) => p.name.toLowerCase() === wanted);
    if (exact.length === 1) return exact[0]!;
  }
  if (wanted.includes(' ')) return null;
  for (const group of [here, everyone]) {
    const first = group.filter((p) => p.name.toLowerCase().split(' ')[0] === wanted);
    if (first.length === 1) return first[0]!;
    if (first.length > 1) return null;
  }
  return null;
}

/** "Court 3", "court 3" or "3". */
export function matchCourt(name: string, courts: NamedCourt[]): NamedCourt | null {
  const wanted = name.trim().toLowerCase();
  const exact = courts.find((c) => c.name.toLowerCase() === wanted);
  if (exact) return exact;
  const number = wanted.match(/\d+/)?.[0];
  if (!number) return null;
  const byNumber = courts.filter((c) => c.name.match(/\d+/)?.[0] === number);
  return byNumber.length === 1 ? byNumber[0]! : null;
}

// A player's check-out comment, for their preferences

const COMMENT_SCHEMA = {
  type: 'object',
  properties: {
    playWithStronger: nullable({ type: 'boolean' }),
    playWithWeaker: nullable({ type: 'boolean' }),
    gameStyle: nullable({ type: 'string', enum: ['competitive', 'social', 'either'] }),
    singles: nullable({ type: 'boolean' }),
    doublesFormat: nullable({ type: 'string', enum: ['any', 'mixed', 'same-gender'] }),
  },
  required: ['playWithStronger', 'playWithWeaker', 'gameStyle', 'singles', 'doublesFormat'],
};

const yesNo = (b: boolean) => (b ? 'yes' : 'no');

export function commentTask(comment: string, now: PlayerPreferences): AiTask<Partial<PlayerPreferences>> {
  const system = `A member of a tennis club left a comment for the organisers after social doubles. Decide whether it asks for a lasting change to the kind of games they get.
Their settings now:
- playWithStronger (happy to share a court with stronger players): ${yesNo(now.playWithStronger)}
- playWithWeaker (happy to share a court with weaker or newer players): ${yesNo(now.playWithWeaker)}
- gameStyle (competitive, social or either): ${now.gameStyle}
- singles (plays singles when a court is free): ${yesNo(now.singles)}
- doublesFormat (any, mixed, or same-gender for men's or women's doubles only): ${now.doublesFormat}
Answer with JSON only: the new value of each setting the comment asks to change, and null for every other setting.
Most comments change nothing: thanks, remarks about one game, the courts or the weather. Their level is not a setting: grades come from match results, so "too easy" or "I'm better than my grade" changes nothing here.`;
  return {
    system,
    text: comment.trim().slice(0, 500),
    schema: COMMENT_SCHEMA,
    read: (answer) => {
      const a = answer as Record<string, unknown>;
      const changes: Partial<PlayerPreferences> = {};
      if (typeof a.playWithStronger === 'boolean') changes.playWithStronger = a.playWithStronger;
      if (typeof a.playWithWeaker === 'boolean') changes.playWithWeaker = a.playWithWeaker;
      if (a.gameStyle === 'competitive' || a.gameStyle === 'social' || a.gameStyle === 'either') changes.gameStyle = a.gameStyle;
      if (typeof a.singles === 'boolean') changes.singles = a.singles;
      if (a.doublesFormat === 'any' || a.doublesFormat === 'mixed' || a.doublesFormat === 'same-gender') changes.doublesFormat = a.doublesFormat;
      return changes;
    },
  };
}
