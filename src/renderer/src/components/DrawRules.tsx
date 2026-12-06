import { useMemo, useState, type FormEvent } from 'react';
import type { CourtId, PlayerId } from '../../../engine/types';
import type { ClubState, DrawRule, NewRule, NoteReading, RuleKind, StoredPlayer } from '../../../shared/types';
import { api } from '../api';
import { playersById } from '../format';
import { attempt, notify } from './toast';

const KINDS: { kind: RuleKind; label: string }[] = [
  { kind: 'partners', label: 'Partners' },
  { kind: 'apart', label: 'Keep apart' },
  { kind: 'court', label: 'On a court' },
];

export function describeRule(rule: Pick<DrawRule, 'kind' | 'players' | 'courtId'>, state: ClubState, players: Map<PlayerId, StoredPlayer>): string {
  const name = (id: PlayerId | undefined) => (id && players.get(id)?.name) ?? 'Someone who left';
  const [a, b] = rule.players;
  if (rule.kind === 'partners') return `${name(a)} partners ${name(b)}`;
  if (rule.kind === 'apart') return `${name(a)} and ${name(b)} on different courts`;
  return `${name(a)} on ${state.courts.find((c) => c.id === rule.courtId)?.name ?? 'a court'}`;
}

/** Requests for the draw: partners, keep apart, keep on a court. The engine draws around them. */
export function DrawRules({ state }: { state: ClubState }) {
  const players = useMemo(() => playersById(state), [state]);
  const [adding, setAdding] = useState(false);
  const aiReady = state.ai.state === 'ready';

  return (
    <section className="rules">
      <div className="rules-row">
        <span className="hint">Requests:</span>
        {state.rules.length === 0 && <span className="hint">none</span>}
        {state.rules.map((rule) => (
          <span key={rule.id} className={`rule-chip rule-${rule.kind}`} title={rule.note ? `From your note: "${rule.note}"` : undefined}>
            {describeRule(rule, state, players)}
            <small>{rule.today ? 'today' : 'every session'}</small>
            <button type="button" aria-label="Remove this request" title="Remove" onClick={() => void attempt(() => api.removeRule(rule.id))}>
              ×
            </button>
          </span>
        ))}
        <button type="button" className="btn ghost small" onClick={() => setAdding(!adding)}>
          {adding ? 'Done' : '+ Add a request'}
        </button>
      </div>
      {adding && (
        <div className="rules-add">
          {aiReady && <ReadNote state={state} players={players} />}
          <RuleBuilder state={state} />
        </div>
      )}
    </section>
  );
}

/** The organiser types a note; the assistant turns it into requests to confirm. */
function ReadNote({ state, players }: { state: ClubState; players: Map<PlayerId, StoredPlayer> }) {
  const [note, setNote] = useState('');
  const [reading, setReading] = useState<NoteReading | null>(null);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);

  const read = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    await attempt(async () => {
      const answer = await api.aiReadNote(note);
      setReading(answer);
      setChosen(new Set(answer.rules.map((_, i) => i)));
      if (answer.rules.length === 0 && answer.leftOver.length === 0) notify("Couldn't find a request in that note. Add it by hand below.", 'info');
    });
    setBusy(false);
  };

  const add = async () => {
    if (!reading) return;
    const rules = reading.rules.filter((_, i) => chosen.has(i));
    await attempt(async () => {
      await api.addRules(rules);
      notify(`Added ${rules.length === 1 ? 'the request' : `${rules.length} requests`}. The draft has been redrawn around ${rules.length === 1 ? 'it' : 'them'}.`, 'good');
      setReading(null);
      setNote('');
    });
  };

  return (
    <div className="read-note">
      <form className="inline" onSubmit={(e) => void read(e)}>
        <input
          className="input"
          style={{ flex: 1 }}
          value={note}
          maxLength={1000}
          onChange={(e) => setNote(e.target.value)}
          placeholder={'Type a note, like "Bob\'s knee is sore, keep him on Court 1" or "keep Sue and Tom apart"'}
        />
        <button type="submit" className="btn" disabled={busy || note.trim().length < 4}>
          {busy ? 'Reading…' : 'Read my note'}
        </button>
      </form>
      {reading && (
        <div className="note-reading">
          {reading.rules.length > 0 && (
            <>
              <p>The AI assistant read this as:</p>
              <ul>
                {reading.rules.map((rule, i) => (
                  <li key={i}>
                    <label>
                      <input
                        type="checkbox"
                        checked={chosen.has(i)}
                        onChange={() => {
                          const next = new Set(chosen);
                          if (next.has(i)) next.delete(i);
                          else next.add(i);
                          setChosen(next);
                        }}
                      />
                      {describeRule(rule, state, players)} <small>{rule.today ? 'today' : 'every session'}</small>
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}
          {reading.leftOver.length > 0 && (
            <ul className="left-over">
              {reading.leftOver.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          )}
          <div className="inline">
            {reading.rules.length > 0 && (
              <button type="button" className="btn primary" disabled={chosen.size === 0} onClick={() => void add()}>
                Add {chosen.size === 1 ? 'this request' : `these ${chosen.size} requests`}
              </button>
            )}
            <button type="button" className="btn ghost" onClick={() => setReading(null)}>
              {reading.rules.length > 0 ? 'Cancel' : 'OK'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Adding a request by hand. */
function RuleBuilder({ state }: { state: ClubState }) {
  const [kind, setKind] = useState<RuleKind>('partners');
  const [first, setFirst] = useState<PlayerId>('');
  const [second, setSecond] = useState<PlayerId>('');
  const [court, setCourt] = useState<CourtId>('');
  const [always, setAlways] = useState(false);

  const here = new Set(state.present);
  const active = state.players.filter((p) => p.active).sort((a, b) => a.name.localeCompare(b.name));
  const options = (
    <>
      <option value="">Choose a player</option>
      <optgroup label="Here today">
        {active
          .filter((p) => here.has(p.id))
          .map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
      </optgroup>
      <optgroup label="Everyone else">
        {active
          .filter((p) => !here.has(p.id))
          .map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
      </optgroup>
    </>
  );
  const ready = kind === 'court' ? first !== '' && court !== '' : first !== '' && second !== '' && first !== second;

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const rule: NewRule =
      kind === 'court'
        ? { kind, players: [first], courtId: court, today: true }
        : { kind, players: [first, second], courtId: null, today: !always };
    await attempt(async () => {
      await api.addRules([rule]);
      setFirst('');
      setSecond('');
    });
  };

  return (
    <form className="rule-builder" onSubmit={(e) => void add(e)}>
      <span className="hint">{state.ai.state === 'ready' ? 'Or add one by hand:' : 'Add a request:'}</span>
      <div className="toggle-row">
        {KINDS.map((k) => (
          <button key={k.kind} type="button" className={`toggle ${kind === k.kind ? 'on' : ''}`} onClick={() => setKind(k.kind)}>
            {k.label}
          </button>
        ))}
      </div>
      <select className="input" value={first} onChange={(e) => setFirst(e.target.value)}>
        {options}
      </select>
      {kind === 'court' ? (
        <select className="input" value={court} onChange={(e) => setCourt(e.target.value)}>
          <option value="">Choose a court</option>
          {state.courts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      ) : (
        <select className="input" value={second} onChange={(e) => setSecond(e.target.value)}>
          {options}
        </select>
      )}
      {kind !== 'court' && (
        <div className="toggle-row">
          <button type="button" className={`toggle ${!always ? 'on' : ''}`} onClick={() => setAlways(false)}>
            Today
          </button>
          <button type="button" className={`toggle ${always ? 'on' : ''}`} onClick={() => setAlways(true)}>
            Every session
          </button>
        </div>
      )}
      <button type="submit" className="btn primary" disabled={!ready}>
        Add
      </button>
    </form>
  );
}
