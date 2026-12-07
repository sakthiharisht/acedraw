import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { encodeWav } from '../shared/wav';
import { cleanTranscript, findSpeech, isWav, SPEECH_MODEL, transcribe } from './speech';

const engine = { exe: 'whisper-cli.exe', model: 'model.bin' };
const vendor = join(__dirname, '..', '..', 'vendor', 'speech');

describe('voice typing', () => {
  it('keeps what was said and drops notes about the sound', () => {
    expect(cleanTranscript(' [BLANK_AUDIO]\n No singles for me (wind blowing) this month.\n *coughs* ')).toBe('No singles for me this month.');
    expect(cleanTranscript('[BLANK_AUDIO]')).toBe('');
  });

  it('only takes WAV recordings', () => {
    expect(isWav(encodeWav(new Float32Array(100)))).toBe(true);
    expect(isWav(new Uint8Array(100))).toBe(false);
  });

  it('writes the recording to a folder of its own, passes it to the engine, and removes it after', async () => {
    let seen: string[] = [];
    let file = '';
    const text = await transcribe(engine, encodeWav(new Float32Array(1600)), async (exe, args) => {
      seen = [exe, ...args];
      file = args[args.indexOf('-f') + 1]!;
      expect(existsSync(file)).toBe(true);
      return ' I would love more mixed doubles. [BLANK_AUDIO]\n';
    });
    expect(text).toBe('I would love more mixed doubles.');
    expect(seen).toEqual(expect.arrayContaining(['whisper-cli.exe', '-m', 'model.bin', '-l', 'en', '--no-timestamps']));
    expect(existsSync(file)).toBe(false);
  });

  it('turns away recordings that are not WAV or are too long', async () => {
    const never = async () => 'never';
    await expect(transcribe(engine, new Uint8Array(100), never)).rejects.toThrow(/didn't come through/);
    await expect(transcribe(engine, encodeWav(new Float32Array(16_000 * 100)), never)).rejects.toThrow(/under a minute/);
  });

  it('finds the engine only where both parts are', () => {
    const half = mkdtempSync(join(tmpdir(), 'speech-half-'));
    writeFileSync(join(half, SPEECH_MODEL), '');
    const whole = mkdtempSync(join(tmpdir(), 'speech-whole-'));
    mkdirSync(join(whole, 'bin'));
    writeFileSync(join(whole, 'bin', 'whisper-cli.exe'), '');
    writeFileSync(join(whole, SPEECH_MODEL), '');
    expect(findSpeech([join(tmpdir(), 'no-such-folder'), half])).toBeNull();
    expect(findSpeech([half, whole])).toEqual({ exe: join(whole, 'bin', 'whisper-cli.exe'), model: join(whole, SPEECH_MODEL) });
  });

  // Runs the real engine on a spoken sentence. Only with ACEDRAW_TEST_SPEECH=1, after npm run speech.
  it.runIf(process.env.ACEDRAW_TEST_SPEECH === '1' && existsSync(vendor))('writes down a spoken sentence on this PC', async () => {
    const real = findSpeech([vendor])!;
    const started = Date.now();
    const text = await transcribe(real, new Uint8Array(readFileSync(join(__dirname, 'test-audio', 'no-singles.wav'))));
    console.log(`Heard in ${((Date.now() - started) / 1000).toFixed(1)} s: ${text}`);
    expect(text.toLowerCase()).toMatch(/no singles/);
    expect(text.toLowerCase()).toMatch(/mixed doubles/);
  }, 60_000);
});
