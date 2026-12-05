import { useState, type FormEvent, type ReactNode } from 'react';
import type { DoublesFormat, Gender } from '../../../engine/types';
import type { NewPlayer, SelfRating } from '../../../shared/types';
import { GRADES } from '../format';

const RATINGS: { rating: SelfRating; label: string }[] = [
  { rating: 'A', label: 'Strong club or interclub player' },
  { rating: 'B', label: 'Regular club player' },
  { rating: 'C', label: 'Newer, or getting back into it' },
];

/**
 * The form for a new player. At check-in, players rate themselves A, B or C.
 * Organisers pick the exact grade, A1 to C3, and the player starts confirmed.
 */
export function PlayerForm({
  mode,
  initialName = '',
  submitLabel,
  onSubmit,
  onCancel,
  extra,
}: {
  mode: 'kiosk' | 'organiser';
  initialName?: string;
  submitLabel: string;
  onSubmit: (player: NewPlayer) => void | Promise<void>;
  onCancel: () => void;
  /** Shown just above the buttons. */
  extra?: ReactNode;
}) {
  const [name, setName] = useState(initialName.trim().replace(/\b\w/g, (c) => c.toUpperCase()));
  const [rating, setRating] = useState<SelfRating | null>(null);
  const [level, setLevel] = useState<number | null>(null);
  const [gender, setGender] = useState<Gender | undefined>();
  const [mixed, setMixed] = useState<boolean | undefined>();
  const [stronger, setStronger] = useState(true);
  const [weaker, setWeaker] = useState(true);
  const [singles, setSingles] = useState(false);
  const [tried, setTried] = useState(false);

  const rated = mode === 'kiosk' ? rating !== null : level !== null;
  const ready = name.trim() !== '' && rated;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return setTried(true);
    const doublesFormat: DoublesFormat = mixed === undefined ? 'any' : mixed ? 'mixed' : 'same-gender';
    const selfRating: SelfRating = mode === 'kiosk' ? rating! : level! >= 7 ? 'A' : level! >= 4 ? 'B' : 'C';
    await onSubmit({
      name,
      selfRating,
      ...(mode === 'organiser' ? { level: level! } : {}),
      ...(gender ? { gender } : {}),
      preferences: { playWithStronger: stronger, playWithWeaker: weaker, singles, doublesFormat },
    });
  };

  const you = mode === 'kiosk';
  return (
    <form onSubmit={submit}>
      <label className="field">
        <span>{you ? 'Your name' : 'Name'}</span>
        <input className="input large" value={name} autoFocus onChange={(e) => setName(e.target.value)} placeholder="First and last name" />
        {tried && !name.trim() && <span className="field-error">Add {you ? 'your' : 'their'} name</span>}
      </label>

      {you ? (
        <div className="field">
          <span>How would you rate yourself?</span>
          <div className="choices">
            {RATINGS.map((r) => (
              <button key={r.rating} type="button" className={`choice ${rating === r.rating ? 'on' : ''}`} onClick={() => setRating(r.rating)}>
                <span className="letter-big">{r.rating}</span>
                <small>{r.label}</small>
              </button>
            ))}
          </div>
          {tried && !rated && <span className="field-error">Pick A, B or C</span>}
        </div>
      ) : (
        <div className="field">
          <span>Grade</span>
          <div className="grade-grid">
            {GRADES.map((g) => (
              <button key={g.level} type="button" className={`choice ${level === g.level ? 'on' : ''}`} onClick={() => setLevel(g.level)}>
                {g.label}
              </button>
            ))}
          </div>
          {tried && !rated && <span className="field-error">Pick a grade</span>}
        </div>
      )}

      <div className="field-pair">
        <div className="field">
          <span>Gender</span>
          <small className="help">Only used to set up mixed doubles. You can skip it.</small>
          <div className="toggle-row">
            {(['female', 'male'] as const).map((g) => (
              <button key={g} type="button" className={`toggle ${gender === g ? 'on' : ''}`} onClick={() => setGender(gender === g ? undefined : g)}>
                {g === 'female' ? 'Woman' : 'Man'}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <span>{you ? 'Would you like to play mixed doubles?' : 'Wants mixed doubles?'}</span>
          <small className="help">Skip if {you ? "you don't" : "they don't"} mind either way.</small>
          <div className="toggle-row">
            <button type="button" className={`toggle ${mixed === true ? 'on' : ''}`} onClick={() => setMixed(mixed === true ? undefined : true)}>
              Yes
            </button>
            <button type="button" className={`toggle ${mixed === false ? 'on' : ''}`} onClick={() => setMixed(mixed === false ? undefined : false)}>
              No
            </button>
          </div>
        </div>
      </div>
      {mixed === true && !gender && <div className="field-note">Choose woman or man so the draw can make mixed matches.</div>}

      <div className="field">
        <span>{you ? "I'm happy to play" : 'Happy to play'}</span>
        <div className="toggle-row">
          <button type="button" className={`toggle ${stronger ? 'on' : ''}`} onClick={() => setStronger(!stronger)}>
            with stronger players
          </button>
          <button type="button" className={`toggle ${weaker ? 'on' : ''}`} onClick={() => setWeaker(!weaker)}>
            with newer players
          </button>
          <button type="button" className={`toggle ${singles ? 'on' : ''}`} onClick={() => setSingles(!singles)}>
            singles if a court is free
          </button>
        </div>
      </div>

      {extra}
      <div className="dialog-actions">
        <button type="button" className="btn ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn primary big">
          {submitLabel}
        </button>
      </div>
    </form>
  );
}
