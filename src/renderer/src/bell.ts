/** Rings a three-strike bell through the speakers, made with Web Audio so no sound file is needed. */
export function ringBell(strikes = 3): void {
  const audio = new AudioContext();
  const partials: [number, number][] = [
    [660, 0.6],
    [1320, 0.3],
    [1980, 0.15],
    [2640, 0.08],
  ];
  for (let s = 0; s < strikes; s++) {
    const start = audio.currentTime + s * 0.7;
    for (const [frequency, gain] of partials) {
      const osc = audio.createOscillator();
      const amp = audio.createGain();
      osc.frequency.value = frequency;
      amp.gain.setValueAtTime(0, start);
      amp.gain.linearRampToValueAtTime(gain, start + 0.01);
      amp.gain.exponentialRampToValueAtTime(0.0001, start + 1.8);
      osc.connect(amp).connect(audio.destination);
      osc.start(start);
      osc.stop(start + 1.9);
    }
  }
  setTimeout(() => void audio.close(), (strikes * 0.7 + 2.2) * 1000);
}
