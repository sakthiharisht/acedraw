import { useEffect, useMemo, useState } from 'react';
import type { ClubState } from '../../../shared/types';
import { api, useClubLogo, useNow } from '../api';
import { ringBell } from '../bell';
import { clock, playersById, teamNames } from '../format';

/** The board on the second monitor (and later the big screen outside). Read-only. */
export function Board({ state }: { state: ClubState }) {
  const now = useNow(250);
  const [flashAt, setFlashAt] = useState<number | null>(null);
  const players = useMemo(() => playersById(state), [state]);
  const logo = useClubLogo(state.clubLogoVersion);
  const fullScreen = useFullScreen();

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
          {logo && <img className="board-welcome-logo" src={logo} alt={state.clubName} />}
          <h1>{state.sessionType.name}</h1>
          {!logo && <p>{state.clubName}</p>}
          <p>
            {state.session
              ? `${state.present.length} checked in. The first round is being drawn.`
              : 'Check in at the desk when you arrive.'}
          </p>
        </div>
        <FullScreenHint show={!fullScreen} />
      </div>
    );
  }

  // Published but not started: players are walking to their courts.
  const started = round.endsAt !== null;
  const left = round.endsAt ? Date.parse(round.endsAt) - now : 0;
  const finished = round.endedAt !== null || (started && left <= 0);
  const byCourt = new Map(round.courts.map((c) => [c.courtId, c]));
  const shown = state.courts.filter((c) => byCourt.has(c.id) || c.available);

  return (
    <div className="board">
      <header className="board-head">
        <div className="board-title">
          {logo && <img className="board-logo" src={logo} alt={state.clubName} />}
          <div>
            <div className="board-round">Round {round.number}</div>
            {!logo && <div className="board-club">{state.clubName}</div>}
          </div>
        </div>
        {finished ? (
          <div className="board-clock time">TIME</div>
        ) : started ? (
          <div className="board-clock">{clock(left)}</div>
        ) : (
          <div className="board-clock waiting">Head to your court</div>
        )}
        <div className="board-ends">
          {finished
            ? 'Next round coming up'
            : round.endsAt
              ? `Ends ${new Date(round.endsAt).toLocaleTimeString('en-NZ', { hour: 'numeric', minute: '2-digit' })}`
              : `${state.roundMinutes} minutes, starting soon`}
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
        <FullScreenHint show={!fullScreen} />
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

/** True when the board fills the whole screen. */
function useFullScreen(): boolean {
  const check = () => window.innerWidth >= window.screen.width - 2 && window.innerHeight >= window.screen.height - 2;
  const [full, setFull] = useState(check);
  useEffect(() => {
    const update = () => setFull(check());
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return full;
}

function FullScreenHint({ show }: { show: boolean }) {
  return show ? <span className="board-hint">Press F11 for full screen</span> : <span />;
}
