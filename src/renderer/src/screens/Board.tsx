import { useEffect, useMemo, useState } from 'react';
import type { ClubState } from '../../../shared/types';
import { api, useNow } from '../api';
import { ringBell } from '../bell';
import { clock, playersById, teamNames } from '../format';

/** The board on the second monitor (and later the big screen outside). Read-only. */
export function Board({ state }: { state: ClubState }) {
  const now = useNow(250);
  const [flashAt, setFlashAt] = useState<number | null>(null);
  const players = useMemo(() => playersById(state), [state]);

  useEffect(
    () =>
      api.onBell(() => {
        ringBell();
        setFlashAt(Date.now());
      }),
    [],
  );

  useEffect(() => {
    if (flashAt === null) return;
    const timer = setTimeout(() => setFlashAt(null), 6000);
    return () => clearTimeout(timer);
  }, [flashAt]);

  const round = state.current;
  if (!round) {
    return (
      <div className="board">
        <div />
        <div className="board-welcome">
          <h1>Club night</h1>
          <p>{state.clubName}</p>
          <p>
            {state.session
              ? `${state.present.length} checked in. The first round is being drawn.`
              : 'Check in at the desk when you arrive.'}
          </p>
        </div>
        <div />
      </div>
    );
  }

  const left = Date.parse(round.endsAt) - now;
  const finished = round.endedAt !== null || left <= 0;
  const byCourt = new Map(round.courts.map((c) => [c.courtId, c]));
  const shown = state.courts.filter((c) => byCourt.has(c.id) || c.available);

  return (
    <div className="board">
      <header className="board-head">
        <div>
          <div className="board-round">Round {round.number}</div>
          <div className="board-club">{state.clubName}</div>
        </div>
        <div className={`board-clock ${finished ? 'time' : ''}`}>{finished ? 'TIME' : clock(left)}</div>
        <div className="board-ends">
          {finished
            ? 'Next round coming up'
            : `Ends ${new Date(round.endsAt).toLocaleTimeString('en-NZ', { hour: 'numeric', minute: '2-digit' })}`}
        </div>
      </header>

      <section className="board-courts">
        {shown.map((c) => {
          const match = byCourt.get(c.id);
          if (!match) return <div key={c.id} className="board-court idle">{c.name} · free</div>;
          return (
            <div key={c.id} className="board-court">
              <h3>
                {match.courtName}
                {match.kind === 'singles' && <small>Singles</small>}
              </h3>
              <div className="board-team">{teamNames(match.teams[0], players)}</div>
              <div className="board-vs">VS</div>
              <div className="board-team">{teamNames(match.teams[1], players)}</div>
            </div>
          );
        })}
      </section>

      <footer className="board-foot">
        {round.sittingOut.length > 0 && (
          <>
            <strong>Sitting out</strong>
            <span>{round.sittingOut.map((id) => players.get(id)?.name ?? 'Unknown').join(' · ')}</span>
          </>
        )}
      </footer>

      {flashAt !== null && (
        <div className="board-flash">
          <div>
            TIME!
            <small>Please finish your point and come off court</small>
          </div>
        </div>
      )}
    </div>
  );
}
