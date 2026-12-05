import { createRandom } from '../engine/random';
import type { GameStyle, DoublesFormat, Player } from '../engine';

const FIRST_NAMES = [
  'Aroha', 'Ben', 'Cara', 'Dev', 'Ella', 'Finn', 'Grace', 'Hemi', 'Isla', 'Jack',
  'Kiri', 'Liam', 'Mia', 'Nikau', 'Olivia', 'Priya', 'Quinn', 'Ruby', 'Sam', 'Tama',
  'Una', 'Vik', 'Wiremu', 'Xin', 'Yasmin', 'Zoe', 'Amir', 'Bella', 'Cody', 'Dana',
  'Eli', 'Fran', 'Gus', 'Hana', 'Ivan', 'Jade', 'Kai', 'Lena', 'Max', 'Nora',
];

const FEMALE = new Set(['Aroha', 'Cara', 'Ella', 'Grace', 'Isla', 'Kiri', 'Mia', 'Olivia', 'Priya', 'Ruby', 'Una', 'Yasmin', 'Zoe', 'Bella', 'Dana', 'Fran', 'Hana', 'Jade', 'Lena', 'Nora']);
const MALE = new Set(['Ben', 'Dev', 'Finn', 'Hemi', 'Jack', 'Liam', 'Nikau', 'Tama', 'Vik', 'Wiremu', 'Amir', 'Cody', 'Eli', 'Gus', 'Ivan', 'Max']);

export interface SimMember extends Player {
  /** Chance of turning up on a given club night. */
  attendance: number;
}

/** A made-up club with a realistic spread of levels and preferences. */
export function makeClub(size: number, seed: number): SimMember[] {
  const random = createRandom(seed);
  const pick = <T>(options: [T, number][]): T => {
    let roll = random();
    for (const [value, chance] of options) {
      if ((roll -= chance) < 0) return value;
    }
    return options[options.length - 1]![0];
  };

  return Array.from({ length: size }, (_, i) => {
    const band = pick<'A' | 'B' | 'C'>([
      ['A', 0.25],
      ['B', 0.45],
      ['C', 0.3],
    ]);
    const base = band === 'A' ? 7 : band === 'B' ? 4 : 1;
    const level = base + Math.floor(random() * 3);
    const first = FIRST_NAMES[i % FIRST_NAMES.length]!;
    const initial = String.fromCharCode(65 + Math.floor(random() * 26));
    const genderRoll = random();
    return {
      id: `m${String(i + 1).padStart(2, '0')}`,
      name: `${first} ${initial}`,
      level,
      // Names that suggest a gender get it; the rest (Quinn, Sam, Xin, Kai) are a coin toss.
      gender: FEMALE.has(first) ? 'female' : MALE.has(first) ? 'male' : genderRoll < 0.5 ? 'male' : 'female',
      attendance: 0.3 + random() * 0.5,
      preferences: {
        playWithStronger: random() >= 0.05,
        playWithWeaker: band === 'C' || random() >= 0.15,
        gameStyle: pick<GameStyle>([
          ['competitive', 0.2],
          ['social', 0.2],
          ['either', 0.6],
        ]),
        singles: random() < 0.25,
        doublesFormat: pick<DoublesFormat>([
          ['mixed', 0.15],
          ['same-gender', 0.1],
          ['any', 0.75],
        ]),
      },
    };
  });
}
