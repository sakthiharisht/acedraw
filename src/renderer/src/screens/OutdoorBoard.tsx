import { useMemo, type CSSProperties } from 'react';
import type { PlayerId } from '../../../engine/types';
import { ENDING_MS, LAST_MINUTES, restingAfter } from '../../../shared/boards';
import type { ClubState } from '../../../shared/types';
import { useNow } from '../api';
import { Bell, CourtName, CourtView, nameEm, walkDelay } from '../components/Court';
import { clock, courtNumber, playersById, shortNames } from '../format';

/**
 * The big screen by the courts: a map of the courts in the order they sit,
 * with first names on each side of the net. Read-only. The inside board rings
 * the bell; this one shows it swinging. Before the timer starts the court
 * numbers stand out; once it's running the time left takes the top of the screen.
 */
export function OutdoorBoard({ state }: { state: ClubState }) {
  const now = useNow(250);
  const players = useMemo(() => playersById(state), [state]);
  const round = state.current;
  const names = useMemo(
    () => shortNames([...(round?.courts ?? []).flatMap((c) => c.teams.flat()), ...(round?.sittingOut ?? [])], players),
    [round, players],
  );
  const fit = useMemo(() => nameEm(names.values()), [names]);

  const className = `outdoor ${state.outdoorStyle}`;
  // Before the first round, and again once a finished round has had its bell.
  if (!round || restingAfter(round, state.draftChangedAt, now)) {
    const next = round ? `Round ${round.number + 1} is being drawn.` : 'The first round is being drawn.';
    return (
      <div className={className}>
        <div className="outdoor-welcome">
          <h1>{state.sessionType.name}</h1>
          <p>{state.session ? `${state.present.length} checked in. ${next}` : 'Check in inside when you arrive.'}</p>
        </div>
      </div>
    );
  }

  const started = round.endsAt !== null;
  const left = round.endsAt ? Date.parse(round.endsAt) - now : 0;
  const finished = round.endedAt !== null || (started && left <= 0);
  const stage = finished ? 'finished' : started ? 'playing' : 'walking';
  const ending = stage === 'playing' && left <= ENDING_MS;

  const byCourt = new Map(round.courts.map((c) => [c.courtId, c]));
  // The courts as they are on the ground: the club sets which end court 1 is at.
  const inOrder = state.courts.filter((c) => byCourt.has(c.id) || c.available);
  const shown = state.courtOneSide === 'right' ? [...inOrder].reverse() : inOrder;
  // One row up to eight courts, then two.
  const columns = shown.length <= 8 ? Math.max(1, shown.length) : Math.ceil(shown.length / 2);
  const team = (ids: PlayerId[], court: number, side: number) =>
    ids.map((id, i) => (
      <CourtName key={id} name={names.get(id) ?? 'Someone'} walkOn={!started} from={side === 0 ? 'top' : 'bottom'} delay={walkDelay(court, side, i)} />
    ));

  return (
    <div className={`${className} ${stage}${ending ? ' ending' : ''}`} style={{ '--name-em': fit } as CSSProperties}>
      <header className="outdoor-head">
        <div className="outdoor-round">Round {round.number}</div>
        <div className={`outdoor-clock${started ? '' : ' waiting'}`}>{finished ? '' : started ? clock(left) : 'Head to your court'}</div>
        {ending && <div className="outdoor-note">Last {LAST_MINUTES} minutes</div>}
      </header>

      {/* Keyed by round, so the names walk on afresh each time a round goes up. */}
      <section key={round.id} className="outdoor-courts" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {shown.map((c) => {
          const match = byCourt.get(c.id);
          // Courts fill in by number, wherever they are on the map.
          const order = inOrder.indexOf(c);
          return (
            <div key={c.id} className="outdoor-court">
              <div className="outdoor-num">
                {courtNumber(c.name)}
                {match?.kind === 'singles' && <small>singles</small>}
              </div>
              <CourtView
                upright
                surface={c.surface}
                singles={match?.kind === 'singles'}
                sides={match ? [team(match.teams[0], order, 0), team(match.teams[1], order, 1)] : undefined}
              >
                {!match && <span className="pitch-free">Free</span>}
              </CourtView>
            </div>
          );
        })}
      </section>

      <footer className="outdoor-foot">
        {round.sittingOut.length > 0 && (
          <>
            <strong>Sitting out</strong> {round.sittingOut.map((id) => names.get(id) ?? 'Someone').join(', ')}
          </>
        )}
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
