import { useEffect, useMemo, useRef, useState } from 'react';
import type { GameStyle, PlayerId, PlayerPreferences } from '../../../engine/types';
import type { ClubState, Feedback, StoredPlayer } from '../../../shared/types';
import { api, useNow } from '../api';
import { PickAny, PickOne } from '../components/Choice';
import { GamesYouLike } from '../components/Likes';
import { Modal } from '../components/Modal';
import { Grade } from '../components/Player';
import { SignUp } from '../components/SignUp';
import { SpeakButton } from '../components/Speak';
import { attempt, notify } from '../components/toast';
import { clock, nameMatches } from '../format';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
/** After this long with nobody touching the screen, the search clears and the list goes back to the top. */
const IDLE_RESET_MS = 60_000;

const firstName = (p: StoredPlayer) => p.name.split(/\s+/)[0] ?? p.name;
const byName = (a: StoredPlayer, b: StoredPlayer) => a.name.localeCompare(b.name, 'en-NZ', { sensitivity: 'base' });
/** The letter a name is filed under: its first letter without accents, or # for anything else. */
const fileUnder = (name: string) => {
  const first = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').charAt(0).toUpperCase();
  return LETTERS.includes(first) ? first : '#';
};

/** The kiosk: everyone on the club list, A to Z. Players tap their name to check in, or add themselves. */
export function CheckIn({ state }: { state: ClubState }) {
  const [query, setQuery] = useState('');
  const [leaving, setLeaving] = useState<StoredPlayer | null>(null);
  /** Signing up: answering the questions here, or with a code from the sign-up page for phones. */
  const [adding, setAdding] = useState<'new' | 'code' | null>(null);
  const [telling, setTelling] = useState(false);
  const [changing, setChanging] = useState<StoredPlayer | null>(null);
  const [liking, setLiking] = useState<StoredPlayer | null>(null);
  const [justIn, setJustIn] = useState<PlayerId | null>(null);
  const [jumpTo, setJumpTo] = useState<string | null>(null);
  const [atLetter, setAtLetter] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);

  const present = useMemo(() => new Set(state.present), [state.present]);
  // Only the people this session is for: juniors at junior sessions, adults at adults' sessions.
  const who = state.sessionType.who;
  const active = useMemo(
    () => state.players.filter((p) => p.active && (who === 'everyone' || (who === 'juniors') === p.junior)).sort(byName),
    [state.players, who],
  );
  const byId = useMemo(() => new Map(state.players.map((p) => [p.id, p])), [state.players]);
  const todays = useMemo(() => new Map(state.changesForToday.map((c) => [c.playerId, c.preferences])), [state.changesForToday]);
  const usedLetters = useMemo(() => new Set(active.map((p) => fileUnder(p.name))), [active]);

  const searching = query.trim() !== '';
  const shown = searching ? active.filter((p) => nameMatches(p.name, query)) : active;
  const groups = useMemo(() => {
    const out: { letter: string; players: StoredPlayer[] }[] = [];
    for (const p of shown) {
      const letter = fileUnder(p.name);
      const last = out[out.length - 1];
      if (last?.letter === letter) last.players.push(p);
      else out.push({ letter, players: [p] });
    }
    return out;
  }, [shown]);

  // Tapping a letter scrolls to it; the list itself never changes.
  useEffect(() => {
    if (!jumpTo || !list.current) return;
    const section = list.current.querySelector<HTMLElement>(`[data-letter="${jumpTo}"]`);
    if (section) list.current.scrollTop = section.offsetTop;
    setAtLetter(jumpTo);
    setJumpTo(null);
  }, [jumpTo, groups]);

  // A kiosk: once nobody has touched it for a while, it starts fresh for the next arrival.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        setQuery('');
        setAtLetter(null);
        list.current?.scrollTo({ top: 0 });
      }, IDLE_RESET_MS);
    };
    arm();
    const events = ['pointerdown', 'keydown', 'wheel'] as const;
    for (const e of events) window.addEventListener(e, arm, { passive: true });
    return () => {
      clearTimeout(timer);
      for (const e of events) window.removeEventListener(e, arm);
    };
  }, []);

  useEffect(() => {
    if (!justIn) return;
    const timer = setTimeout(() => setJustIn(null), 2500);
    return () => clearTimeout(timer);
  }, [justIn]);

  const jump = (letter: string) => {
    setQuery('');
    setJumpTo(letter);
  };

  /** Keeps the letter strip in step with the list as it scrolls. */
  const onScroll = () => {
    const el = list.current;
    if (!el) return;
    let current: string | null = null;
    for (const section of el.querySelectorAll<HTMLElement>('[data-letter]')) {
      if (section.offsetTop <= el.scrollTop + 8) current = section.dataset.letter ?? null;
      else break;
    }
    setAtLetter(el.scrollTop > 0 ? current : null);
  };

  const checkIn = async (player: StoredPlayer) => {
    if (present.has(player.id)) {
      setLeaving(player);
      return;
    }
    await attempt(async () => {
      await api.checkIn(player.id);
      setJustIn(player.id);
      notify(`Welcome, ${firstName(player)}! You're checked in.`, 'good', [
        { label: 'Change for today', run: () => setChanging(player) },
        {
          label: 'Undo',
          run: () =>
            void attempt(async () => {
              await api.undoCheckIn(player.id);
              notify(`${firstName(player)} is no longer checked in`);
            }),
        },
      ]);
    });
  };

  return (
    <div className="checkin">
      <section className="checkin-main">
        <div className="checkin-head">
          <h1>Tap your name to check in</h1>
          {/* Right to left, so signing up stays on the top line. */}
          <div className="checkin-actions">
            <button type="button" className="btn primary" onClick={() => setAdding('new')}>
              New here? Add yourself
            </button>
            <button type="button" className="btn" onClick={() => setAdding('code')}>
              Have a sign-up code?
            </button>
            <button type="button" className="btn ghost" onClick={() => setTelling(true)}>
              Tell the organisers something
            </button>
          </div>
        </div>
        <div className="search-wrap">
          <input
            ref={search}
            className="search"
            placeholder="Or type your name…"
            value={query}
            autoFocus
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && shown.length === 1) {
                void checkIn(shown[0]!);
                // Typing straight away replaces the name, ready for the next person.
                e.currentTarget.select();
              }
              if (e.key === 'Escape') setQuery('');
            }}
          />
          {searching && (
            <button
              type="button"
              className="search-clear"
              aria-label="Clear the search"
              onClick={() => {
                setQuery('');
                search.current?.focus();
              }}
            >
              ×
            </button>
          )}
        </div>
        <div className="letters" aria-label="Jump to a letter">
          {LETTERS.map((l) => (
            <button
              key={l}
              type="button"
              className={`letter ${!searching && atLetter === l ? 'active' : ''}`}
              disabled={!usedLetters.has(l)}
              onClick={() => jump(l)}
            >
              {l}
            </button>
          ))}
        </div>

        {shown.length > 0 ? (
          <div className="roster" ref={list} onScroll={onScroll}>
            {groups.map((g) => (
              <section key={g.letter} className="roster-group" data-letter={g.letter}>
                <h2 className="roster-letter">{g.letter}</h2>
                <div className="results">
                  {g.players.map((p) => {
                    const here = present.has(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        className={`result ${here ? 'here' : ''} ${justIn === p.id ? 'just-in' : ''}`}
                        onClick={() => void checkIn(p)}
                      >
                        <span className="name">{p.name}</span>
                        {here ? <span className="here-tag">✓ Here</span> : <Grade player={p} />}
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="prompt">
            {searching ? <div>No one called “{query.trim()}” yet.</div> : <div>No one on the club list yet.</div>}
            <div className="prompt-actions">
              <button type="button" className="btn big primary" onClick={() => setAdding('new')}>
                New here? Add yourself
              </button>
              <button type="button" className="btn big" onClick={() => setAdding('code')}>
                Have a sign-up code?
              </button>
            </div>
          </div>
        )}
      </section>

      <aside className="side">
        <RoundCard state={state} />
        <div className="card" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
          <h2 className="section-title">Here today · {state.present.length}</h2>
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
                    {todays.has(p.id) && (
                      <span className="today-tag" title={`Today: ${describeChange(todays.get(p.id)!, p)}`}>
                        Changed today
                      </span>
                    )}
                    <span className="out">Leaving?</span>
                    <Grade player={p} />
                  </button>
                ))}
            </div>
          )}
        </div>
      </aside>

      {leaving && (
        <LeaveDialog
          player={leaving}
          onClose={() => setLeaving(null)}
          onChangeForToday={() => {
            setChanging(leaving);
            setLeaving(null);
          }}
        />
      )}
      {changing && (
        <ChangeForToday
          player={byId.get(changing.id) ?? changing}
          change={todays.get(changing.id)}
          onClose={() => setChanging(null)}
          onUsual={() => {
            setLiking(byId.get(changing.id) ?? changing);
            setChanging(null);
          }}
        />
      )}
      {liking && <GamesYouLike player={byId.get(liking.id) ?? liking} onClose={() => setLiking(null)} />}
      {telling && <TellUs players={state.players.filter((p) => p.active).sort(byName)} voice={state.voiceTyping} onClose={() => setTelling(false)} />}
      {adding && (
        <SignUp
          initialName={query.trim()}
          withCode={adding === 'code'}
          aiReady={state.ai.state === 'ready'}
          voice={state.voiceTyping}
          junior={who === 'juniors'}
          onClose={() => setAdding(null)}
          onAdded={(player) => {
            setQuery('');
            setAdding(null);
            setJustIn(player.id);
            notify(`Welcome to the club, ${firstName(player)}! You're checked in.`, 'good');
          }}
        />
      )}
    </div>
  );
}

function RoundCard({ state }: { state: ClubState }) {
  const now = useNow();
  const round = state.current;
  return (
    <div className="card status-card">
      <h2 className="section-title">{round ? `Round ${round.number}` : state.sessionType.name}</h2>
      {!round && <div>The first round will be drawn soon.</div>}
      {round && !round.endedAt && !round.endsAt && <div>The draw is on the board. Head to your court; the timer starts once everyone is on.</div>}
      {round && !round.endedAt && round.endsAt && (
        <>
          <div className="big-clock">{clock(Date.parse(round.endsAt) - now)}</div>
          <div className="muted">left in this round · check the board for your court</div>
        </>
      )}
      {round?.endedAt && <div>Round finished. The next draw is on its way.</div>}
    </div>
  );
}

function LeaveDialog({ player, onClose, onChangeForToday }: { player: StoredPlayer; onClose: () => void; onChangeForToday: () => void }) {
  const [comment, setComment] = useState('');
  const leave = async (feedback?: Feedback) => {
    await attempt(async () => {
      await api.checkOut(player.id, feedback, comment.trim() || undefined);
      notify(`Thanks for coming, ${firstName(player)}!`, 'good');
      onClose();
    });
  };
  return (
    <Modal onClose={onClose} title={`Heading off, ${firstName(player)}?`}>
      <p>How were your games today? It helps us draw better matches next time.</p>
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
      <label className="field comment">
        <span>Anything to tell the organisers?</span>
        <input
          className="input"
          value={comment}
          maxLength={500}
          onChange={(e) => setComment(e.target.value)}
          placeholder={'Optional, e.g. "More mixed doubles, please"'}
        />
      </label>
      <div className="dialog-actions">
        <button type="button" className="btn ghost leave-change" onClick={onChangeForToday}>
          Staying, but change something for today
        </button>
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

const STYLES: [GameStyle, string][] = [
  ['competitive', 'Hard-fought'],
  ['social', 'Relaxed'],
  ['either', 'Either is fine'],
];
const FORMATS: [PlayerPreferences['doublesFormat'], string][] = [
  ['any', 'Any doubles'],
  ['mixed', 'Mixed'],
  ['same-gender', "Men's or ladies'"],
];

/** A change for today in a few words: "relaxed games, no singles". */
function describeChange(change: Partial<PlayerPreferences>, player: StoredPlayer): string {
  const parts: string[] = [];
  if (change.gameStyle) parts.push({ competitive: 'hard-fought games', social: 'relaxed games', either: 'any games' }[change.gameStyle]);
  if (change.playWithStronger !== undefined) parts.push(change.playWithStronger ? 'happy to play stronger players' : 'not with stronger players');
  if (change.playWithWeaker !== undefined) parts.push(change.playWithWeaker ? 'happy to play newer players' : 'not with newer players');
  if (change.singles !== undefined) parts.push(change.singles ? 'singles if a court is free' : 'no singles');
  if (change.doublesFormat) parts.push({ any: 'any doubles', mixed: 'mixed doubles', 'same-gender': "men's or ladies' doubles" }[change.doublesFormat]);
  return parts.join(', ') || `as ${firstName(player)} usually likes`;
}

/** "Change for today": something different for this session only. Their profile stays as it is. */
function ChangeForToday({
  player,
  change,
  onClose,
  onUsual,
}: {
  player: StoredPlayer;
  change: Partial<PlayerPreferences> | undefined;
  onClose: () => void;
  /** To change what they usually like instead, for every session. */
  onUsual: () => void;
}) {
  const usual = player.preferences;
  const [prefs, setPrefs] = useState<PlayerPreferences>({ ...usual, ...change });
  const set = <K extends keyof PlayerPreferences>(key: K, value: PlayerPreferences[K] | undefined) =>
    value !== undefined && setPrefs((now) => ({ ...now, [key]: value }));
  const differs = (Object.keys(usual) as (keyof PlayerPreferences)[]).filter((key) => prefs[key] !== usual[key]);
  const usually = (key: keyof PlayerPreferences, text: string) =>
    differs.includes(key) ? <em className="usually">usually {text}</em> : null;

  const save = () =>
    attempt(async () => {
      const different = Object.fromEntries(differs.map((key) => [key, prefs[key]])) as Partial<PlayerPreferences>;
      await api.changeForToday(player.id, differs.length > 0 ? different : null);
      notify(
        differs.length > 0
          ? `Got it, ${firstName(player)}: ${describeChange(different, player)}, just for today.`
          : `Back to your usual, ${firstName(player)}.`,
        'good',
      );
      onClose();
    });

  return (
    <Modal
      wide
      onClose={onClose}
      title={`Anything different today, ${firstName(player)}?`}
      footer={
        <>
          <button type="button" className="btn ghost" onClick={onUsual}>
            Change what you usually like
          </button>
          <span className="grow" />
          <button type="button" className="btn ghost big" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary big" disabled={differs.length === 0 && !change} onClick={() => void save()}>
            {differs.length === 0 && change ? 'Back to my usual' : 'Save for today'}
          </button>
        </>
      }
    >
      <p>Just for today's games. Next time you're back to your usual.</p>
      <div className="likes">
        <PickOne
          label={<>The games you'd like today {usually('gameStyle', STYLES.find(([v]) => v === usual.gameStyle)![1].toLowerCase())}</>}
          columns={3}
          options={STYLES.map(([value, label]) => ({ value, label }))}
          value={prefs.gameStyle}
          onChange={(v) => set('gameStyle', v)}
        />
        <PickAny
          label={
            <>
              Happy to play today{' '}
              {usually('playWithStronger', usual.playWithStronger ? 'with stronger players' : 'not with stronger players') ??
                usually('playWithWeaker', usual.playWithWeaker ? 'with newer players' : 'not with newer players')}
            </>
          }
          columns={2}
          items={[
            { key: 'stronger', label: 'With stronger players', on: prefs.playWithStronger, toggle: () => set('playWithStronger', !prefs.playWithStronger) },
            { key: 'newer', label: 'With newer players', on: prefs.playWithWeaker, toggle: () => set('playWithWeaker', !prefs.playWithWeaker) },
          ]}
        />
        <PickOne
          label={<>Singles if a court is free {usually('singles', usual.singles ? 'yes' : 'no')}</>}
          columns={2}
          options={[
            { value: true, label: 'Yes' },
            { value: false, label: 'No singles today' },
          ]}
          value={prefs.singles}
          onChange={(v) => set('singles', v)}
        />
        {player.gender && (
          <PickOne
            label={<>Doubles today {usually('doublesFormat', FORMATS.find(([v]) => v === usual.doublesFormat)![1].toLowerCase())}</>}
            columns={3}
            options={FORMATS.map(([value, label]) => ({ value, label }))}
            value={prefs.doublesFormat}
            onChange={(v) => set('doublesFormat', v)}
          />
        )}
      </div>
    </Modal>
  );
}

/** The feedback screen: anyone on the list can tell the organisers something, at any time. */
function TellUs({ players, voice, onClose }: { players: StoredPlayer[]; /** Voice typing is set up. */ voice: boolean; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [who, setWho] = useState<StoredPlayer | null>(null);
  const [words, setWords] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  const matches = query.trim() ? players.filter((p) => nameMatches(p.name, query)).slice(0, 8) : [];

  const send = () =>
    attempt(async () => {
      await api.leaveComment(who!.id, words);
      notify(`Thanks, ${firstName(who!)}. The organisers will see that.`, 'good');
      onClose();
    });

  return (
    <Modal onClose={onClose} title="Tell the organisers something">
      {!who ? (
        <>
          <p>Something about your games, who you'd like to play with, or anything else. First, who are you?</p>
          <input className="input large" autoFocus placeholder="Type your name…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <div className="tell-names">
            {matches.map((p) => (
              <button key={p.id} type="button" className="result" onClick={() => setWho(p)}>
                <span className="name">{p.name}</span>
              </button>
            ))}
            {query.trim() && matches.length === 0 && <div className="muted">No one called “{query.trim()}” on the list.</div>}
          </div>
          <div className="dialog-actions">
            <button type="button" className="btn ghost" onClick={onClose}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <>
          <p>
            Hi {firstName(who)}. {voice ? 'Say it or type it' : 'Write it'} in your own words, like "No singles for me this month" or "I'd love more
            hard-fought games". The organisers read every one.
          </p>
          {voice && (
            <div className="speak-row">
              <SpeakButton
                onText={(text) => {
                  setWords((now) => (now.trim() ? `${now.trim()} ${text}` : text).slice(0, 500));
                  box.current?.focus();
                }}
              />
              <span className="muted">Written down on this PC for you to check. Nothing is recorded or kept.</span>
            </div>
          )}
          <textarea
            ref={box}
            className="input"
            rows={4}
            autoFocus={!voice}
            maxLength={500}
            value={words}
            placeholder={voice ? 'Or type it here' : undefined}
            onChange={(e) => setWords(e.target.value)}
          />
          <div className="dialog-actions">
            <button type="button" className="btn ghost" onClick={() => setWho(null)}>
              That's not me
            </button>
            <button type="button" className="btn primary" disabled={words.trim().length < 2} onClick={() => void send()}>
              Send to the organisers
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
