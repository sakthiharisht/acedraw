/**
 * Simulates weeks of club nights with a made-up club and compares AceDraw's
 * draws with two simple methods.
 *
 *   npm run sim -- --weeks 12 --members 40 --seed 1
 */
import { parseArgs } from 'node:util';
import { simulate, type Report } from '../src/sim/run';

const { values } = parseArgs({
  options: {
    weeks: { type: 'string', default: '12' },
    members: { type: 'string', default: '40' },
    courts: { type: 'string', default: '6' },
    rounds: { type: 'string', default: '5' },
    seed: { type: 'string', default: '1' },
  },
});

const options = {
  weeks: Number(values.weeks),
  members: Number(values.members),
  courts: Number(values.courts),
  rounds: Number(values.rounds),
  seed: Number(values.seed),
};

const { reports } = simulate(options);

const rows: [string, (r: Report) => string][] = [
  ['Doubles courts drawn', (r) => String(r.courts)],
  ['Singles courts drawn', (r) => String(r.singlesCourts)],
  ['Courts needing a fix', (r) => `${r.needsFixPct.toFixed(1)}%`],
  ['Average team gap (levels)', (r) => r.avgTeamGap.toFixed(2)],
  ['Lopsided courts (gap 2+)', (r) => `${r.lopsidedPct.toFixed(1)}%`],
  ['Repeat partners, same night', (r) => r.partnerRepeatsPerNight.toFixed(2)],
  ['Repeat partners from last 2 weeks', (r) => r.recentPartnerRepeatsPerNight.toFixed(2)],
  ['Repeat opponents, same night', (r) => r.opponentRepeatsPerNight.toFixed(2)],
  ['Level preferences broken', (r) => r.levelPreferenceBreaksPerNight.toFixed(2)],
  ['Competitive/social clashes', (r) => r.styleClashesPerNight.toFixed(2)],
  ['Mixed/same-gender wishes met', (r) => `${r.formatMetPct.toFixed(0)}%`],
  ['Sit-outs per night', (r) => r.sitOutsPerNight.toFixed(1)],
  ['Unfair sit-outs (total)', (r) => String(r.unfairSitOuts)],
  ['Draw time, average', (r) => `${r.avgMs.toFixed(0)} ms`],
  ['Draw time, slowest', (r) => `${r.maxMs.toFixed(0)} ms`],
];

const names: Record<Report['strategy'], string> = {
  acedraw: 'AceDraw',
  'level-sort': 'Level sort',
  random: 'Random',
};
const labelWidth = Math.max(...rows.map(([label]) => label.length)) + 2;
const colWidth = 12;

console.log(
  `\n${options.weeks} weeks, ${options.members} members, ${options.courts} courts, ${options.rounds} rounds a night (seed ${options.seed})`,
);
console.log('Per-night figures are averages. Lower is better except where a wish is met.\n');
console.log(''.padEnd(labelWidth) + reports.map((r) => names[r.strategy].padStart(colWidth)).join(''));
for (const [label, value] of rows) {
  console.log(label.padEnd(labelWidth) + reports.map((r) => value(r).padStart(colWidth)).join(''));
}
console.log(
  '\nA court needs a fix when it has a repeat partner from the same night, a team gap of 2+ levels, or breaks a level preference.',
);
