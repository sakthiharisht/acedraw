/**
 * The AI assistant: a small language model that Ollama runs on this PC.
 *
 * - Nothing leaves the clubhouse. It only ever talks to Ollama on 127.0.0.1.
 * - It suggests; a person confirms. Every answer goes back to a screen for
 *   someone to check before anything is saved.
 * - Draws never wait for it, and the app works the same without it.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { totalmem } from 'node:os';
import { join } from 'node:path';
import type { AiState, AiStatus } from '../../shared/types';

export const OLLAMA_URL = 'http://127.0.0.1:11434';
/** Qwen3.5 4B: as accurate as the 9B on AceDraw's jobs, twice as fast, and quick enough without a graphics card. */
export const DEFAULT_MODEL = 'qwen3.5:4b';
/** The assistant wants about 16 GB of memory; such PCs report a little under 16. */
export const ENOUGH_MEMORY_GB = 15;

export interface AiSettings {
  enabled: boolean;
  model: string;
}

/** One job for the model: instructions, the words to read, the JSON shape to answer in, and how to read the answer. */
export interface AiTask<T> {
  system: string;
  text: string;
  schema: object;
  read: (answer: unknown) => T;
}

type Fetch = typeof fetch;

export const memoryGb = (): number => Math.round((totalmem() / 2 ** 30) * 10) / 10;

export function defaultAiSettings(): AiSettings {
  return { enabled: memoryGb() >= ENOUGH_MEMORY_GB, model: DEFAULT_MODEL };
}

/** Where the Ollama installer puts it on Windows, if it's there. */
export function findOllama(env = process.env): string | null {
  const places = [
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs', 'Ollama', 'ollama.exe'),
    env.ProgramFiles && join(env.ProgramFiles, 'Ollama', 'ollama.exe'),
  ];
  return places.find((p): p is string => !!p && existsSync(p)) ?? null;
}

export class Assistant {
  private status: AiStatus;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly listeners = new Set<(status: AiStatus) => void>();
  private triedStarting = false;
  private pulling: number | null = null;
  private checking: Promise<AiStatus> | null = null;

  constructor(
    private readonly settings: () => AiSettings,
    private readonly options: { fetch?: Fetch; findOllama?: () => string | null; startOllama?: (exe: string) => void } = {},
  ) {
    const { enabled, model } = settings();
    this.status = { state: enabled ? 'not-running' : 'off', enabled, model, models: [], memoryGb: memoryGb(), pulling: null };
  }

  /** Checks now and then every half minute, so the screens know whether to offer it. */
  start(): void {
    void this.check();
    this.timer = setInterval(() => void this.check(), 30_000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  current(): AiStatus {
    return this.status;
  }

  onStatus(listener: (status: AiStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Finds out whether Ollama is there, running, and has the model. Starts Ollama once if it's installed but not running. */
  check(): Promise<AiStatus> {
    this.checking ??= this.look().finally(() => (this.checking = null));
    return this.checking;
  }

  private async look(): Promise<AiStatus> {
    const { enabled, model } = this.settings();
    const base = { enabled, model, memoryGb: memoryGb(), pulling: this.pulling };
    if (!enabled) return this.set({ ...base, state: 'off', models: [] });
    try {
      const res = await this.fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(3000) });
      const body = (await res.json()) as { models?: { name: string }[] };
      const models = (body.models ?? []).map((m) => m.name).sort();
      const had = this.status.state;
      const next = this.set({ ...base, state: hasModel(models, model) ? 'ready' : 'no-model', models });
      if (had !== 'ready' && next.state === 'ready') void this.warmUp();
      return next;
    } catch {
      const exe = (this.options.findOllama ?? findOllama)();
      if (!exe) return this.set({ ...base, state: 'not-installed', models: [] });
      if (!this.triedStarting) {
        this.triedStarting = true;
        (this.options.startOllama ?? startOllama)(exe);
        setTimeout(() => void this.check(), 4000).unref?.();
      }
      return this.set({ ...base, state: 'not-running', models: [] });
    }
  }

  /** Runs one job. Throws a message fit for the screen if the assistant can't answer. */
  async ask<T>(task: AiTask<T>, timeoutMs = 60_000): Promise<T> {
    if (this.status.state !== 'ready') await this.check();
    if (this.status.state !== 'ready') throw new Error(unavailable(this.status.state));
    let content: string;
    try {
      const res = await this.fetch(`${OLLAMA_URL}/api/chat`, {
        method: 'POST',
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          model: this.status.model,
          stream: false,
          think: false,
          format: task.schema,
          keep_alive: '30m',
          options: { temperature: 0 },
          messages: [
            { role: 'system', content: task.system },
            { role: 'user', content: task.text },
          ],
        }),
      });
      if (!res.ok) throw new Error(`Ollama answered ${res.status}`);
      content = ((await res.json()) as { message?: { content?: string } }).message?.content ?? '';
    } catch (error) {
      void this.check();
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      throw new Error(timedOut ? 'The AI assistant took too long to answer. Fill it in by hand this time.' : "The AI assistant didn't answer. Fill it in by hand this time.");
    }
    try {
      return task.read(JSON.parse(content));
    } catch {
      throw new Error("The AI assistant's answer didn't make sense. Fill it in by hand this time.");
    }
  }

  /** Downloads the model (about 3 GB; needs the internet once), reporting progress through the status. */
  async pull(): Promise<void> {
    if (this.pulling !== null) return;
    const { model } = this.settings();
    this.pulling = 0;
    this.set({ ...this.status, pulling: 0 });
    try {
      const res = await this.fetch(`${OLLAMA_URL}/api/pull`, { method: 'POST', body: JSON.stringify({ model, stream: true }) });
      if (!res.ok || !res.body) throw new Error(`Ollama answered ${res.status}`);
      const decoder = new TextDecoder();
      let buffered = '';
      let lastShown = 0;
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        buffered += decoder.decode(chunk, { stream: true });
        const lines = buffered.split('\n');
        buffered = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.trim()) continue;
          const step = JSON.parse(line) as { error?: string; total?: number; completed?: number };
          if (step.error) throw new Error(step.error);
          if (step.total && step.completed !== undefined) {
            this.pulling = step.completed / step.total;
            if (this.pulling - lastShown >= 0.01) {
              lastShown = this.pulling;
              this.set({ ...this.status, pulling: this.pulling });
            }
          }
        }
      }
    } catch (error) {
      throw new Error(`Couldn't download the model: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.pulling = null;
      await this.check();
    }
  }

  /** Loads the model into memory so the first real question is quick. */
  private async warmUp(): Promise<void> {
    try {
      await this.fetch(`${OLLAMA_URL}/api/chat`, {
        method: 'POST',
        signal: AbortSignal.timeout(120_000),
        body: JSON.stringify({ model: this.status.model, stream: false, think: false, keep_alive: '30m', messages: [], options: { num_predict: 1 } }),
      });
    } catch {
      // Only a head start; the first question loads it anyway.
    }
  }

  private fetch(url: string, init?: RequestInit): Promise<Response> {
    return (this.options.fetch ?? fetch)(url, init);
  }

  private set(next: AiStatus): AiStatus {
    const changed = JSON.stringify(next) !== JSON.stringify(this.status);
    this.status = next;
    if (changed) for (const listener of this.listeners) listener(next);
    return next;
  }
}

function hasModel(models: string[], model: string): boolean {
  const withTag = model.includes(':') ? model : `${model}:latest`;
  return models.includes(withTag);
}

function startOllama(exe: string): void {
  try {
    spawn(exe, ['serve'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } catch {
    // Reported as "not running" in Settings.
  }
}

export function unavailable(state: AiState): string {
  switch (state) {
    case 'off':
      return 'The AI assistant is switched off in Settings.';
    case 'not-installed':
      return "The AI assistant isn't installed on this PC.";
    case 'not-running':
      return "The AI assistant isn't running.";
    case 'no-model':
      return "The AI assistant's model hasn't been downloaded yet.";
    default:
      return '';
  }
}
