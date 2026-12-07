import type { CSSProperties, ReactNode } from 'react';
import type { CourtSurface } from '../../../shared/types';

/*
 * Tennis courts as the boards draw them: seen from above, in the club's
 * surfaces, with each pair standing on their own side of the net. Drawn here
 * rather than shipped as pictures, so they're sharp on any screen and work offline.
 */

// A court's lines in centimetres: 23.77 m long, 10.97 m wide with the tramlines.
const LONG = 2377;
const WIDE = 1097;
const ALLEY = 137;
const NET = LONG / 2;
const SERVICE = 640;

/** One line of the court, turned on its end for an upright court. */
function Line({ upright, from, to, net }: { upright: boolean; from: [number, number]; to: [number, number]; net?: boolean }) {
  const [x1, y1, x2, y2] = upright ? [from[1], from[0], to[1], to[0]] : [...from, ...to];
  return <line x1={x1} y1={y1} x2={x2} y2={y2} className={net ? 'pitch-net' : undefined} vectorEffect="non-scaling-stroke" />;
}

function Lines({ upright }: { upright: boolean }) {
  const lines: [number, number, number, number][] = [
    [0, ALLEY, LONG, ALLEY],
    [0, WIDE - ALLEY, LONG, WIDE - ALLEY],
    [NET - SERVICE, ALLEY, NET - SERVICE, WIDE - ALLEY],
    [NET + SERVICE, ALLEY, NET + SERVICE, WIDE - ALLEY],
    [NET - SERVICE, WIDE / 2, NET + SERVICE, WIDE / 2],
    [0, WIDE / 2, 40, WIDE / 2],
    [LONG - 40, WIDE / 2, LONG, WIDE / 2],
  ];
  const [w, h] = upright ? [WIDE, LONG] : [LONG, WIDE];
  return (
    <svg className="pitch-lines" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <rect x={0} y={0} width={w} height={h} vectorEffect="non-scaling-stroke" />
      {lines.map(([x1, y1, x2, y2], i) => (
        <Line key={i} upright={upright} from={[x1, y1]} to={[x2, y2]} />
      ))}
      <Line upright={upright} from={[NET, -70]} to={[NET, WIDE + 70]} net />
    </svg>
  );
}

export interface CourtViewProps {
  surface: CourtSurface;
  singles?: boolean;
  /** Net across the middle, ends at the top and bottom: the outside map. Otherwise the net runs down the middle. */
  upright?: boolean;
  /** Who stands at each end: left then right, or top then bottom when upright. */
  sides?: [ReactNode, ReactNode];
  /** Drawn over the court, such as "Free" or a ball. */
  children?: ReactNode;
}

export function CourtView({ surface, singles = false, upright = false, sides, children }: CourtViewProps) {
  return (
    <div className={`pitch ${surface}${upright ? ' upright' : ''}${singles ? ' singles' : ''}`}>
      <div className="pitch-area">
        {singles && (
          <>
            <div className="pitch-alley first" />
            <div className="pitch-alley second" />
          </>
        )}
        <Lines upright={upright} />
        {sides && (
          <>
            <div className="pitch-side">{sides[0]}</div>
            <div className="pitch-side">{sides[1]}</div>
          </>
        )}
        {children}
      </div>
    </div>
  );
}

/**
 * A name standing on the court. With walkOn it steps on from its own end,
 * after `delay` seconds, once: when a round goes up.
 */
export function CourtName({ name, walkOn, from, delay }: { name: string; walkOn: boolean; from: 'left' | 'right' | 'top' | 'bottom'; delay: number }) {
  return (
    <span className={`pitch-name${walkOn ? ` walk-on from-${from}` : ''}`} style={{ '--delay': `${delay.toFixed(2)}s` } as CSSProperties}>
      {name}
    </span>
  );
}

/** The last stretch of a round, when the boards' clock turns: time to finish the game you're in. */
export const LAST_MINUTES = 2;
export const ENDING_MS = LAST_MINUTES * 60_000;

/** When a court's names step on: courts one after another, then each pair from its own end. */
export function walkDelay(court: number, side: number, player: number): number {
  return 0.25 + court * 0.3 + side * 0.15 + player * 0.1;
}

/** Columns for n courts on the inside board: one row up to three, then rows of three, and four across past nine. */
export function courtColumns(n: number): number {
  if (n <= 3) return Math.max(1, n);
  if (n === 4) return 2;
  return n <= 9 ? 3 : 4;
}

/** A tennis ball, drawn. */
export function Ball({ className }: { className?: string }) {
  return (
    <svg className={`ball${className ? ` ${className}` : ''}`} viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r="18" />
      <path d="M5 9 C14 15 14 25 5 31" />
      <path d="M35 9 C26 15 26 25 35 31" />
    </svg>
  );
}

/** The bell that rings the end of a round, swinging for a few seconds when it first shows. */
export function Bell() {
  return (
    <div className="bell" aria-hidden="true">
      <span className="bell-ring" />
      <span className="bell-ring later" />
      <svg viewBox="0 0 120 132">
        <g className="bell-swing">
          <circle cx="60" cy="10" r="7" className="bell-loop" />
          <path d="M54 18 C34 24 26 42 26 64 L26 86 L12 104 L108 104 L94 86 L94 64 C94 42 86 24 66 18 Z" />
          <rect x="12" y="98" width="96" height="8" rx="4" className="bell-lip" />
          <circle className="bell-clapper" cx="60" cy="116" r="11" />
        </g>
      </svg>
    </div>
  );
}

/** A ball rallying across a court, for the board before the first round. */
export function Rally({ surface }: { surface: CourtSurface }) {
  return (
    <CourtView surface={surface}>
      <span className="rally-mark far" />
      <span className="rally-mark near" />
      <span className="rally-ball">
        <span className="rally-shadow" />
        <span className="rally-lift">
          <Ball className="spinning" />
        </span>
      </span>
    </CourtView>
  );
}

let canvas: HTMLCanvasElement | null = null;

/** The width of some text in em, in the boards' bold type. */
export function textWidth(text: string): number {
  canvas ??= document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) return text.length * 0.6;
  context.font = '700 100px Bahnschrift, "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif';
  return context.measureText(text).width / 100;
}

/** How many em the longest name takes with its tag around it: the boards size names so the longest fits its half. */
export function nameEm(names: Iterable<string>): number {
  let longest = 4;
  for (const name of names) longest = Math.max(longest, textWidth(name));
  return Math.round((longest + 1) * 100) / 100;
}
