import { useMemo, useState, type FormEvent } from 'react';
import type { Gender } from '../../../engine/types';
import type { ClubState, Feedback, SelfRating, StoredPlayer } from '../../../shared/types';
import { api, useNow } from '../api';
import { Modal } from '../components/Modal';
import { Grade } from '../components/Player';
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

const RATINGS: { rating: SelfRating; label: string }[] = [
  { rating: 'A', label: 'Strong club or interclub player' },
  { rating: 'B', label: 'Regular club player' },
  { rating: 'C', label: 'Newer, or getting back into it' },
];

function AddYourself({ initialName, onClose, onAdded }: { initialName: string; onClose: () => void; onAdded: () => void }) {
  const [name, setName] = useState(initialName.trim().replace(/\b\w/g, (c) => c.toUpperCase()));
  const [rating, setRating] = useState<SelfRating | null>(null);
  const [gender, setGender] = useState<Gender | undefined>();
  const [stronger, setStronger] = useState(true);
  const [weaker, setWeaker] = useState(true);
  const [singles, setSingles] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !rating) return;
    await attempt(async () => {
      await api.addPlayer(
        {
          name,
          selfRating: rating,
          ...(gender ? { gender } : {}),
          preferences: { playWithStronger: stronger, playWithWeaker: weaker, singles },
        },
        true,
      );
      notify(`Welcome to the club, ${name.trim().split(/\s+/)[0]}! You're checked in.`, 'good');
      onAdded();
      onClose();
    });
  };

  return (
    <Modal onClose={onClose}>
      <form onSubmit={submit}>
        <h2>Welcome!</h2>
        <p>Add yourself once and you'll be on the list from now on.</p>
        <label className="field">
          <span>Your name</span>
          <input className="input large" value={name} autoFocus onChange={(e) => setName(e.target.value)} placeholder="First and last name" />
        </label>
        <div className="field">
          <span>How would you rate yourself?</span>
          <div className="choices">
            {RATINGS.map((r) => (
              <button key={r.rating} type="button" className={`choice ${rating === r.rating ? 'on' : ''}`} onClick={() => setRating(r.rating)}>
                <span className="letter-big">{r.rating}</span>
                <small>{r.label}</small>
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <span>I'm happy to play</span>
          <div className="toggle-row">
            <button type="button" className={`toggle ${stronger ? 'on' : ''}`} onClick={() => setStronger(!stronger)}>
              with stronger players
            </button>
            <button type="button" className={`toggle ${weaker ? 'on' : ''}`} onClick={() => setWeaker(!weaker)}>
              with newer players
            </button>
            <button type="button" className={`toggle ${singles ? 'on' : ''}`} onClick={() => setSingles(!singles)}>
              singles if a court is free
            </button>
          </div>
        </div>
        <div className="field">
          <span>For mixed doubles (optional)</span>
          <div className="toggle-row">
            {(['female', 'male'] as const).map((g) => (
              <button key={g} type="button" className={`toggle ${gender === g ? 'on' : ''}`} onClick={() => setGender(gender === g ? undefined : g)}>
                {g === 'female' ? 'Woman' : 'Man'}
              </button>
            ))}
          </div>
        </div>
        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary big" disabled={!name.trim() || !rating}>
            Add me and check in
          </button>
        </div>
      </form>
    </Modal>
  );
}
