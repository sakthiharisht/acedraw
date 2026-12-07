import { describe, expect, it } from 'vitest';
import { encodeWav, resample } from './wav';

describe('recordings for voice typing', () => {
  it('writes 16 kHz, 16-bit, mono WAV', () => {
    const wav = encodeWav(new Float32Array([0, 1, -1, 0.5]));
    const view = new DataView(wav.buffer);
    const text = (at: number) => String.fromCharCode(...wav.subarray(at, at + 4));
    expect([text(0), text(8), text(12), text(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(8);
    expect([1, 2, 3, 4].map((i) => view.getInt16(42 + i * 2, true))).toEqual([0, 32767, -32768, 16383]);
  });

  it('brings other rates down to 16 kHz', () => {
    const second = new Float32Array(48_000).map((_, i) => Math.sin(i / 10));
    const out = resample(second, 48_000, 16_000);
    expect(out.length).toBe(16_000);
    expect(out[100]).toBeCloseTo(second[300]!, 5);
    expect(resample(second, 16_000, 16_000)).toBe(second);
  });
});
