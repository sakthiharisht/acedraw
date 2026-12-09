import { useEffect, useState } from 'react';
import { api } from '../api';
import { ForgotPin, RecoveryCodeDialog } from './PinRecovery';

/** Asks for the organiser PIN. Typing works as well as tapping. "Forgot the PIN?" sets a new one with the recovery code. */
export function PinPad({ recoverable, onUnlock }: { /** The PIN has a recovery code. */ recoverable: boolean; onUnlock: () => void }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [forgot, setForgot] = useState(false);
  const [newCode, setNewCode] = useState<string | null>(null);

  const submit = async (value: string) => {
    if (await api.verifyPin(value)) onUnlock();
    else {
      setError('That PIN is not right');
      setPin('');
    }
  };

  const press = (key: string) => {
    setError('');
    if (key === 'back') setPin((p) => p.slice(0, -1));
    else if (key === 'ok') void submit(pin);
    else setPin((p) => (p.length < 8 ? p + key : p));
  };

  useEffect(() => {
    if (forgot) return;
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('back');
      else if (e.key === 'Enter') press('ok');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (newCode) {
    return <RecoveryCodeDialog code={newCode} onClose={onUnlock} />;
  }
  if (forgot) {
    return (
      <div className="pin">
        <ForgotPin recoverable={recoverable} onDone={setNewCode} onCancel={() => setForgot(false)} />
      </div>
    );
  }

  return (
    <div className="pin">
      <h2>Organisers only</h2>
      <div className="muted">Enter the organiser PIN</div>
      <div className="pin-dots" aria-label={`${pin.length} digits entered`}>
        {Array.from({ length: Math.max(4, pin.length) }, (_, i) => (
          <span key={i} className={i < pin.length ? 'filled' : ''} />
        ))}
      </div>
      <div className="pin-pad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'back', '0', 'ok'].map((k) => (
          <button key={k} type="button" onClick={() => press(k)} aria-label={k === 'back' ? 'Delete' : k === 'ok' ? 'Enter' : k}>
            {k === 'back' ? '⌫' : k === 'ok' ? '✓' : k}
          </button>
        ))}
      </div>
      <div className="pin-error" role="alert">
        {error}
      </div>
      <button type="button" className="link" onClick={() => setForgot(true)}>
        Forgot the PIN?
      </button>
    </div>
  );
}
