import { useEffect, useRef, useState } from 'react';
import { encodeWav, resample, SPEECH_RATE } from '../../../shared/wav';
import { api, errorMessage } from '../api';
import { notify } from './toast';

/** Long enough for a few sentences; the recording stops by itself after this. */
const MAX_SECONDS = 60;

interface Recording {
  stop: () => Promise<Uint8Array>;
  cancel: () => void;
}

/** Starts the microphone, keeping the sound and reporting how loud it is. */
async function record(onLevel: (level: number) => void): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const context = new AudioContext({ sampleRate: SPEECH_RATE });
  const source = context.createMediaStreamSource(stream);
  // A script processor is the simplest way to keep raw samples; it's only for a short recording.
  const node = context.createScriptProcessor(4096, 1, 1);
  const chunks: Float32Array[] = [];
  node.onaudioprocess = (e) => {
    const samples = e.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(samples));
    let sum = 0;
    for (const s of samples) sum += s * s;
    onLevel(Math.min(1, Math.sqrt(sum / samples.length) * 6));
  };
  source.connect(node);
  node.connect(context.destination);
  const close = () => {
    node.disconnect();
    source.disconnect();
    for (const track of stream.getTracks()) track.stop();
    void context.close();
  };
  return {
    cancel: close,
    stop: async () => {
      const rate = context.sampleRate;
      close();
      const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
      let at = 0;
      for (const c of chunks) {
        all.set(c, at);
        at += c.length;
      }
      return encodeWav(resample(all, rate, SPEECH_RATE));
    },
  };
}

const MicIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </svg>
);

/**
 * "Speak instead": tap, talk, tap again, and what was said is written down on
 * this PC for the player to check before sending. Nothing is kept.
 */
export function SpeakButton({ onText }: { onText: (text: string) => void }) {
  const [phase, setPhase] = useState<'idle' | 'starting' | 'listening' | 'writing'>('idle');
  const [seconds, setSeconds] = useState(0);
  const [level, setLevel] = useState(0);
  const recording = useRef<Recording | null>(null);

  // Stop the microphone if the dialog closes mid-recording.
  useEffect(() => () => recording.current?.cancel(), []);

  const finish = async () => {
    const current = recording.current;
    if (!current) return;
    recording.current = null;
    setPhase('writing');
    try {
      const text = await api.transcribe(await current.stop());
      if (text) onText(text);
      else notify("We didn't catch that. Try again a little closer to the microphone.", 'info');
    } catch (error) {
      notify(errorMessage(error), 'error');
    } finally {
      setPhase('idle');
      setLevel(0);
    }
  };

  useEffect(() => {
    if (phase !== 'listening') return;
    const started = Date.now();
    const timer = setInterval(() => {
      const s = Math.floor((Date.now() - started) / 1000);
      setSeconds(s);
      if (s >= MAX_SECONDS) void finish();
    }, 250);
    return () => clearInterval(timer);
  }, [phase]);

  const start = async () => {
    setPhase('starting');
    setSeconds(0);
    try {
      recording.current = await record(setLevel);
      setPhase('listening');
    } catch (error) {
      setPhase('idle');
      const name = error instanceof DOMException ? error.name : '';
      notify(
        name === 'NotFoundError' || name === 'NotReadableError'
          ? 'No microphone is working on this PC. Type it instead.'
          : name === 'NotAllowedError'
            ? "The microphone isn't allowed on this PC. Type it instead."
            : errorMessage(error),
        'error',
      );
    }
  };

  if (phase === 'listening') {
    return (
      <button type="button" className="btn speak listening" onClick={() => void finish()}>
        <span className="speak-dot" style={{ transform: `scale(${1 + level * 0.8})` }} aria-hidden="true" />
        <span className="speak-text">
          Listening… <strong>tap when you're done</strong>
        </span>
        <span className="speak-time">
          0:{String(seconds).padStart(2, '0')}
        </span>
      </button>
    );
  }
  return (
    <button type="button" className="btn speak" disabled={phase !== 'idle'} onClick={() => void start()}>
      <MicIcon />
      {phase === 'writing' ? 'Writing it down…' : phase === 'starting' ? 'Starting the microphone…' : 'Speak instead'}
    </button>
  );
}
