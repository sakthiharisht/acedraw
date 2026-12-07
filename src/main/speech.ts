/**
 * Voice typing: speech to text on this PC, with whisper.cpp and a small
 * English Whisper model (npm run speech fetches both). Nothing leaves the
 * clubhouse, and the recording is deleted as soon as it's written down.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';

export const SPEECH_MODEL = 'ggml-base.en-q5_1.bin';
/** 16 kHz, 16-bit, mono: what the recorder sends. Anything over 90 seconds is turned away. */
const MAX_BYTES = 44 + 16_000 * 2 * 90;
const TIMEOUT_MS = 60_000;
/** Tennis words Whisper should expect, so "mixed doubles" doesn't come out as something else. */
const PROMPT = 'A note for the tennis club organisers about doubles, singles, mixed doubles, partners, courts, rounds or interclub.';

export interface SpeechEngine {
  exe: string;
  model: string;
}

/** The engine in the first of these folders that has both parts, or null if none do. */
export function findSpeech(dirs: string[]): SpeechEngine | null {
  for (const dir of dirs) {
    const exe = join(dir, 'bin', 'whisper-cli.exe');
    const model = join(dir, SPEECH_MODEL);
    if (existsSync(exe) && existsSync(model)) return { exe, model };
  }
  return null;
}

export function speechArgs(engine: SpeechEngine, wav: string, threads = Math.max(1, Math.min(4, cpus().length))): string[] {
  return ['-m', engine.model, '-f', wav, '-l', 'en', '--no-timestamps', '--no-prints', '-t', String(threads), '--prompt', PROMPT];
}

/** What Whisper wrote, without its notes about the sound, such as [BLANK_AUDIO] or (wind blowing). */
export function cleanTranscript(text: string): string {
  return text
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A WAV file starts RIFF....WAVE. */
export function isWav(audio: Uint8Array): boolean {
  const tag = (at: number) => String.fromCharCode(...audio.subarray(at, at + 4));
  return audio.byteLength > 44 && tag(0) === 'RIFF' && tag(8) === 'WAVE';
}

export type RunProcess = (exe: string, args: string[]) => Promise<string>;

/** Writes down what was said. The recording goes in a temporary folder that is removed straight after. */
export async function transcribe(engine: SpeechEngine, audio: Uint8Array, run: RunProcess = runProcess): Promise<string> {
  if (!isWav(audio)) throw new Error("That recording didn't come through. Try again.");
  if (audio.byteLength > MAX_BYTES) throw new Error('That was a long one. Keep it under a minute and try again.');
  const dir = mkdtempSync(join(tmpdir(), 'acedraw-speech-'));
  const wav = join(dir, 'said.wav');
  try {
    writeFileSync(wav, audio);
    return cleanTranscript(await run(engine.exe, speechArgs(engine, wav)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runProcess(exe: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8').on('data', (d: string) => (out += d));
    child.stderr.setEncoding('utf8').on('data', (d: string) => (err += d));
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Writing that down took too long. Try a shorter one, or type it.'));
    }, TIMEOUT_MS);
    child.on('error', (error) => {
      clearTimeout(timer);
      console.warn('Voice typing could not start:', error.message);
      reject(new Error("Voice typing didn't work this time. Type it instead."));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve(out);
      console.warn(`Voice typing stopped with code ${code}:`, err.trim().split('\n').slice(-3).join(' '));
      reject(new Error("Voice typing didn't work this time. Type it instead."));
    });
  });
}
