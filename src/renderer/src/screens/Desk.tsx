import { useEffect, useMemo, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { CourtAssignment, CourtId, PlayerId, PlayerPreferences } from '../../../engine/types';
import type { ClubState, StoredCourt, StoredPlayer } from '../../../shared/types';
import { api, useNow } from '../api';
import { DrawRules } from '../components/DrawRules';
import { useDrag, type DragItem, type Dragging, type DropTarget } from '../components/drag';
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

  const courtName = (id: CourtId) => state.courts.find((c) => c.id === id)?.name ?? id;
  const openCourts = new Set(state.courts.filter((c) => c.available).map((c) => c.id));

  const tap = async (id: PlayerId) => {
    if (selected === null) return setSelected(id);
    if (selected === id) return setSelected(null);
    const a = selected;
    setSelected(null);
    await attempt(() => api.swapPlayers(a, id));
  };

  const moveMatch = async (from: CourtId, to: CourtId) => {
    setSelected(null);
    if (from === to) return;
    const swapping = state.draft?.courts.some((c) => c.courtId === to);
    await attempt(async () => {
      await api.moveMatch(from, to);
      notify(swapping ? `Swapped the matches on ${courtName(from)} and ${courtName(to)}` : `Moved the match to ${courtName(to)}`, 'good');
    });
  };

  const canDrop = (item: DragItem, target: DropTarget) =>
    item.kind === 'player'
      ? target.kind === 'player' && target.id !== item.id
      : target.kind === 'court' && target.id !== item.courtId && openCourts.has(target.id);

  const drop = (item: DragItem, target: DropTarget) => {
    setSelected(null);
    if (item.kind === 'player' && target.kind === 'player') void attempt(() => api.swapPlayers(item.id, target.id));
    if (item.kind === 'match' && target.kind === 'court') void moveMatch(item.courtId, target.id);
  };

  const drag = useDrag(canDrop, drop);
  const grabPlayer = (id: PlayerId) => drag.grab({ kind: 'player', id, label: players.get(id)?.name ?? 'Player' });

  const fix = async (court: CourtAssignment) => {
    setSelected(null);
    const swap = await attempt(() => api.fixCourt(court.courtId));
    if (swap === null) notify(`No single swap makes ${court.courtName} better`);
    else if (swap) notify(`Swapped ${players.get(swap[0])?.name} and ${players.get(swap[1])?.name}`, 'good');
  };

  const undo = async () => {
    setSelected(null);
    const change = await attempt(() => api.undo());
    if (change) notify(`Undone: ${change}`, 'good');
  };

  // Ctrl+Z takes back the last change, as everywhere else on a PC.
  const canUndo = draft?.undo != null;
  useEffect(() => {
    if (!canUndo) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return;
      if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]')) return;
      e.preventDefault();
      void undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const publish = async (confirmed = false) => {
    setSelected(null);
    if (!confirmed && state.current && !state.current.endedAt) return setConfirmPublish(true);
    setConfirmPublish(false);
    await attempt(async () => {
      await api.publish();
      notify(`Round ${nextNumber} is on the board. Start the timer once everyone is on court.`, 'good');
    });
  };

  if (!state.session || state.present.length === 0) {
    return (
      <div className="empty">
        <h2>Nobody is checked in yet</h2>
        <div>Players check in on the Check in screen. The draw appears here once people arrive.</div>
        <SessionPicker state={state} />
      </div>
    );
  }

  const playing = draft ? draft.courts.reduce((n, c) => n + c.teams[0].length + c.teams[1].length, 0) : 0;
  const draftCourts = new Map(draft?.courts.map((c) => [c.courtId, c]));
  const freeCourts = state.courts.filter((c) => c.available && !draftCourts.has(c.id)).length;
  const todays = new Map(state.changesForToday.map((c) => [c.playerId, c.preferences]));

  return (
    <div className="desk">
      <CurrentRound state={state} onEndNight={() => setConfirmEnd(true)} />

      <div className="desk-bar">
        <h1>Round {nextNumber}</h1>
        {draft && (
          <span className="stats">
            {playing} playing · {draft.sittingOut.length} sitting out
            {draft.swaps > 0 && ` · ${draft.swaps} ${draft.swaps === 1 ? 'change' : 'changes'} by hand`}
          </span>
        )}
        <span className="spacer" />
        {draft ? (
          <>
            <button
              type="button"
              className="btn ghost undo"
              disabled={!draft.undo}
              title={draft.undo ? `Take back your last change: ${draft.undo} (Ctrl+Z)` : 'Nothing to undo yet'}
              onClick={() => void undo()}
            >
              <span aria-hidden="true">↶</span> Undo
            </button>
            <button
              type="button"
              className="btn"
              title="Draw again, keeping courts you locked or changed, and partners you linked"
              onClick={() => void attempt(() => api.makeDraft(true))}
            >
              Redraw the rest
            </button>
            <button type="button" className="btn ghost" title="Throw away your changes and draw from scratch" onClick={() => void attempt(() => api.makeDraft(false))}>
              Start over
            </button>
            <button type="button" className="btn primary big" disabled={draft.courts.length === 0} onClick={() => void publish()}>
              Publish round {nextNumber} to the board
            </button>
          </>
        ) : (
          <button type="button" className="btn primary big" onClick={() => void attempt(() => api.makeDraft(false))}>
            Make the draw
          </button>
        )}
      </div>

      <div className="court-toggles">
        <span className="hint">Open courts (tap one to mark it unavailable):</span>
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
      </div>
      <DrawRules state={state} />
      {draft && (
        <div className="hint">
          Drag a player onto another player to swap them, or drag a court's top bar to move the whole match to another court. Tapping two players
          swaps them too. The link between two partners keeps them together when you redraw. Undo takes back your last change.
        </div>
      )}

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
                    courts={state.courts}
                    usedCourts={draftCourts}
                    players={players}
                    selected={selected}
                    dragging={drag.dragging}
                    edited={draft.editedCourts.includes(c.id)}
                    pairs={draft.lockedPairs}
                    onPair={(a, b) => void attempt(() => api.togglePairLock(a, b))}
                    onTap={(id) => drag.tap(() => void tap(id))()}
                    grabPlayer={grabPlayer}
                    grabMatch={drag.grab({ kind: 'match', courtId: c.id, label: matchLabel(court, players) })}
                    onMove={(to) => void moveMatch(c.id, to)}
                    onLock={() => void attempt(() => api.toggleCourtLock(c.id))}
                    onFix={() => void fix(court)}
                  />
                );
              }
              const over = drag.dragging?.target?.kind === 'court' && drag.dragging.target.id === c.id;
              return (
                <div
                  key={c.id}
                  className={`court ${c.available ? 'free' : 'closed'} ${over ? 'drop-over' : ''}`}
                  data-drop-court={c.available ? c.id : undefined}
                >
                  <strong>{c.name}</strong>
                  <span>{c.available ? (drag.dragging?.item.kind === 'match' ? 'Drop the match here' : 'Free this round') : 'Unavailable'}</span>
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
                  <PlayerChip
                    key={id}
                    player={players.get(id)}
                    selected={selected === id}
                    onClick={drag.tap(() => void tap(id))}
                    onPointerDown={grabPlayer(id)}
                    lifted={drag.dragging?.item.kind === 'player' && drag.dragging.item.id === id}
                    dropOver={drag.dragging?.target?.kind === 'player' && drag.dragging.target.id === id}
                  />
                ))}
              </div>
            )}
            {draft.sittingOut.length >= 2 && freeCourts > 0 && (
              <SinglesOffer sittingOut={draft.sittingOut} freeCourts={freeCourts} players={players} todays={todays} />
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

      {drag.dragging && <div className="drag-ghost" style={{ left: drag.dragging.x, top: drag.dragging.y }}>{drag.dragging.item.label}</div>}
      {confirmEnd && <EndNight onClose={() => setConfirmEnd(false)} />}
      {confirmPublish && state.current && (
        <Modal
          onClose={() => setConfirmPublish(false)}
          title={state.current.startedAt ? `Round ${state.current.number} is still on` : `Round ${state.current.number} hasn't started yet`}
        >
          {state.current.startedAt ? (
            <>
              <p>
                Publishing now ends round {state.current.number} early and puts round {nextNumber} on the board. Usually
                you'd wait for the bell.
              </p>
            </>
          ) : (
            <>
              <p>
                Round {state.current.number} is on the board, but its timer hasn't started. Publishing now takes it down and
                puts round {nextNumber} up instead.
              </p>
            </>
          )}
          <div className="dialog-actions">
            <button type="button" className="btn ghost" onClick={() => setConfirmPublish(false)}>
              {state.current.startedAt ? 'Wait for the bell' : `Keep round ${state.current.number}`}
            </button>
            <button type="button" className="btn primary" onClick={() => void publish(true)}>
              Publish round {nextNumber}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

/**
 * Singles is only for players who've said yes to it, so people can sit out
 * while courts stand empty. The organiser asks them, and taps those happy to
 * play singles today: their change for today, the same as at check-in, so the
 * draft redraws with two of them on a free court.
 */
function SinglesOffer({
  sittingOut,
  freeCourts,
  players,
  todays,
}: {
  sittingOut: PlayerId[];
  freeCourts: number;
  players: Map<PlayerId, StoredPlayer>;
  todays: Map<PlayerId, Partial<PlayerPreferences>>;
}) {
  const wants = (id: PlayerId) => todays.get(id)?.singles ?? players.get(id)?.preferences.singles ?? false;
  const willing = sittingOut.filter(wants).length;
  return (
    <div className="singles-offer">
      <p>
        {freeCourts === 1 ? 'A court is free' : `${freeCourts} courts are free`}, but singles is only for players who've said yes to it. Ask who'd play
        singles today, and tap them.
      </p>
      <div className="chips">
        {sittingOut.map((id) => (
          <button
            key={id}
            type="button"
            className={`singles-toggle ${wants(id) ? 'on' : ''}`}
            aria-pressed={wants(id)}
            title={wants(id) ? 'Tap if they would rather not play singles today' : 'Tap if they are happy to play singles today'}
            onClick={() => void attempt(() => api.changeForToday(id, { ...todays.get(id), singles: !wants(id) }))}
          >
            {wants(id) && <span aria-hidden="true">✓ </span>}
            {players.get(id)?.name ?? 'Player'}
          </button>
        ))}
      </div>
      {willing === 1 && <p className="hint">Singles needs two: tap one more.</p>}
    </div>
  );
}

function matchLabel(court: CourtAssignment, players: Map<PlayerId, StoredPlayer>): string {
  const names = (team: PlayerId[]) => team.map((id) => players.get(id)?.name.split(/\s+/)[0] ?? '?').join(' & ');
  return `${court.courtName}: ${names(court.teams[0])} v ${names(court.teams[1])}`;
}

function DraftCourt({
  court,
  courts,
  usedCourts,
  players,
  selected,
  dragging,
  edited,
  pairs,
  onPair,
  onTap,
  grabPlayer,
  grabMatch,
  onMove,
  onLock,
  onFix,
}: {
  court: CourtAssignment;
  courts: StoredCourt[];
  usedCourts: Map<CourtId, CourtAssignment>;
  players: Map<PlayerId, StoredPlayer>;
  selected: PlayerId | null;
  dragging: Dragging | null;
  edited: boolean;
  pairs: [PlayerId, PlayerId][];
  onPair: (a: PlayerId, b: PlayerId) => void;
  onTap: (id: PlayerId) => void;
  grabPlayer: (id: PlayerId) => (e: ReactPointerEvent) => void;
  grabMatch: (e: ReactPointerEvent) => void;
  onMove: (to: CourtId) => void;
  onLock: () => void;
  onFix: () => void;
}) {
  const warnFor = (id: PlayerId) => {
    const hits = court.warnings.filter((w) => w.players.includes(id));
    return hits.some((w) => w.severity === 'red') ? 'red' : hits.length > 0 ? 'amber' : undefined;
  };
  const sum = (team: PlayerId[]) => team.reduce((s, id) => s + (players.get(id)?.level ?? 0), 0);
  const lifted = dragging?.item.kind === 'match' && dragging.item.courtId === court.courtId;
  const over = dragging?.target?.kind === 'court' && dragging.target.id === court.courtId;

  // The top bar picks up the whole match, except where it has its own controls.
  const grabBar = (e: ReactPointerEvent) => {
    if ((e.target as HTMLElement).closest('button, select')) return;
    grabMatch(e);
  };

  return (
    <div
      className={`court ${court.status} ${court.locked ? 'locked' : ''} ${lifted ? 'lifted' : ''} ${over ? 'drop-over' : ''}`}
      data-drop-court={court.courtId}
    >
      <div className="court-head" onPointerDown={grabBar} title="Drag this bar to move the match to another court">
        <span className="grip" aria-hidden="true">
          ⠿
        </span>
        <label className="court-name" title="Move this match to another court">
          {court.courtName}
          <span className="caret" aria-hidden="true" />
          <select value={court.courtId} onChange={(e) => onMove(e.target.value)} aria-label={`${court.courtName}: move this match to another court`}>
            {courts
              .filter((c) => c.available)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.id === court.courtId ? c.name : usedCourts.has(c.id) ? `Swap with ${c.name}` : `Move to ${c.name}`}
                </option>
              ))}
          </select>
        </label>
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
      {court.teams.map((team, t) => {
        const [a, b] = team;
        const paired = a !== undefined && b !== undefined && pairs.some((pair) => pair.includes(a) && pair.includes(b));
        const chip = (id: PlayerId) => (
          <PlayerChip
            key={id}
            player={players.get(id)}
            selected={selected === id}
            warn={warnFor(id)}
            onClick={() => onTap(id)}
            onPointerDown={grabPlayer(id)}
            lifted={dragging?.item.kind === 'player' && dragging.item.id === id}
            dropOver={dragging?.target?.kind === 'player' && dragging.target.id === id}
          />
        );
        return (
          <div key={t}>
            {t === 1 && <div className="vs">VS</div>}
            <div className={`team ${court.kind === 'singles' ? 'singles' : ''} ${paired ? 'paired' : ''}`}>
              {a !== undefined && chip(a)}
              {a !== undefined && b !== undefined && (
                <PairLink paired={paired} names={[firstName(players.get(a)), firstName(players.get(b))]} onClick={() => onPair(a, b)} />
              )}
              {b !== undefined && chip(b)}
              <span className="sum num" title="Team total, A1 = 9 down to C3 = 1">
                {sum(team)}
              </span>
            </div>
          </div>
        );
      })}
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

const firstName = (player: StoredPlayer | undefined) => player?.name.split(/\s+/)[0] ?? 'this player';

/** The link between two partners: on, they stay partners when the rest is redrawn. */
function PairLink({ paired, names: [a, b], onClick }: { paired: boolean; names: [string, string]; onClick: () => void }) {
  const label = paired ? `${a} and ${b} are kept together. Tap to let Redraw split them.` : `Keep ${a} and ${b} together when you redraw`;
  return (
    <button type="button" className={`pair-link ${paired ? 'on' : ''}`} aria-pressed={paired} aria-label={label} title={label} onClick={onClick}>
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
        <rect x="2" y="8" width="11.5" height="8" rx="4" />
        <rect x="10.5" y="8" width="11.5" height="8" rx="4" />
      </svg>
    </button>
  );
}

/** Today's kind of session. Changing it changes who is on the check-in list, the round length, and (before the first round) the courts. */
function SessionPicker({ state }: { state: ClubState }) {
  if (state.sessionTypes.length < 2) return null;
  return (
    <label className="session-picker" title="Changes the check-in list and the round length, and before the first round, the courts">
      <span>{state.session ? "Today's session" : 'Next session'}</span>
      <select className="input" value={state.sessionType.id} onChange={(e) => void attempt(() => api.setSessionType(e.target.value))}>
        {state.sessionTypes.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
        {!state.sessionTypes.some((t) => t.id === state.sessionType.id) && <option value={state.sessionType.id}>{state.sessionType.name}</option>}
      </select>
    </label>
  );
}

function CurrentRound({ state, onEndNight }: { state: ClubState; onEndNight: () => void }) {
  const now = useNow();
  const round = state.current;
  return (
    <div className={`now-strip ${round?.endedAt ? 'done' : ''}`}>
      <SessionPicker state={state} />
      {round ? (
        <>
          <strong>Round {round.number}</strong>
          {round.endedAt ? (
            <span className="num">finished</span>
          ) : round.endsAt ? (
            <>
              <span className="num">{clock(Date.parse(round.endsAt) - now)}</span>
              <span>left on court</span>
            </>
          ) : (
            <span>is on the board. Start the timer once everyone is on court.</span>
          )}
        </>
      ) : (
        <span>No round on court yet. {state.present.length} checked in.</span>
      )}
      <span style={{ flex: 1 }} />
      {round && !round.endedAt && !round.endsAt && (
        <button type="button" className="btn start" onClick={() => void attempt(() => api.startRound())}>
          Start the {state.roundMinutes} min timer
        </button>
      )}
      {round && !round.endedAt && round.endsAt && (
        <button type="button" className="btn small" onClick={() => void attempt(() => api.endRound())}>
          Ring the bell now
        </button>
      )}
      <button type="button" className="btn small" onClick={onEndNight}>
        End the session
      </button>
    </div>
  );
}

function EndNight({ onClose }: { onClose: () => void }) {
  return (
    <Modal onClose={onClose} title="End today's session?">
      <p>Everyone still here is checked out and the draft is cleared. Today's matches are saved for next week's draws, and a backup is made.</p>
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
          End the session
        </button>
      </div>
    </Modal>
  );
}
