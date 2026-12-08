import { describe, expect, it } from 'vitest';
import { Assistant, type AiTask } from './assistant';
import { matchCourt, matchPlayer, profileTask, readNote } from './tasks';

const here = [
  { id: 'bob', name: 'Bob Smith' },
  { id: 'ann', name: 'Ann Taylor' },
  { id: 'annie', name: 'Annie Ngata' },
  { id: 'tom', name: 'Tom Jones' },
  { id: 'tomw', name: 'Tom Wilson' },
];
const everyone = [...here, { id: 'kiri', name: 'Kiri Ross' }];
const courts = [1, 2, 3].map((n) => ({ id: `c${n}`, name: `Court ${n}` }));

describe('matching names and courts', () => {
  it('matches full names, and first names only one person has', () => {
    expect(matchPlayer('bob smith', here, everyone)?.id).toBe('bob');
    expect(matchPlayer('Ann', here, everyone)?.id).toBe('ann');
    expect(matchPlayer('Kiri', here, everyone)?.id).toBe('kiri');
    expect(matchPlayer('Tom', here, everyone)).toBeNull();
    expect(matchPlayer('Bob Jones', here, everyone)).toBeNull();
  });

  it('matches courts by name or number', () => {
    expect(matchCourt('Court 2', courts)?.id).toBe('c2');
    expect(matchCourt('court 3', courts)?.id).toBe('c3');
    expect(matchCourt('1', courts)?.id).toBe('c1');
    expect(matchCourt('the far court', courts)).toBeNull();
  });
});

describe('reading a note', () => {
  it('turns what the model found into rules, and says what it could not use', () => {
    const reading = readNote(
      {
        rules: [
          { kind: 'court', players: ['Bob Smith'], court: 'Court 1', always: false, words: 'keep Bob on court 1' },
          { kind: 'partners', players: ['Ann Taylor', 'Kiri'], court: null, always: true, words: 'Ann and Kiri always together' },
          { kind: 'apart', players: ['Tom', 'Bob Smith'], court: null, always: false, words: 'Tom away from Bob' },
          { kind: 'other', players: ['Annie Ngata'], court: null, always: false, words: 'Annie leaves at 11' },
        ],
      },
      here,
      everyone,
      courts,
    );
    expect(reading.rules).toEqual([
      { kind: 'court', players: ['bob'], courtId: 'c1', today: true, note: 'keep Bob on court 1' },
      { kind: 'partners', players: ['ann', 'kiri'], courtId: null, today: false, note: 'Ann and Kiri always together' },
    ]);
    expect(reading.leftOver).toEqual([
      'Couldn\'t tell who "Tom" is in "Tom away from Bob". Add it by hand.',
      '"Annie leaves at 11" isn\'t something the draw can do. Keep it in mind when you check the draw.',
    ]);
  });

  it('reads singles today, or not, for players here', () => {
    const reading = readNote(
      {
        rules: [
          { kind: 'singles', players: ['Bob Smith', 'Ann'], court: null, always: false, words: 'Bob can play singles against Ann today' },
          { kind: 'no-singles', players: ['Annie Ngata', 'Bob Smith'], court: null, always: false, words: 'no singles for Annie' },
          { kind: 'singles', players: ['Kiri'], court: null, always: false, words: 'Kiri fancies singles' },
        ],
      },
      here,
      everyone,
      courts,
    );
    expect(reading.rules).toEqual([]);
    expect(reading.singles).toEqual([
      { playerId: 'bob', singles: true, note: 'Bob can play singles against Ann today' },
      { playerId: 'ann', singles: true, note: 'Bob can play singles against Ann today' },
      { playerId: 'annie', singles: false, note: 'no singles for Annie' },
    ]);
    // A change for today is only for someone here.
    expect(reading.leftOver).toEqual(["Kiri Ross isn't checked in, so singles today can't be set for them yet."]);
  });

  it('needs two different players for a pair rule', () => {
    const reading = readNote({ rules: [{ kind: 'partners', players: ['Bob Smith', 'bob smith'], court: null, always: false, words: 'x' }] }, here, everyone, courts);
    expect(reading.rules).toEqual([]);
    expect(reading.leftOver).toHaveLength(1);
  });
});

describe('a new player\'s words', () => {
  it('keeps only what they said', () => {
    const guess = profileTask('x').read({
      lastCompeted: { words: 'until last season', answer: 'recent' },
      competition: { words: 'interclub', answer: 'lower' },
      often: { words: '', answer: 'weekly' },
      rally: { words: 'hit hard', answer: 'brilliant' },
      playWithStronger: true,
      playWithWeaker: null,
      gameStyle: 'social',
      singles: null,
      doublesFormat: 'mixed',
      note: ' back after a knee operation ',
    });
    expect(guess).toEqual({
      answers: { lastCompeted: 'recent', competition: 'lower' },
      playWithStronger: true,
      gameStyle: 'social',
      mixed: true,
      note: 'back after a knee operation',
    });
  });

  it('keeps "when" only with competition they have played', () => {
    const read = (competition: string | null) =>
      profileTask('x').read({
        competition: { words: competition ? 'some words' : '', answer: competition },
        lastCompeted: { words: 'twenty years ago', answer: 'over-10' },
        playWithStronger: null,
        playWithWeaker: null,
        gameStyle: null,
        singles: null,
        doublesFormat: null,
        note: '',
      });
    expect(read('top').answers).toEqual({ competition: 'top', lastCompeted: 'over-10' });
    expect(read('none').answers).toEqual({ competition: 'none' });
    expect(read(null).answers).toBeUndefined();
  });

  it('asks the model for an answer to every starting question', () => {
    const schema = profileTask('x').schema as { properties: Record<string, unknown>; required: string[] };
    expect(schema.required).toEqual(expect.arrayContaining(['often', 'competition', 'rally', 'lastCompeted']));
    expect(schema.required).not.toContain('years');
    expect(schema.properties.rally).toMatchObject({
      properties: { answer: { anyOf: [{ type: 'string', enum: ['learning', 'steady', 'strong', 'advanced'] }, { type: 'null' }] } },
    });
  });
});

function reply(body: unknown, ok = true): Response {
  return { ok, status: ok ? 200 : 500, json: async () => body } as Response;
}

describe('the assistant', () => {
  const task: AiTask<string> = { system: 's', text: 't', schema: {}, read: (a) => (a as { x: string }).x };

  it('is ready when Ollama has the model, and answers', async () => {
    const asked: string[] = [];
    const ai = new Assistant(() => ({ enabled: true, model: 'qwen3.5:4b' }), {
      fetch: (async (url: string) => {
        asked.push(url);
        if (url.endsWith('/api/tags')) return reply({ models: [{ name: 'qwen3.5:4b' }] });
        return reply({ message: { content: '{"x":"hello"}' } });
      }) as typeof fetch,
    });
    expect((await ai.check()).state).toBe('ready');
    expect(await ai.ask(task)).toBe('hello');
    expect(asked.every((u) => u.startsWith('http://127.0.0.1:11434/'))).toBe(true);
  });

  it('says when the model is missing, Ollama is missing, or it is switched off', async () => {
    const noModel = new Assistant(() => ({ enabled: true, model: 'qwen3.5:4b' }), {
      fetch: (async () => reply({ models: [{ name: 'llama3:latest' }] })) as unknown as typeof fetch,
    });
    expect((await noModel.check()).state).toBe('no-model');
    await expect(noModel.ask(task)).rejects.toThrow("hasn't been downloaded");

    const missing = new Assistant(() => ({ enabled: true, model: 'qwen3.5:4b' }), {
      fetch: (async () => {
        throw new Error('ECONNREFUSED');
      }) as typeof fetch,
      findOllama: () => null,
    });
    expect((await missing.check()).state).toBe('not-installed');

    let started = 0;
    const stopped = new Assistant(() => ({ enabled: true, model: 'qwen3.5:4b' }), {
      fetch: (async () => {
        throw new Error('ECONNREFUSED');
      }) as typeof fetch,
      findOllama: () => 'ollama.exe',
      startOllama: () => started++,
    });
    expect((await stopped.check()).state).toBe('not-running');
    await stopped.check();
    expect(started).toBe(1);
    stopped.stop();

    const off = new Assistant(() => ({ enabled: false, model: 'qwen3.5:4b' }), { fetch: (() => Promise.reject(new Error('no'))) as typeof fetch });
    expect((await off.check()).state).toBe('off');
  });

  it('turns a bad answer into a message for the screen', async () => {
    const ai = new Assistant(() => ({ enabled: true, model: 'qwen3.5:4b' }), {
      fetch: (async (url: string) =>
        url.endsWith('/api/tags') ? reply({ models: [{ name: 'qwen3.5:4b' }] }) : reply({ message: { content: 'not json' } })) as typeof fetch,
    });
    await expect(ai.ask(task)).rejects.toThrow("didn't make sense");
  });
});
