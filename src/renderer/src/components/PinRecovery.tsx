import { useState, type FormEvent } from 'react';
import { api } from '../api';
import { Modal } from './Modal';
import { attempt, notify } from './toast';

/**
 * The recovery code that comes with a new PIN. It is shown only here, once:
 * AceDraw keeps a hash of it, never the code. It closes only with its button,
 * so a stray tap can't lose it.
 */
export function RecoveryCodeDialog({ code, onClose }: { code: string; onClose: () => void }) {
  return (
    <Modal
      title="Write down the recovery code"
      onClose={() => {}}
      footer={
        <button type="button" className="btn primary" onClick={onClose}>
          I've written it down
        </button>
      }
    >
      <p>If nobody remembers the organiser PIN, this code sets a new one.</p>
      <div className="recovery-code">{code}</div>
      <p>
        Keep it away from the desk, with the club secretary or in the club's records. AceDraw shows it only this once. A new PIN
        comes with a new code, and the old code stops working.
      </p>
    </Modal>
  );
}

const LOST_TOO = 'The person who looks after this PC can clear the PIN: the steps are in READ-ME-FIRST.txt on the AceDraw USB stick.';

/** "Forgot the PIN?": a new PIN with the recovery code. Calls onDone with the next recovery code. */
export function ForgotPin({
  recoverable,
  onDone,
  onCancel,
}: {
  /** The PIN has a recovery code: one set before AceDraw had them doesn't. */
  recoverable: boolean;
  onDone: (code: string) => void;
  onCancel: () => void;
}) {
  const [code, setCode] = useState('');
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (pin !== confirm) return notify("The two PINs don't match", 'error');
    void attempt(async () => {
      const next = await api.recoverOrganiserPin(code, pin);
      notify('New organiser PIN saved', 'good');
      onDone(next);
    });
  };

  if (!recoverable) {
    return (
      <div className="forgot-pin">
        <h2>Forgot the PIN?</h2>
        <p>This PIN has no recovery code: it was set before AceDraw gave one. {LOST_TOO}</p>
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onCancel}>
            Back
          </button>
        </div>
      </div>
    );
  }

  return (
    <form className="forgot-pin" onSubmit={submit}>
      <h2>Set a new PIN</h2>
      <p className="muted">Type the recovery code that was shown when the PIN was set. Lost that too? {LOST_TOO}</p>
      <label className="field">
        <span>Recovery code</span>
        <input
          className="input code-input"
          autoFocus
          value={code}
          maxLength={20}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="XXXX-XXXX-XXXX"
        />
      </label>
      <label className="field">
        <span>New PIN, 4 to 8 digits</span>
        <input className="input" type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
      </label>
      <label className="field">
        <span>New PIN again</span>
        <input className="input" type="password" inputMode="numeric" value={confirm} onChange={(e) => setConfirm(e.target.value.replace(/\D/g, ''))} />
      </label>
      <div className="dialog-actions">
        <button type="button" className="btn ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn primary" disabled={code.trim().length < 12 || pin.length < 4}>
          Set the new PIN
        </button>
      </div>
    </form>
  );
}
