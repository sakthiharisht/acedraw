import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { errorMessage } from '../api';

/**
 * Messages. One at a time: a new one replaces the last. It shows at the top
 * of the screen, just under the menu bar, or inside the dialog that is open,
 * under its title. It goes after a few seconds, or when the screen changes.
 */

type Tone = 'info' | 'good' | 'error';
interface Message {
  id: number;
  text: string;
  tone: Tone;
  actions: MessageAction[];
}

/** A button on the message, such as Undo. */
export interface MessageAction {
  label: string;
  run: () => void;
}

const SHOW_MS = 6000;
const SHOW_WITH_BUTTON_MS = 10_000;

interface Snapshot {
  message: Message | null;
  /** The dialog on top, if one is open. */
  dialog: number | null;
}

let snapshot: Snapshot = { message: null, dialog: null };
let dialogs: number[] = [];
let nextId = 1;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function set(next: Partial<Snapshot>) {
  snapshot = { ...snapshot, ...next };
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Shows a short message, with optional buttons, in place of any message showing. */
export function notify(text: string, tone: Tone = 'info', action?: MessageAction | MessageAction[]): void {
  const actions = action === undefined ? [] : Array.isArray(action) ? action : [action];
  const message: Message = { id: nextId++, text, tone, actions };
  clearTimeout(timer);
  timer = setTimeout(() => clearMessage(message.id), actions.length > 0 ? SHOW_WITH_BUTTON_MS : SHOW_MS);
  set({ message });
}

/** Takes the message down: any message, or only the one given. */
export function clearMessage(id?: number): void {
  if (!snapshot.message || (id !== undefined && snapshot.message.id !== id)) return;
  clearTimeout(timer);
  set({ message: null });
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

const DialogLayer = createContext<number | null>(null);

/** For a dialog: while it is open and on top, messages show inside it. */
export function useDialogLayer(): number {
  const [id] = useState(() => nextId++);
  useEffect(() => {
    // A message is about the screen it was shown on, so it goes when a dialog opens over it.
    clearMessage();
    dialogs = [...dialogs, id];
    set({ dialog: id });
    return () => {
      dialogs = dialogs.filter((d) => d !== id);
      set({ dialog: dialogs[dialogs.length - 1] ?? null });
    };
  }, [id]);
  return id;
}

export const DialogLayerProvider = DialogLayer.Provider;

/**
 * Where messages show. On a screen, put one under the menu bar; a dialog has
 * its own under its title. Only one of them shows the message: the dialog on
 * top if one is open, otherwise the screen's.
 */
export function Messages() {
  const layer = useContext(DialogLayer);
  const { message, dialog } = useSyncExternalStore(subscribe, () => snapshot);
  if (!message || layer !== dialog) return null;
  return (
    <div key={message.id} className={`message ${message.tone} ${layer === null ? 'on-screen' : 'in-dialog'}`} role={message.tone === 'error' ? 'alert' : 'status'}>
      <span className="message-text">{message.text}</span>
      {message.actions.map((action) => (
        <button
          key={action.label}
          type="button"
          className="message-action"
          onClick={() => {
            clearMessage(message.id);
            action.run();
          }}
        >
          {action.label}
        </button>
      ))}
    </div>
  );
}
