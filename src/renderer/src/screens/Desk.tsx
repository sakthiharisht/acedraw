import { useMemo, useState } from 'react';
import type { CourtAssignment, PlayerId } from '../../../engine/types';
import type { ClubState, StoredPlayer } from '../../../shared/types';
import { api, useNow } from '../api';
import { Modal } from '../components/Modal';
import { PlayerChip } from '../components/Player';
import { attempt, notify } from '../components/toast';
import { clock, playersById } from '../format';

/** The organiser's desk: shape the next round, then publish it to the board. */
export function Desk({ state }: { state: ClubState }) {
  const [selected, setSelected] = useState<PlayerId | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const players = useMemo(() => playersById(state), [state]);
  const draft = state.draft;
  const nextNumber = (state.current?.number ?? 0) + 1;

  const tap = async (id: PlayerId) => {
    if (selected === null) return setSelected(id);
    if (selected === id) return setSelected(null);
    const a = selected;
    setSelected(null);
    await attempt(() => api.swapPlayers(a, id));
  };

  const fix = async (court: CourtAssignment) => {
    setSelected(null);
    const swap = await attempt(() => api.fixCourt(court.courtId));
    if (swap === null) notify(`No single swap makes ${court.courtName} better`);
    else if (swap) notify(`Swapped ${players.get(swap[0])?.name} and ${players.get(swap[1])?.name}`, 'good');
  };

  const publish = async (confirmed = false) => {
    setSelected(null);
    if (!confirmed && state.current && !state.current.endedAt) return setConfirmPublish(true);
    setConfirmPublish(false);
    await attempt(async () => {
      await api.publish();
      notify(`Round ${nextNumber} is on the board. ${state.roundMinutes} minutes on the clock.`, 'good');
    });
  };

  if (!state.session || state.present.length === 0) {
    return (
      <div className="empty">
        <h2>Nobody is checked in yet</h2>
        <div>Players check in on the Check in screen. The draw appears here once people arrive.</div>
      </div>
    );
  }

  const playing = draft ? draft.courts.reduce((n, c) => n + c.teams[0].length + c.teams[1].length, 0) : 0;
  const draftCourts = new Map(draft?.courts.map((c) => [c.courtId, c]));

  return (
    <div className="desk">
      <CurrentRound state={state} onEndNight={() => setConfirmEnd(true)} />

      <div className="desk-bar">
        <h1>Round {nextNumber}</h1>
        {draft && (
          <span className="stats">
            {playing} playing · {draft.sittingOut.length} sitting out
            {draft.swaps > 0 && ` · ${draft.swaps} ${draft.swaps === 1 ? 'swap' : 'swaps'} by hand`}
          </span>
        )}
        <span className="spacer" />
        {draft ? (
          <>
            <button
              type="button"
              className="btn"
              title="Draw again, keeping courts you locked or changed"
              onClick={() => void attempt(() => api.makeDraft(true))}
            >
              Redraw the rest
            </button>
            <button type="button" className="btn ghost" title="Throw away your changes and draw from scratch" onClick={() => void attempt(() => api.makeDraft(false))}>
              Start over
            </button>
            <button type="button" className="btn primary big" disabled={draft.courts.length === 0} onClick={() => void publish()}>
              Publish round {nextNumber} · start {state.roundMinutes} min timer
            </button>
          </>
        ) : (
          <button type="button" className="btn primary big" onClick={() => void attempt(() => api.makeDraft(false))}>
            Make the draw
          </button>
        )}
      </div>

      <div className="court-toggles">
        <span className="hint">Courts:</span>
        {state.courts.map((c) => (
          <button
            key={c.id}
            type="button"
            className={`court-toggle ${c.available ? '' : 'off'}`}
            title={c.available ? `Mark ${c.name} unavailable` : `Open ${c.name} again`}
            onClick={() => void attempt(() => api.setCourtAvailable(c.id, !c.available))}
          >
            {c.name}
          </button>
        ))}
        {draft && <span className="hint" style={{ marginLeft: 12 }}>Tap one player, then another, to swap them.</span>}
      </div>

      {draft && (
        <>
          <div className="courts">
            {state.courts.map((c) => {
              const court = draftCourts.get(c.id);
              if (court) {
                return (
                  <DraftCourt
                    key={c.id}
                    court={court}
                    players={players}
                    selected={selected}
                    edited={draft.editedCourts.includes(c.id)}
                    onTap={(id) => void tap(id)}
                    onLock={() => void attempt(() => api.toggleCourtLock(c.id))}
                    onFix={() => void fix(court)}
                  />
                );
              }
              return (
                <div key={c.id} className={`court ${c.available ? 'free' : 'closed'}`}>
                  <strong>{c.name}</strong>
                  <span>{c.available ? 'Not needed this round' : 'Unavailable'}</span>
                </div>
              );
            })}
          </div>

          <div className="card bench">
            <h2 className="section-title">Sitting out · {draft.sittingOut.length}</h2>
            {draft.sittingOut.length === 0 ? (
              <span className="muted">Everyone is playing this round.</span>
            ) : (
              <div className="chips">
                {draft.sittingOut.map((id) => (
                  <PlayerChip key={id} player={players.get(id)} selected={selected === id} onClick={() => void tap(id)} />
                ))}
              </div>
            )}
            {draft.warnings.some((w) => w.code === 'sit-out-again') && (
              <ul className="warnings" style={{ marginTop: 10 }}>
                {draft.warnings
                  .filter((w) => w.code === 'sit-out-again')
                  .map((w) => (
                    <li key={w.message} className={w.severity}>
                      {w.message}
                    </li>
                  ))}
              </ul>
            )}
          </div>
        </>
      )}

      {confirmEnd && <EndNight onClose={() => setConfirmEnd(false)} />}
      {confirmPublish && state.current && (
        <Modal onClose={() => setConfirmPublish(false)}>
          <h2>Round {state.current.number} is still on</h2>
          <p>
            Publishing now ends round {state.current.number} early and puts round {nextNumber} on the board. Usually you'd
            wait for the bell.
          </p>
          <div className="dialog-actions">
            <button type="button" className="btn ghost" onClick={() => setConfirmPublish(false)}>
              Wait for the bell
            </button>
            <button type="button" className="btn primary" onClick={() => void publish(true)}>
              Publish now
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function DraftCourt({
  court,
  players,
  selected,
  edited,
  onTap,
  onLock,
  onFix,
}: {
  court: CourtAssignment;
  players: Map<PlayerId, StoredPlayer>;
  selected: PlayerId | null;
  edited: boolean;
  onTap: (id: PlayerId) => void;
  onLock: () => void;
  onFix: () => void;
}) {
  const warnFor = (id: PlayerId) => {
    const hits = court.warnings.filter((w) => w.players.includes(id));
    return hits.some((w) => w.severity === 'red') ? 'red' : hits.length > 0 ? 'amber' : undefined;
  };
  const sum = (team: PlayerId[]) => team.reduce((s, id) => s + (players.get(id)?.level ?? 0), 0);

  return (
    <div className={`court ${court.status} ${court.locked ? 'locked' : ''}`}>
      <div className="court-head">
        <h3>{court.courtName}</h3>
        {court.kind === 'singles' && <span className="kind">Singles</span>}
        {edited && !court.locked && <span className="kind">Edited</span>}
        <span className="tools">
          {court.status !== 'green' && (
            <button type="button" className="btn small" onClick={onFix} title="Make the single swap that helps this court most">
              Fix
            </button>
          )}
          <button
            type="button"
            className={`btn small ${court.locked ? 'primary' : 'ghost'}`}
            onClick={onLock}
            title={court.locked ? 'Unlock: let Redraw change this court' : 'Lock: keep this court when you redraw'}
          >
            {court.locked ? 'Locked' : 'Lock'}
          </button>
        </span>
      </div>
      {court.teams.map((team, t) => (
        <div key={t}>
          {t === 1 && <div className="vs">VS</div>}
          <div className={`team ${court.kind === 'singles' ? 'singles' : ''}`}>
            {team.map((id) => (
              <PlayerChip key={id} player={players.get(id)} selected={selected === id} warn={warnFor(id)} onClick={() => onTap(id)} />
            ))}
            <span className="sum num" title="Team total, A1 = 9 down to C3 = 1">
              {sum(team)}
            </span>
          </div>
        </div>
      ))}
      {court.warnings.length > 0 && (
        <ul className="warnings">
          {court.warnings.map((w) => (
            <li key={w.code + w.message} className={w.severity}>
              {w.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CurrentRound({ state, onEndNight }: { state: ClubState; onEndNight: () => void }) {
  const now = useNow();
  const round = state.current;
  return (
    <div className={`now-strip ${round?.endedAt ? 'done' : ''}`}>
      {round ? (
        <>
          <strong>Round {round.number}</strong>
          {round.endedAt ? (
            <span className="num">finished</span>
          ) : (
            <>
              <span className="num">{clock(Date.parse(round.endsAt) - now)}</span>
              <span>left on court</span>
            </>
          )}
        </>
      ) : (
        <span>No round on court yet. {state.present.length} checked in.</span>
      )}
      <span style={{ flex: 1 }} />
      {round && !round.endedAt && (
        <button type="button" className="btn small" onClick={() => void attempt(() => api.endRound())}>
          Ring the bell now
        </button>
      )}
      <button type="button" className="btn small" onClick={onEndNight}>
        End the night
      </button>
    </div>
  );
}

function EndNight({ onClose }: { onClose: () => void }) {
  return (
    <Modal onClose={onClose}>
      <h2>End tonight's session?</h2>
      <p>Everyone still here is checked out and the draft is cleared. Tonight's matches are saved for next week's draws, and a backup is made.</p>
      <div className="dialog-actions">
        <button type="button" className="btn ghost" onClick={onClose}>
          Keep going
        </button>
        <button
          type="button"
          className="btn primary"
          onClick={() =>
            void attempt(async () => {
              await api.endSession();
              notify('Session ended. See you next time!', 'good');
              onClose();
            })
          }
        >
          End the night
        </button>
      </div>
    </Modal>
  );
}
