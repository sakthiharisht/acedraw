import { useEffect, useMemo, useState } from 'react';
import type { PlayerId } from '../../../engine/types';
import type { ClubState } from '../../../shared/types';
import { api, useNow } from '../api';
import { clock, courtNumber, playersById, shortNames } from '../format';

/** Of the height left for courts, how much of each row the names fill. */
const ROW_FILL = 0.62;
const FONT = 'Bahnschrift, "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif';

/**
 * The big screen by the courts: the same draw as the inside board, with
 * first names only, in type as large as the screen allows. Read-only.
 * The inside board rings the bell; this one only flashes.
 */
export function OutdoorBoard({ state }: { state: ClubState }) {
  const now = useNow(250);
  const size = useWindowSize();
  const [flashAt, setFlashAt] = useState<number | null>(null);
  const players = useMemo(() => playersById(state), [state]);

  useEffect(() => api.onBell(() => setFlashAt(Date.now())), []);
  useEffect(() => {
    if (flashAt === null) return;
    const timer = setTimeout(() => setFlashAt(null), 6000);
    return () => clearTimeout(timer);
  }, [flashAt]);

  const round = state.current;
  const courts = round?.courts ?? [];
  const names = useMemo(
    () => shortNames([...courts.flatMap((c) => c.teams.flat()), ...(round?.sittingOut ?? [])], players),
    [courts, round, players],
  );
  const team = (ids: PlayerId[]) => ids.map((id) => names.get(id) ?? 'Someone').join(' & ');

  // The longest team decides the type size, so every row is the same size and nothing is cut off.
  const headHeight = size.height * 0.15;
  const footHeight = round && round.sittingOut.length > 0 ? size.height * 0.1 : size.height * 0.03;
  const rowHeight = (size.height - headHeight - footHeight) / Math.max(courts.length, 4);
  const longest = Math.max(1, ...courts.flatMap((c) => c.teams.map((t) => textWidth(team(t)))));
  // Number box, "v" and gaps take about 4.4 em of the width; each team gets half of the rest.
  const byHeight = rowHeight * ROW_FILL;
  const byWidth = (size.width * 0.94) / (2 * longest + 4.4);
  const fontSize = Math.floor(Math.max(16, Math.min(byHeight, byWidth)));

  const className = `outdoor ${state.outdoorStyle}`;
  if (!round) {
    return (
      <div className={className}>
        <div className="outdoor-welcome">
          <h1>{state.sessionType.name}</h1>
          <p>{state.session ? `${state.present.length} checked in. The first round is being drawn.` : 'Check in inside when you arrive.'}</p>
        </div>
      </div>
    );
  }

  const started = round.endsAt !== null;
  const left = round.endsAt ? Date.parse(round.endsAt) - now : 0;
  const finished = round.endedAt !== null || (started && left <= 0);

  return (
    <div className={className}>
      <header className="outdoor-head" style={{ height: headHeight }}>
        <div className="outdoor-round">Round {round.number}</div>
        <div className={`outdoor-clock ${finished ? 'time' : started ? '' : 'waiting'}`}>
          {finished ? 'TIME' : started ? clock(left) : 'Head to your court'}
        </div>
      </header>

      <section className="outdoor-courts" style={{ fontSize, gridAutoRows: rowHeight }}>
        {courts.map((c) => (
          <div key={c.courtId} className="outdoor-court">
            <span className="outdoor-num">{courtNumber(c.courtName)}</span>
            <span className="outdoor-team">{team(c.teams[0])}</span>
            <span className="outdoor-v">v</span>
            <span className="outdoor-team">{team(c.teams[1])}</span>
          </div>
        ))}
      </section>

      <footer className="outdoor-foot" style={{ height: footHeight }}>
        {round.sittingOut.length > 0 && (
          <>
            <strong>Sitting out</strong> {round.sittingOut.map((id) => names.get(id) ?? 'Someone').join(', ')}
          </>
        )}
      </footer>

      {flashAt !== null && <div className="outdoor-flash">TIME</div>}
    </div>
  );
}

let canvas: HTMLCanvasElement | null = null;

/** The width of some text in em, in the board's bold type. */
function textWidth(text: string): number {
  canvas ??= document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) return text.length * 0.6;
  context.font = `700 100px ${FONT}`;
  return context.measureText(text).width / 100;
}

function useWindowSize(): { width: number; height: number } {
  const read = () => ({ width: window.innerWidth, height: window.innerHeight });
  const [size, setSize] = useState(read);
  useEffect(() => {
    const update = () => setSize(read());
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return size;
}
