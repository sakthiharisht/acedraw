import { useEffect, useState } from 'react';
import { errorMessage } from '../api';

type Tone = 'info' | 'good' | 'error';
interface Toast {
  id: number;
  message: string;
  tone: Tone;
  actions: ToastAction[];
}

/** A button on the message, such as Undo. */
export interface ToastAction {
  label: string;
  run: () => void;
}

let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<(t: Toast[]) => void>();

function emit() {
  for (const l of listeners) l(toasts);
}

function dismiss(id: number) {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

/** Shows a short message at the bottom of the screen, with optional buttons. */
export function notify(message: string, tone: Tone = 'info', action?: ToastAction | ToastAction[]): void {
  const actions = action === undefined ? [] : Array.isArray(action) ? action : [action];
  const toast: Toast = { id: nextId++, message, tone, actions };
  toasts = [...toasts, toast].slice(-3);
  emit();
  setTimeout(() => dismiss(toast.id), actions.length > 0 ? 8000 : tone === 'error' ? 6000 : 3500);
}

/** Runs an action and shows any error it throws. */
export async function attempt<T>(action: () => Promise<T>): Promise<T | undefined> {
  try {
    return await action();
  } catch (error) {
    notify(errorMessage(error), 'error');
    return undefined;
  }
}

export function Toasts() {
  const [list, setList] = useState(toasts);
  useEffect(() => {
    listeners.add(setList);
    return () => void listeners.delete(setList);
  }, []);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.tone}`}>
          {t.message}
          {t.actions.map((action) => (
            <button
              key={action.label}
              type="button"
              className="toast-action"
              onClick={() => {
                dismiss(t.id);
                action.run();
              }}
            >
              {action.label}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
