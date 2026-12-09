import { useEffect, useState, type FormEvent } from 'react';
import type { AiStatus, BoardKind, ClubState, ScreenInfo, SessionFor, SessionTime, SessionType } from '../../../shared/types';
import { api, useClubLogo } from '../api';
import { PickAny, PickOne } from '../components/Choice';
import { RecoveryCodeDialog } from '../components/PinRecovery';
import { attempt, notify } from '../components/toast';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WHO: { who: SessionFor; label: string }[] = [
  { who: 'everyone', label: 'Everyone' },
  { who: 'adults', label: 'Adults only' },
  { who: 'juniors', label: 'Juniors only' },
];

export function Settings({ state }: { state: ClubState }) {
  const [clubName, setClubName] = useState(state.clubName);
  const [currentPin, setCurrentPin] = useState('');
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const logo = useClubLogo(state.clubLogoVersion);

  const savePin = async (e: FormEvent) => {
    e.preventDefault();
    if (pin !== confirm) return notify("The two PINs don't match", 'error');
    await attempt(async () => {
      setRecoveryCode(await api.setOrganiserPin(pin, currentPin));
      notify('Organiser PIN saved', 'good');
      setCurrentPin('');
      setPin('');
      setConfirm('');
    });
  };

  return (
    <div className="settings">
      <div className="card">
        <h2>Club</h2>
        <p>Shown at the top of every screen and on the board.</p>
        <form
          className="inline"
          onSubmit={(e) => {
            e.preventDefault();
            void attempt(async () => {
              await api.setClubName(clubName);
              notify('Saved', 'good');
            });
          }}
        >
          <input className="input" style={{ flex: 1 }} value={clubName} onChange={(e) => setClubName(e.target.value)} />
          <button type="submit" className="btn" disabled={clubName.trim() === state.clubName}>
            Save
          </button>
        </form>
      </div>

      <div className="card">
        <h2>Club logo</h2>
        <p>Shown on the top bar and on the players' board. Both are dark, so a white or light logo works best.</p>
        <div className="logo-preview">{logo ? <img src={logo} alt="Club logo" /> : <span>No logo yet</span>}</div>
        <div className="inline">
          <button
            type="button"
            className="btn"
            onClick={() =>
              void attempt(async () => {
                if (await api.chooseClubLogo()) notify('Logo saved', 'good');
              })
            }
          >
            {logo ? 'Choose a different image…' : 'Choose an image…'}
          </button>
          {logo && (
            <button type="button" className="btn ghost danger" onClick={() => void attempt(() => api.clearClubLogo())}>
              Remove logo
            </button>
          )}
        </div>
      </div>

      <div className="card">
        <h2>Colours</h2>
        <p>For the top bar, buttons and the players' board.</p>
        <div className="theme-choices">
          <PickOne
            columns={2}
            options={(
              [
                ['green', 'Court green', ['#17251d', '#1f6b45', '#d8e84a']],
                ['navy', 'Navy and gold', ['#062134', '#39729b', '#ffcb05']],
              ] as const
            ).map(([theme, label, swatches]) => ({
              value: theme,
              label: (
                <span className="theme-label">
                  <span className="swatches">
                    {swatches.map((c) => (
                      <span key={c} style={{ background: c }} />
                    ))}
                  </span>
                  {label}
                </span>
              ),
            }))}
            value={state.theme}
            onChange={(theme) => theme && void attempt(() => api.setTheme(theme))}
          />
        </div>
      </div>

      <SessionsCard state={state} />

      <CourtsCard state={state} />

      <ScreensCard state={state} />

      <AiCard ai={state.ai} voice={state.voiceTyping} />

      <div className="card">
        <h2>Organiser PIN</h2>
        {state.organiserPinCleared && !state.organiserPinSet && (
          <p className="pin-cleared" role="alert">
            The PIN was cleared with the reset file on{' '}
            {new Date(state.organiserPinCleared).toLocaleString('en-NZ', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
            . Anyone at the desk can open the organiser screens until you set a new one.
          </p>
        )}
        {(state.organiserPinSet || !state.organiserPinCleared) && (
          <p>
            {state.organiserPinSet
              ? 'The Organiser, Players and Settings screens need this PIN. They lock again after 10 minutes without use.'
              : 'No PIN yet, so anyone at the desk can open the organiser screens. Set one before the next session.'}
          </p>
        )}
        {state.organiserPinSet && !state.organiserPinRecoverable && (
          <p className="muted">This PIN has no recovery code yet. Change the PIN, even to the same digits, to get one.</p>
        )}
        <form onSubmit={savePin}>
          {state.organiserPinSet && (
            <label className="field">
              <span>Current PIN</span>
              <input className="input" type="password" inputMode="numeric" value={currentPin} onChange={(e) => setCurrentPin(e.target.value)} />
            </label>
          )}
          <label className="field">
            <span>New PIN, 4 to 8 digits</span>
            <input className="input" type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
          </label>
          <label className="field">
            <span>New PIN again</span>
            <input className="input" type="password" inputMode="numeric" value={confirm} onChange={(e) => setConfirm(e.target.value.replace(/\D/g, ''))} />
          </label>
          <button type="submit" className="btn primary" disabled={pin.length < 4}>
            {state.organiserPinSet ? 'Change PIN' : 'Set PIN'}
          </button>
        </form>
        {recoveryCode && <RecoveryCodeDialog code={recoveryCode} onClose={() => setRecoveryCode(null)} />}
      </div>
    </div>
  );
}

const TRY_WORDS = 'Played interclub years ago, back after a knee op, just want fun games. Happy to play anyone.';

function AiCard({ ai, voice }: { ai: AiStatus; /** Voice typing is installed. */ voice: boolean }) {
  const [trial, setTrial] = useState<{ seconds: number; answer: string } | null>(null);
  const [trying, setTrying] = useState(false);
  const smallPc = ai.memoryGb < 15;

  const status: Record<AiStatus['state'], string> = {
    off: smallPc
      ? `Switched off. This PC has ${ai.memoryGb} GB of memory and the assistant needs about 16 GB, so it may be slow or fail here.`
      : 'Switched off.',
    'not-installed': "Ollama, the program that runs the assistant, isn't installed on this PC. Install it from ollama.com (this needs the internet once), then come back here.",
    'not-running': "Ollama is installed but isn't running. We've tried to start it. If this doesn't change in a minute, start Ollama from the Start menu.",
    'no-model': `Ollama is running, but the model (${ai.model}) isn't downloaded yet. It's about 3 GB and needs the internet once.`,
    ready: `Ready, using ${ai.model}. It runs on this PC: nothing goes over the internet.`,
  };

  const tryIt = async () => {
    setTrying(true);
    const started = Date.now();
    await attempt(async () => {
      const guess = await api.aiFillProfile(TRY_WORDS);
      setTrial({ seconds: (Date.now() - started) / 1000, answer: JSON.stringify(guess, null, 1).replace(/[{}"]/g, '').trim() });
    });
    setTrying(false);
  };

  const models = [...new Set([ai.model, ...ai.models])];
  return (
    <div className="card ai-card">
      <h2>AI assistant</h2>
      <p>
        Helps new players fill in the sign-up form from their own words, and turns your notes into requests for the draw. It only suggests: nothing is
        saved until a person checks it, and the draw never waits for it.
      </p>
      <div className={`ai-status ${ai.state}`}>
        <span className="dot" />
        {status[ai.state]}
      </div>
      {ai.pulling !== null && (
        <div className="ai-progress">
          <div style={{ width: `${Math.round(ai.pulling * 100)}%` }} />
          <span>Downloading… {Math.round(ai.pulling * 100)}%</span>
        </div>
      )}
      <div className="inline">
        <button type="button" className={`btn ${ai.enabled ? 'ghost' : 'primary'}`} onClick={() => void attempt(() => api.setAiSettings({ enabled: !ai.enabled }))}>
          {ai.enabled ? 'Switch off' : 'Switch on'}
        </button>
        {ai.state === 'no-model' && ai.pulling === null && (
          <button type="button" className="btn primary" onClick={() => void attempt(() => api.downloadAiModel())}>
            Download the model
          </button>
        )}
        {ai.state === 'ready' && (
          <button type="button" className="btn" disabled={trying} onClick={() => void tryIt()}>
            {trying ? 'Trying…' : 'Try it'}
          </button>
        )}
        {ai.enabled && ai.state !== 'ready' && (
          <button type="button" className="btn ghost" onClick={() => void attempt(() => api.checkAi())}>
            Check again
          </button>
        )}
        {ai.enabled && models.length > 1 && (
          <label className="inline model-pick">
            <span>Model</span>
            <select className="input" value={ai.model} onChange={(e) => void attempt(() => api.setAiSettings({ model: e.target.value }))}>
              {models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {trial && (
        <div className="ai-trial">
          <div className="muted">&ldquo;{TRY_WORDS}&rdquo;</div>
          <pre>{trial.answer}</pre>
          <div className="muted">Answered in {trial.seconds.toFixed(1)} seconds.</div>
        </div>
      )}
      <h3 className="voice-title">Voice typing</h3>
      <p>
        Lets players say it instead of typing it: their note in "Tell the organisers something", and their tennis in "Tell us in words" when they
        sign up. It's written down on this PC by a small speech model, separate from the assistant, and the recording isn't kept. It needs a
        microphone.
      </p>
      <div className={`ai-status ${voice ? 'ready' : 'not-installed'}`}>
        <span className="dot" />
        {voice ? 'Ready' : 'Not installed on this PC'}
      </div>
    </div>
  );
}

/** The kinds of session the club runs: who they're for, round length, courts and usual times. */
function SessionsCard({ state }: { state: ClubState }) {
  const [name, setName] = useState('');
  const add = async (e: FormEvent) => {
    e.preventDefault();
    await attempt(async () => {
      const juniors = /junior/i.test(name);
      await api.addSessionType({ name, roundMinutes: state.sessionTypes[0]?.roundMinutes ?? 20, who: juniors ? 'juniors' : 'everyone', courts: [], times: [] });
      notify(`Added ${name.trim()}. Set its usual times so it's picked by itself.`, 'good');
      setName('');
    });
  };
  return (
    <div className="card sessions-card">
      <h2>Sessions</h2>
      <p>
        When the first player checks in, the kind of session is picked from the day and time. When no usual time fits, it uses the default. You can
        change today's on the Organiser screen. The timer starts when you press Start the timer, once players are on court.
      </p>
      {state.sessionTypes.map((type, i) => (
        <SessionTypeEditor key={type.id} type={type} state={state} isDefault={i === 0} />
      ))}
      <form className="inline add-session" onSubmit={(e) => void add(e)}>
        <input className="input" placeholder="A new kind of session, e.g. Juniors" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
        <button type="submit" className="btn" disabled={!name.trim()}>
          Add
        </button>
      </form>
    </div>
  );
}

function SessionTypeEditor({ type, state, isDefault }: { type: SessionType; state: ClubState; isDefault: boolean }) {
  const [draft, setDraft] = useState(type);
  const [newTime, setNewTime] = useState<SessionTime>({ day: 6, from: '09:00', to: '11:00' });
  useEffect(() => setDraft(type), [type]);
  const changed = JSON.stringify(draft) !== JSON.stringify(type);
  const set = (changes: Partial<SessionType>) => setDraft({ ...draft, ...changes });
  const toggleCourt = (id: string) => set({ courts: draft.courts.includes(id) ? draft.courts.filter((c) => c !== id) : [...draft.courts, id] });
  const save = () =>
    attempt(async () => {
      const { id, ...changes } = draft;
      await api.updateSessionType(id, changes);
      notify(`Saved ${draft.name.trim()}`, 'good');
    });

  return (
    <div className="session-type">
      <div className="session-type-head">
        <input className="input name" value={draft.name} maxLength={40} aria-label="Name" onChange={(e) => set({ name: e.target.value })} />
        {isDefault ? (
          <span className="badge">Default</span>
        ) : (
          <>
            <button type="button" className="btn small ghost" onClick={() => void attempt(() => api.makeDefaultSessionType(type.id))}>
              Make default
            </button>
            <button type="button" className="btn small ghost danger" onClick={() => void attempt(() => api.removeSessionType(type.id))}>
              Remove
            </button>
          </>
        )}
      </div>
      <div className="session-type-row">
        <span className="label">For</span>
        <PickOne compact options={WHO.map((w) => ({ value: w.who, label: w.label }))} value={draft.who} onChange={(who) => who && set({ who })} />
      </div>
      <div className="session-type-row">
        <span className="label">Rounds</span>
        <input
          className="input minutes"
          type="number"
          min={1}
          max={120}
          value={draft.roundMinutes}
          onChange={(e) => set({ roundMinutes: Number(e.target.value) })}
        />
        <span>minutes</span>
      </div>
      <div className="session-type-row">
        <span className="label">Courts</span>
        <PickAny compact items={state.courts.map((c) => ({ key: c.id, label: c.name, on: draft.courts.includes(c.id), toggle: () => toggleCourt(c.id) }))} />
        <span className="hint">{draft.courts.length === 0 ? 'None chosen: every court' : ''}</span>
      </div>
      <div className="session-type-row times">
        <span className="label">Usual times</span>
        <div className="time-list">
          {draft.times.length === 0 && <span className="hint">{isDefault ? 'Any time no other session fits' : 'None yet'}</span>}
          {draft.times.map((t, i) => (
            <span key={i} className="time-chip">
              {DAYS[t.day]} {t.from} to {t.to}
              <button type="button" aria-label="Remove this time" onClick={() => set({ times: draft.times.filter((_, j) => j !== i) })}>
                ×
              </button>
            </span>
          ))}
          <span className="time-add">
            <select className="input" value={newTime.day} aria-label="Day" onChange={(e) => setNewTime({ ...newTime, day: Number(e.target.value) })}>
              {DAYS.map((d, i) => (
                <option key={d} value={i}>
                  {d}
                </option>
              ))}
            </select>
            <input className="input" type="time" aria-label="From" value={newTime.from} onChange={(e) => setNewTime({ ...newTime, from: e.target.value })} />
            <span>to</span>
            <input className="input" type="time" aria-label="To" value={newTime.to} onChange={(e) => setNewTime({ ...newTime, to: e.target.value })} />
            <button type="button" className="btn small" onClick={() => set({ times: [...draft.times, newTime] })}>
              Add time
            </button>
          </span>
        </div>
      </div>
      {changed && (
        <div className="inline">
          <button type="button" className="btn primary" onClick={() => void save()}>
            Save {draft.name.trim() || 'this session'}
          </button>
          <button type="button" className="btn ghost" onClick={() => setDraft(type)}>
            Undo changes
          </button>
        </div>
      )}
    </div>
  );
}

const BOARD_CHOICES: { shows: BoardKind | null; label: string }[] = [
  { shows: 'inside', label: 'Inside board' },
  { shows: 'outdoor', label: 'Outdoor board' },
  { shows: null, label: 'Nothing' },
];

/** Which screen shows which board, and how the outdoor board looks. */
function ScreensCard({ state }: { state: ClubState }) {
  const [screens, setScreens] = useState<ScreenInfo[] | null>(null);
  const look = () => void api.listScreens().then(setScreens);
  useEffect(() => {
    look();
    // Screens get plugged in while this is open.
    const timer = setInterval(look, 5000);
    return () => clearInterval(timer);
  }, []);
  const extra = screens?.filter((s) => !s.main) ?? [];

  const openOutdoor = async () => {
    const onItsScreen = await attempt(() => api.showOutdoorBoard());
    if (onItsScreen === false) notify('The outdoor board opened in a window. Press F11 in it for full screen.');
  };

  return (
    <div className="card screens-card">
      <h2>Screens</h2>
      <p>
        The inside board is for the clubhouse TV. The outdoor board shows the same draw as a map of the courts, in the order they sit, with first
        names in big type, for a big screen by the courts. It connects by cable: the clubhouse has no Wi-Fi.
      </p>
      {screens && (
        <ul className="screen-list">
          {screens.map((s) => (
            <li key={s.id}>
              <span className="screen-name">
                {s.main ? "This PC's own screen" : s.label}
                <small>
                  {s.width} × {s.height}
                </small>
              </span>
              {s.main ? (
                <span className="hint">The main window</span>
              ) : (
                <PickOne
                  compact
                  options={BOARD_CHOICES.map((c) => ({ value: (c.shows ?? 'none') as BoardKind | 'none', label: c.label }))}
                  value={(s.shows ?? 'none') as BoardKind | 'none'}
                  onChange={(shows) => shows && void attempt(() => api.setScreenUse(s.id, shows === 'none' ? null : shows)).then(look)}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {screens && extra.length === 0 && <p className="hint">Only this PC's screen is plugged in. Plug in the TV or the big screen and it shows up here.</p>}
      <div className="session-type-row">
        <span className="label">Outdoor board</span>
        <PickOne
          compact
          options={[
            { value: 'light' as const, label: 'Light, for sunshine' },
            { value: 'dark' as const, label: 'Dark, for shade or dusk' },
          ]}
          value={state.outdoorStyle}
          onChange={(style) => style && void attempt(() => api.setOutdoorStyle(style))}
        />
        <button type="button" className="btn small" onClick={() => void openOutdoor()}>
          Open the outdoor board
        </button>
      </div>
      <div className="session-type-row">
        <span className="label">Outdoor map</span>
        <PickOne
          compact
          options={[
            { value: 'left' as const, label: 'Court 1 on the left' },
            { value: 'right' as const, label: 'Court 1 on the right' },
          ]}
          value={state.courtOneSide}
          onChange={(side) => side && void attempt(() => api.setCourtOneSide(side))}
        />
        <span className="hint">As the courts look from the outdoor screen</span>
      </div>
    </div>
  );
}

/** What each court is made of: the boards draw synthetic and hard courts in their own colours. */
function CourtsCard({ state }: { state: ClubState }) {
  return (
    <div className="card">
      <h2>Courts</h2>
      <p>The boards draw each court in the colour of its surface, so players can spot theirs.</p>
      {state.courts.map((c) => (
        <div key={c.id} className="session-type-row">
          <span className="label">{c.name}</span>
          <PickOne
            compact
            options={[
              { value: 'synthetic' as const, label: 'Synthetic' },
              { value: 'hard' as const, label: 'Hard court' },
            ]}
            value={c.surface}
            onChange={(surface) => surface && void attempt(() => api.setCourtSurface(c.id, surface))}
          />
        </div>
      ))}
    </div>
  );
}
