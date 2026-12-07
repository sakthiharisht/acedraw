import { describe, expect, it } from 'vitest';
import { restingAfter } from './boards';
import type { PublishedRound } from './types';

const at = (time: string) => Date.parse(`2026-12-07T${time}Z`);
const iso = (time: string) => new Date(at(time)).toISOString();

function round(changes: Partial<PublishedRound> = {}): PublishedRound {
  return {
    id: 'r1',
    number: 1,
    publishedAt: iso('19:00:00'),
    startedAt: iso('19:02:00'),
    endsAt: iso('19:22:00'),
    endedAt: null,
    courts: [],
    sittingOut: [],
    ...changes,
  };
}

describe('after the bell', () => {
  it("doesn't rest a round that hasn't started or finished", () => {
    expect(restingAfter(round({ startedAt: null, endsAt: null }), null, at('19:30:00'))).toBe(false);
    expect(restingAfter(round(), null, at('19:21:00'))).toBe(false);
  });

  it('shows TIME for a minute, then rests', () => {
    expect(restingAfter(round(), null, at('19:22:30'))).toBe(false);
    expect(restingAfter(round(), null, at('19:23:00'))).toBe(true);
  });

  it('counts from the bell rung by hand, not the planned end', () => {
    const early = round({ endedAt: iso('19:15:00') });
    expect(restingAfter(early, null, at('19:15:59'))).toBe(false);
    expect(restingAfter(early, null, at('19:16:00'))).toBe(true);
  });

  it('rests sooner once the organiser changes the next draft, but not before 20 seconds of TIME', () => {
    const working = iso('19:22:05');
    expect(restingAfter(round(), working, at('19:22:10'))).toBe(false);
    expect(restingAfter(round(), working, at('19:22:20'))).toBe(true);
  });

  it('pays no attention to changes made before the bell', () => {
    expect(restingAfter(round(), iso('19:10:00'), at('19:22:30'))).toBe(false);
  });
});
