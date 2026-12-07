import type { ReactNode } from 'react';

/**
 * The one look for every choice in the app. Pick one: rows with a round mark.
 * Pick any: rows with a square tick box. The picked ones get a green edge and fill.
 */

export interface Option<V> {
  value: V;
  label: ReactNode;
  /** A smaller second line. */
  detail?: string;
}

interface Layout {
  /** How many side by side; leave out to fit as many as the width allows. */
  columns?: number;
  /** Smaller rows that sit in a line, for the organiser screens. */
  compact?: boolean;
}

function Question({ label, help, filled }: { label?: ReactNode; help?: ReactNode; filled?: boolean }) {
  if (!label && !help) return null;
  return (
    <div className="pick-question">
      {label && (
        <div className="pick-label">
          {label}
          {filled && (
            <span className="from-words">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
              </svg>
              From what you said
            </span>
          )}
        </div>
      )}
      {help && <div className="pick-help">{help}</div>}
    </div>
  );
}

const optsClass = ({ columns, compact }: Layout) => `opts ${compact ? 'compact' : ''} ${columns ? `cols-${columns}` : ''}`;

function Row({ on, mark, label, detail, onClick, role }: { on: boolean; mark: 'round' | 'square'; label: ReactNode; detail?: string; onClick: () => void; role: 'radio' | 'checkbox' }) {
  return (
    <button type="button" role={role} aria-checked={on} className={`opt ${on ? 'on' : ''}`} onClick={onClick}>
      <span className={`mark ${mark}`} aria-hidden="true">
        {on && mark === 'square' && (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12l5 5 9-10" />
          </svg>
        )}
      </span>
      <span className="opt-text">
        <span className="opt-label">{label}</span>
        {detail && <small>{detail}</small>}
      </span>
    </button>
  );
}

/** Pick one. Tapping the picked one again leaves it picked, unless clearable. */
export function PickOne<V extends string | number | boolean>({
  label,
  help,
  filled,
  error,
  options,
  value,
  onChange,
  clearable,
  ...layout
}: Layout & {
  label?: ReactNode;
  help?: ReactNode;
  /** Filled in by the assistant from the player's own words, for them to check. */
  filled?: boolean;
  /** Shown under the choices, such as "Pick one". */
  error?: string | false;
  options: Option<V>[];
  value: V | undefined;
  onChange: (value: V | undefined) => void;
  /** Tapping the picked one again unpicks it. */
  clearable?: boolean;
}) {
  const name = typeof label === 'string' ? label : undefined;
  return (
    <div className="pick">
      <Question label={label} help={help} filled={filled} />
      <div className={optsClass(layout)} role="radiogroup" aria-label={name}>
        {options.map((o) => (
          <Row
            key={String(o.value)}
            role="radio"
            mark="round"
            on={value === o.value}
            label={o.label}
            detail={o.detail}
            onClick={() => onChange(clearable && value === o.value ? undefined : o.value)}
          />
        ))}
      </div>
      {error && <span className="field-error">{error}</span>}
    </div>
  );
}

/** Pick any number, each on or off. */
export function PickAny({
  label,
  help,
  filled,
  items,
  ...layout
}: Layout & {
  label?: ReactNode;
  help?: ReactNode;
  filled?: boolean;
  items: { key: string; label: ReactNode; detail?: string; on: boolean; toggle: () => void }[];
}) {
  return (
    <div className="pick">
      <Question label={label} help={help} filled={filled} />
      <div className={optsClass(layout)} role="group" aria-label={typeof label === 'string' ? label : undefined}>
        {items.map((item) => (
          <Row key={item.key} role="checkbox" mark="square" on={item.on} label={item.label} detail={item.detail} onClick={item.toggle} />
        ))}
      </div>
    </div>
  );
}
