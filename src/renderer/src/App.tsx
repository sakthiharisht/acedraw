import { useEffect, useRef, useState } from 'react';
import type { ClubState } from '../../shared/types';
import { useClubState, useNow, useRoute } from './api';
import { PinPad } from './components/PinPad';
import { Toasts } from './components/toast';
import { clock } from './format';
import { Board } from './screens/Board';
import { CheckIn } from './screens/CheckIn';
import { Desk } from './screens/Desk';
import { Players } from './screens/Players';
import { Settings } from './screens/Settings';

const TABS = [
  { route: 'checkin', label: 'Check in', organiser: false },
  { route: 'desk', label: 'Organiser', organiser: true },
  { route: 'players', label: 'Players', organiser: true },
  { route: 'settings', label: 'Settings', organiser: true },
] as const;

/** Organiser screens lock again after this long without a tap or key press. */
const IDLE_LOCK_MS = 10 * 60_000;

export function App() {
  const route = useRoute();
  const state = useClubState();
  if (!state) return null;
  if (route === 'board') return <Board state={state} />;
  return <Main route={route} state={state} />;
}

function Main({ route, state }: { route: string; state: ClubState }) {
  const [unlocked, setUnlocked] = useState(false);
  const lastActive = useRef(Date.now());
  const tab = TABS.find((t) => t.route === route) ?? TABS[0];
  const needsPin = tab.organiser && state.organiserPinSet && !unlocked;

  useEffect(() => {
    const touch = () => (lastActive.current = Date.now());
    window.addEventListener('pointerdown', touch);
    window.addEventListener('keydown', touch);
    const timer = setInterval(() => {
      if (Date.now() - lastActive.current > IDLE_LOCK_MS) {
        setUnlocked(false);
        if (window.location.hash !== '#/checkin') window.location.hash = '#/checkin';
      }
    }, 15_000);
    return () => {
      window.removeEventListener('pointerdown', touch);
      window.removeEventListener('keydown', touch);
      clearInterval(timer);
    };
  }, []);

  const lock = () => {
    setUnlocked(false);
    window.location.hash = '#/checkin';
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">
            Ace<span>Draw</span>
          </span>
          <span className="brand-club">{state.clubName}</span>
        </div>
        <nav className="tabs">
          {TABS.map((t) => (
            <button
              key={t.route}
              type="button"
              className={`tab ${t.route === tab.route ? 'active' : ''}`}
              onClick={() => (window.location.hash = `#/${t.route}`)}
            >
              {t.label}
              {t.organiser && state.organiserPinSet && !unlocked && <span className="lock-icon">🔒</span>}
            </button>
          ))}
        </nav>
        <div className="topbar-right">
          <RoundPill state={state} />
          {state.organiserPinSet && unlocked && (
            <button type="button" className="btn ghost small" onClick={lock}>
              Lock
            </button>
          )}
        </div>
      </header>
      <main className="page">
        {needsPin ? (
          <PinPad onUnlock={() => setUnlocked(true)} />
        ) : tab.route === 'desk' ? (
          <Desk state={state} />
        ) : tab.route === 'players' ? (
          <Players state={state} />
        ) : tab.route === 'settings' ? (
          <Settings state={state} />
        ) : (
          <CheckIn state={state} />
        )}
      </main>
      <Toasts />
    </div>
  );
}

function RoundPill({ state }: { state: ClubState }) {
  const now = useNow();
  const round = state.current;
  if (!round) return state.session ? <span className="round-pill">{state.present.length} here tonight</span> : null;
  if (round.endedAt) {
    return (
      <span className="round-pill done">
        Round {round.number} <span className="num">finished</span>
      </span>
    );
  }
  return (
    <span className="round-pill">
      <span className="dot" />
      Round {round.number}
      <span className="num">{clock(Date.parse(round.endsAt) - now)}</span>
    </span>
  );
}
