import { useState, type FormEvent } from 'react';
import type { ClubState } from '../../../shared/types';
import { api, useClubLogo } from '../api';
import { attempt, notify } from '../components/toast';

export function Settings({ state }: { state: ClubState }) {
  const [clubName, setClubName] = useState(state.clubName);
  const [minutes, setMinutes] = useState(String(state.roundMinutes));
  const [currentPin, setCurrentPin] = useState('');
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const logo = useClubLogo(state.clubLogoVersion);

  const savePin = async (e: FormEvent) => {
    e.preventDefault();
    if (pin !== confirm) return notify("The two PINs don't match", 'error');
    await attempt(async () => {
      await api.setOrganiserPin(pin, currentPin);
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
          {(
            [
              ['green', 'Court green', ['#17251d', '#1f6b45', '#d8e84a']],
              ['navy', 'Navy and gold', ['#062134', '#39729b', '#ffcb05']],
            ] as const
          ).map(([theme, label, swatches]) => (
            <button
              key={theme}
              type="button"
              className={`choice ${state.theme === theme ? 'on' : ''}`}
              onClick={() => void attempt(() => api.setTheme(theme))}
            >
              <span className="swatches">
                {swatches.map((c) => (
                  <span key={c} style={{ background: c }} />
                ))}
              </span>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="card">
        <h2>Round length</h2>
        <p>The timer starts when you publish a round. The bell rings on the board when it runs out.</p>
        <form
          className="inline"
          onSubmit={(e) => {
            e.preventDefault();
            void attempt(async () => {
              await api.setRoundMinutes(Number(minutes));
              notify('Saved', 'good');
            });
          }}
        >
          <input className="input" type="number" min={1} max={120} style={{ width: 100 }} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
          <span>minutes</span>
          <button type="submit" className="btn" disabled={Number(minutes) === state.roundMinutes}>
            Save
          </button>
        </form>
      </div>

      <div className="card">
        <h2>Organiser PIN</h2>
        <p>
          {state.organiserPinSet
            ? 'The Organiser, Players and Settings screens need this PIN. They lock again after 10 minutes without use.'
            : 'No PIN yet, so anyone at the desk can open the organiser screens. Set one before club night.'}
        </p>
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
      </div>
    </div>
  );
}
