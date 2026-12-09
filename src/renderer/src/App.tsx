import { useEffect, useRef, useState } from 'react';
import type { ClubState } from '../../shared/types';
import { api, useClubLogo, useClubState, useNow, useRoute } from './api';
import { PinPad } from './components/PinPad';
import { attempt, clearMessage, Messages, notify } from './components/toast';
import { clock } from './format';
import { Board } from './screens/Board';
import { CheckIn } from './screens/CheckIn';
import { Desk } from './screens/Desk';
import { OutdoorBoard } from './screens/OutdoorBoard';
import { Players } from './screens/Players';
import { Reports } from './screens/Reports';
import { Review } from './screens/Review';
import { Settings } from './screens/Settings';

const TABS = [
  { route: 'checkin', label: 'Check in', organiser: false },
  { route: 'desk', label: 'Organiser', organiser: true },
  { route: 'players', label: 'Players', organiser: true },
  { route: 'review', label: 'Review', organiser: true },
  { route: 'reports', label: 'Reports', organiser: true },
  { route: 'settings', label: 'Settings', organiser: true },
] as const;

/** Organiser screens lock again after this long without a tap or key press. */
const IDLE_LOCK_MS = 10 * 60_000;

export function App() {
  const route = useRoute();
  const state = useClubState();
  const theme = state?.theme;
  useEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme;
  }, [theme]);
  if (!state) return null;
  if (route === 'board') return <Board state={state} />;
  if (route === 'outdoor') return <OutdoorBoard state={state} />;
  return <Main route={route} state={state} />;
}

function Main({ route, state }: { route: string; state: ClubState }) {
  const [unlocked, setUnlocked] = useState(false);
  const lastActive = useRef(Date.now());
  const logo = useClubLogo(state.clubLogoVersion);

  const showBoard = async () => {
    const onSecondScreen = await attempt(() => api.showBoard());
    if (onSecondScreen === true) notify('The board is on the second screen', 'good');
    else if (onSecondScreen === false) notify('No second screen found, so the board opened in a window. Drag it to the TV, then press F11 for full screen.');
  };
  const tab = TABS.find((t) => t.route === route) ?? TABS[0];
  const reviewCount = state.suggestions.length;
  const needsPin = tab.organiser && state.organiserPinSet && !unlocked;

  // A message is about the screen it was shown on.
  useEffect(() => clearMessage(), [tab.route]);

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
        {/* The club's own name and logo: players see their club, not the software. */}
        <div className="brand">
          {logo ? <img className="brand-logo" src={logo} alt={state.clubName} /> : <span className="brand-club">{state.clubName}</span>}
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
              {t.route === 'review' && reviewCount > 0 && <span className="tab-count">{reviewCount}</span>}
              {t.organiser && state.organiserPinSet && !unlocked && <span className="lock-icon">🔒</span>}
            </button>
          ))}
        </nav>
        <div className="topbar-right">
          <RoundPill state={state} />
          <button type="button" className="btn ghost small" onClick={() => void showBoard()} title="Open the players' board, on the second screen if one is connected">
            Show board
          </button>
          {state.organiserPinSet && unlocked && (
            <button type="button" className="btn ghost small" onClick={lock}>
              Lock
            </button>
          )}
        </div>
      </header>
      <Messages />
      <main className="page">
        {needsPin ? (
          <PinPad recoverable={state.organiserPinRecoverable} onUnlock={() => setUnlocked(true)} />
        ) : tab.route === 'desk' ? (
          <Desk state={state} />
        ) : tab.route === 'players' ? (
          <Players state={state} />
        ) : tab.route === 'review' ? (
          <Review state={state} />
        ) : tab.route === 'reports' ? (
          <Reports state={state} />
        ) : tab.route === 'settings' ? (
          <Settings state={state} />
        ) : (
          <CheckIn state={state} />
        )}
      </main>
    </div>
  );
}

function RoundPill({ state }: { state: ClubState }) {
  const now = useNow();
  const round = state.current;
  if (!round) return state.session ? <span className="round-pill">{state.present.length} here today</span> : null;
  if (round.endedAt) {
    return (
      <span className="round-pill done">
        Round {round.number} <span className="num">finished</span>
      </span>
    );
  }
  if (!round.endsAt) {
    return (
      <span className="round-pill" title="On the board. Start the timer on the Organiser screen once everyone is on court.">
        Round {round.number} <span className="num">not started</span>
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
