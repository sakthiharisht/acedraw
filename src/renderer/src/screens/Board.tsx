import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { PlayerId } from '../../../engine/types';
import { ENDING_MS, LAST_MINUTES, restingAfter } from '../../../shared/boards';
import type { ClubState, CourtSurface } from '../../../shared/types';
import { api, useClubLogo, useNow } from '../api';
import { ringBell } from '../bell';
import { Ball, Bell, CourtName, CourtView, courtColumns, nameEm, Rally, walkDelay } from '../components/Court';
import { clock, playersById, shortNames } from '../format';

/**
 * The board on the second monitor inside the clubhouse. Read-only. Each court
 * is drawn as a court with each pair on their own side of the net; names walk
 * on when a round goes up, a ball runs along the timer, and the bell swings at time.
 * Before the timer starts the court numbers stand out, for finding your court;
 * once it's running the time left does, for players already on court.
 */
export function Board({ state }: { state: ClubState }) {
  const now = useNow(250);
  const players = useMemo(() => playersById(state), [state]);
  const logo = useClubLogo(state.clubLogoVersion);
  const fullScreen = useFullScreen();
  const round = state.current;

  useEffect(() => api.onBell(() => ringBell()), []);

  const names = useMemo(
    () => shortNames([...(round?.courts ?? []).flatMap((c) => c.teams.flat()), ...(round?.sittingOut ?? [])], players),
    [round, players],
  );
  const fit = useMemo(() => nameEm(names.values()), [names]);
  const surfaces = useMemo(() => new Map(state.courts.map((c) => [c.id, c.surface])), [state.courts]);

  // Before the first round, and again once a finished round has had its bell.
  if (!round || restingAfter(round, state.draftChangedAt, now)) {
    const firstSurface: CourtSurface = state.courts[0]?.surface ?? 'synthetic';
    return (
      <div className="board welcome">
        <div className="welcome-text">
          {logo ? <img className="board-welcome-logo" src={logo} alt={state.clubName} /> : <div className="welcome-club">{state.clubName}</div>}
          <h1>{state.sessionType.name}</h1>
          {state.session ? (
            <>
              <div className="welcome-count">
                <strong>{state.present.length}</strong> checked in
              </div>
              <p>{round ? `Round ${round.number + 1} is being drawn.` : 'The first round is being drawn.'}</p>
              <p className="welcome-desk">Just arrived? Check in at the desk.</p>
            </>
          ) : (
            <p>Check in at the desk when you arrive.</p>
          )}
        </div>
        <div className="welcome-court">
          <Rally surface={firstSurface} />
        </div>
        <FullScreenHint show={!fullScreen} />
      </div>
    );
  }

  // Published but not started: players are walking to their courts.
  const started = round.endsAt !== null;
  const left = round.endsAt ? Date.parse(round.endsAt) - now : 0;
  const finished = round.endedAt !== null || (started && left <= 0);
  const stage = finished ? 'finished' : started ? 'playing' : 'walking';
  // The last couple of minutes: the clock turns and says so, so nobody starts a long game.
  const ending = stage === 'playing' && left <= ENDING_MS;
  const length = round.startedAt && round.endsAt ? Date.parse(round.endsAt) - Date.parse(round.startedAt) : 0;
  const progress = length > 0 ? Math.min(1, Math.max(0, 1 - left / length)) : 0;

  const byCourt = new Map(round.courts.map((c) => [c.courtId, c]));
  const shown = state.courts.filter((c) => byCourt.has(c.id) || c.available);
  const columns = courtColumns(shown.length);
  const team = (ids: PlayerId[], court: number, side: number) =>
    ids.map((id, i) => (
      <CourtName key={id} name={names.get(id) ?? 'Someone'} walkOn={!started} from={side === 0 ? 'left' : 'right'} delay={walkDelay(court, side, i)} />
    ));

  return (
    <div className={`board ${stage}${ending ? ' ending' : ''}`} style={{ '--name-em': fit } as CSSProperties}>
      <header className="board-head">
        <div className="board-title">
          {logo && <img className="board-logo" src={logo} alt={state.clubName} />}
          <div>
            <div className="board-round">Round {round.number}</div>
            {!logo && <div className="board-club">{state.clubName}</div>}
          </div>
        </div>
        {finished ? (
          <div />
        ) : started ? (
          <div className="board-clock">{clock(left)}</div>
        ) : (
          <div className="board-clock waiting">
            <span className="hop" aria-hidden="true">
              <Ball />
              <span className="hop-shadow" />
            </span>
            Head to your court
          </div>
        )}
        <div className="board-ends">
          {finished
            ? `Ended ${time(round.endedAt ?? round.endsAt)}`
            : ending
              ? `Last ${LAST_MINUTES} minutes`
              : round.endsAt
              ? `Ends ${time(round.endsAt)}`
              : `${state.roundMinutes} minutes, starting soon`}
        </div>
        {started && !finished && (
          <div className="timeline" aria-hidden="true">
            <div className="timeline-done" style={{ width: `${progress * 100}%` }} />
            {/* It rolls: twelve turns from one end to the other. */}
            <span className="timeline-ball" style={{ left: `${progress * 100}%`, transform: `rotate(${Math.round(progress * 4320)}deg)` }}>
              <Ball />
            </span>
          </div>
        )}
      </header>

      {/* Keyed by round, so the names walk on afresh each time a round goes up. */}
      <section
        key={round.id}
        className="board-courts"
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${Math.ceil(shown.length / columns)}, minmax(0, 1fr))` }}
      >
        {shown.map((c, index) => {
          const match = byCourt.get(c.id);
          return (
            <div key={c.id} className="board-court">
              <h3>
                <CourtTitle name={c.name} />
                {match?.kind === 'singles' && <small>Singles</small>}
              </h3>
              <CourtView
                surface={surfaces.get(c.id) ?? 'hard'}
                singles={match?.kind === 'singles'}
                sides={match ? [team(match.teams[0], index, 0), team(match.teams[1], index, 1)] : undefined}
              >
                {!match && <span className="pitch-free">Free</span>}
              </CourtView>
            </div>
          );
        })}
      </section>

      <footer className="board-foot">
        {round.sittingOut.length > 0 && (
          <>
            <strong>Sitting out</strong>
            <span>{round.sittingOut.map((id) => names.get(id) ?? 'Someone').join(' · ')}</span>
          </>
        )}
        <FullScreenHint show={!fullScreen} />
      </footer>

      {finished && (
        <div className="time-up">
          <Bell />
          <strong>TIME</strong>
          <p>Finish your point and come off court</p>
          <small>The next round goes up here in a moment</small>
        </div>
      )}
    </div>
  );
}

/** A court's name with its number picked out, to be made big while players find their court. */
function CourtTitle({ name }: { name: string }) {
  return name.split(/(\d+)/).map((part, i) => (i % 2 === 1 ? <span key={i} className="board-court-num">{part}</span> : part));
}

function time(iso: string | null): string {
  return iso ? new Date(iso).toLocaleTimeString('en-NZ', { hour: 'numeric', minute: '2-digit' }) : '';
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
