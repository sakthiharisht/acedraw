import { useMemo, useState } from 'react';
import type { ClubState, Feedback, StoredPlayer } from '../../../shared/types';
import { api, useNow } from '../api';
import { Modal } from '../components/Modal';
import { Grade } from '../components/Player';
import { PlayerForm } from '../components/PlayerForm';
import { attempt, notify } from '../components/toast';
import { clock, nameMatches } from '../format';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const firstName = (p: StoredPlayer) => p.name.split(/\s+/)[0] ?? p.name;

/** The kiosk: players find their name and check in, or add themselves. */
export function CheckIn({ state }: { state: ClubState }) {
  const [query, setQuery] = useState('');
  const [letter, setLetter] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<StoredPlayer | null>(null);
  const [adding, setAdding] = useState(false);

  const present = useMemo(() => new Set(state.present), [state.present]);
  const active = useMemo(() => state.players.filter((p) => p.active), [state.players]);
  const byId = useMemo(() => new Map(state.players.map((p) => [p.id, p])), [state.players]);
  const startsWith = (p: StoredPlayer, l: string) => p.name.split(/\s+/).some((w) => w.toUpperCase().startsWith(l));
  const usedLetters = useMemo(() => new Set(LETTERS.filter((l) => active.some((p) => startsWith(p, l)))), [active]);

  const results = query.trim()
    ? active.filter((p) => nameMatches(p.name, query))
    : letter
      ? active.filter((p) => startsWith(p, letter))
      : [];

  const reset = () => {
    setQuery('');
    setLetter(null);
  };

  const checkIn = async (player: StoredPlayer) => {
    if (present.has(player.id)) {
      setLeaving(player);
      return;
    }
    await attempt(async () => {
      await api.checkIn(player.id);
      notify(`Welcome, ${firstName(player)}! You're checked in.`, 'good');
      reset();
    });
  };

  return (
    <div className="checkin">
      <section className="checkin-main">
        <h1>Find your name</h1>
        <input
          className="search"
          placeholder="Start typing your name…"
          value={query}
          autoFocus
          onChange={(e) => {
            setQuery(e.target.value);
            setLetter(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && results.length === 1) void checkIn(results[0]!);
            if (e.key === 'Escape') reset();
          }}
        />
        <div className="letters">
          {LETTERS.map((l) => (
            <button
              key={l}
              type="button"
              className={`letter ${letter === l ? 'active' : ''}`}
              disabled={!usedLetters.has(l)}
              onClick={() => {
                setQuery('');
                setLetter(letter === l ? null : l);
              }}
            >
              {l}
            </button>
          ))}
        </div>

        {results.length > 0 ? (
          <div className="results">
            {results.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`result ${present.has(p.id) ? 'here' : ''}`}
                onClick={() => void checkIn(p)}
              >
                <span className="name">{p.name}</span>
                {present.has(p.id) ? <span className="here-tag">Here · tap to leave</span> : <Grade player={p} />}
              </button>
            ))}
          </div>
        ) : (
          <div className="prompt">
            {query.trim() ? <div>No one called “{query.trim()}” yet.</div> : <div>Type your name or tap the first letter of it.</div>}
            <button type="button" className="btn big primary" onClick={() => setAdding(true)}>
              New to club night? Add yourself
            </button>
          </div>
        )}
      </section>

      <aside className="side">
        <RoundCard state={state} />
        <div className="card" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
          <h2 className="section-title">Here tonight · {state.present.length}</h2>
          {state.present.length === 0 ? (
            <div className="muted">Nobody yet. Be the first!</div>
          ) : (
            <div className="here-list">
              {state.present
                .map((id) => byId.get(id))
                .filter((p): p is StoredPlayer => p !== undefined)
                .map((p) => (
                  <button key={p.id} type="button" className="here-row" onClick={() => setLeaving(p)}>
                    <span className="name">{p.name}</span>
                    <span className="out">Leaving?</span>
                    <Grade player={p} />
                  </button>
                ))}
            </div>
          )}
        </div>
      </aside>

      {leaving && <LeaveDialog player={leaving} onClose={() => setLeaving(null)} />}
      {adding && <AddYourself initialName={query} onClose={() => setAdding(false)} onAdded={reset} />}
    </div>
  );
}

function RoundCard({ state }: { state: ClubState }) {
  const now = useNow();
  const round = state.current;
  return (
    <div className="card status-card">
      <h2 className="section-title">{round ? `Round ${round.number}` : 'Club night'}</h2>
      {!round && <div>The first round will be drawn soon.</div>}
      {round && !round.endedAt && (
        <>
          <div className="big-clock">{clock(Date.parse(round.endsAt) - now)}</div>
          <div className="muted">left in this round · check the board for your court</div>
        </>
      )}
      {round?.endedAt && <div>Round finished. The next draw is on its way.</div>}
    </div>
  );
}

function LeaveDialog({ player, onClose }: { player: StoredPlayer; onClose: () => void }) {
  const leave = async (feedback?: Feedback) => {
    await attempt(async () => {
      await api.checkOut(player.id, feedback);
      notify(`Thanks for coming, ${firstName(player)}!`, 'good');
      onClose();
    });
  };
  return (
    <Modal onClose={onClose}>
      <h2>Heading off, {firstName(player)}?</h2>
      <p>How were your games tonight? It helps us draw better matches next time.</p>
      <div className="choices">
        <button type="button" className="choice" onClick={() => void leave('too-easy')}>
          Too easy
        </button>
        <button type="button" className="choice" onClick={() => void leave('just-right')}>
          Just right
        </button>
        <button type="button" className="choice" onClick={() => void leave('too-hard')}>
          Too hard
        </button>
      </div>
      <div className="dialog-actions">
        <button type="button" className="btn ghost" onClick={onClose}>
          I'm staying
        </button>
        <button type="button" className="btn" onClick={() => void leave()}>
          Just check me out
        </button>
      </div>
    </Modal>
  );
}

function AddYourself({ initialName, onClose, onAdded }: { initialName: string; onClose: () => void; onAdded: () => void }) {
  return (
    <Modal onClose={onClose}>
      <h2>Welcome!</h2>
      <p>Add yourself once and you'll be on the list from now on.</p>
      <PlayerForm
        mode="kiosk"
        initialName={initialName}
        submitLabel="Add me and check in"
        onCancel={onClose}
        onSubmit={(player) =>
          attempt(async () => {
            await api.addPlayer(player, true);
            notify(`Welcome to the club, ${player.name.trim().split(/\s+/)[0]}! You're checked in.`, 'good');
            onAdded();
            onClose();
          }).then(() => undefined)
        }
      />
    </Modal>
  );
}
