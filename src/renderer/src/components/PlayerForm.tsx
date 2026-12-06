import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { DoublesFormat, GameStyle, Gender } from '../../../engine/types';
import { isStartingAnswers, startingLevel, STARTING_QUESTIONS } from '../../../shared/rating';
import type { NewPlayer, ProfileGuess, SelfRating, StartingAnswers } from '../../../shared/types';
import { grade, GRADES } from '../format';

/**
 * The form for a new player. At check-in, players answer four questions about
 * their tennis, which set a starting grade for an organiser to confirm.
 * Organisers pick the exact grade, A1 to C3, and the player starts confirmed.
 */
export function PlayerForm({
  mode,
  initialName = '',
  submitLabel,
  onSubmit,
  onCancel,
  extra,
  afterName,
  prefill,
}: {
  mode: 'kiosk' | 'organiser';
  initialName?: string;
  submitLabel: string;
  onSubmit: (player: NewPlayer) => void | Promise<void>;
  onCancel: () => void;
  /** Shown just above the buttons. */
  extra?: ReactNode;
  /** Shown just below the name. */
  afterName?: ReactNode;
  /** Answers the AI assistant read from the player's own words, for them to check. */
  prefill?: ProfileGuess;
}) {
  const [name, setName] = useState(initialName.trim().replace(/\b\w/g, (c) => c.toUpperCase()));
  const [answers, setAnswers] = useState<Partial<StartingAnswers>>({});
  const [level, setLevel] = useState<number | null>(null);
  const [gender, setGender] = useState<Gender | undefined>();
  const [mixed, setMixed] = useState<boolean | undefined>();
  const [stronger, setStronger] = useState(true);
  const [weaker, setWeaker] = useState(true);
  const [singles, setSingles] = useState(false);
  const [style, setStyle] = useState<GameStyle | undefined>();
  const [notes, setNotes] = useState('');
  const [tried, setTried] = useState(false);
  /** Which answers came from the assistant, to mark them for checking. */
  const [filled, setFilled] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!prefill) return;
    const got = new Set<string>();
    if (prefill.answers) {
      setAnswers((now) => ({ ...now, ...prefill.answers }));
      for (const key of Object.keys(prefill.answers)) got.add(`answer-${key}`);
    }
    if (prefill.mixed !== undefined) {
      setMixed(prefill.mixed);
      got.add('mixed');
    }
    if (prefill.playWithStronger !== undefined) setStronger(prefill.playWithStronger);
    if (prefill.playWithWeaker !== undefined) setWeaker(prefill.playWithWeaker);
    if (prefill.singles !== undefined) setSingles(prefill.singles);
    if (prefill.playWithStronger !== undefined || prefill.playWithWeaker !== undefined || prefill.singles !== undefined) got.add('happy');
    if (prefill.gameStyle) {
      setStyle(prefill.gameStyle === 'either' ? undefined : prefill.gameStyle);
      got.add('style');
    }
    if (prefill.note) {
      setNotes(prefill.note);
      got.add('notes');
    }
    setFilled(got);
  }, [prefill]);
  // Bring the first answer filled in into view, for the player to check.
  useEffect(() => {
    if (filled.size > 0) document.querySelector('.field.filled')?.scrollIntoView({ block: 'start' });
  }, [filled]);
  const mark = (field: string) => (filled.has(field) ? 'field filled' : 'field');

  const answered = isStartingAnswers(answers) ? answers : null;
  const rated = mode === 'kiosk' ? answered !== null : level !== null;
  const ready = name.trim() !== '' && rated;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return setTried(true);
    const doublesFormat: DoublesFormat = mixed === undefined ? 'any' : mixed ? 'mixed' : 'same-gender';
    const exact = mode === 'kiosk' ? startingLevel(answered!) : level!;
    const selfRating: SelfRating = exact >= 7 ? 'A' : exact >= 4 ? 'B' : 'C';
    await onSubmit({
      name,
      selfRating,
      ...(mode === 'organiser' ? { level: level! } : { answers: answered! }),
      ...(gender ? { gender } : {}),
      preferences: { playWithStronger: stronger, playWithWeaker: weaker, singles, doublesFormat, gameStyle: style ?? 'either' },
      ...(notes.trim() ? { notes: notes.trim() } : {}),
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
      {afterName}

      {you ? (
        <div className="starting">
          <p className="help">Four quick questions about your tennis set your starting grade. An organiser checks it once they've seen you play.</p>
          {STARTING_QUESTIONS.map((q) => (
            <div key={q.key} className={`${mark(`answer-${q.key}`)} question`}>
              <span>{q.question}</span>
              <div className={`choices answers n${q.options.length}`}>
                {q.options.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    className={`choice ${answers[q.key] === o.value ? 'on' : ''}`}
                    aria-pressed={answers[q.key] === o.value}
                    onClick={() => setAnswers((now) => ({ ...now, [q.key]: o.value }))}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
              {tried && !answers[q.key] && <span className="field-error">Pick one</span>}
            </div>
          ))}
          {answered && (
            <p className="starting-grade">
              That starts you at <strong>{grade(startingLevel(answered))}</strong>.
            </p>
          )}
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
        <div className={mark('mixed')}>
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

      <div className={mark('style')}>
        <span>{you ? 'The games you enjoy' : 'Likes'}</span>
        <small className="help">Skip if {you ? "you don't" : "they don't"} mind.</small>
        <div className="toggle-row">
          {(
            [
              ['competitive', 'Competitive, hard-fought'],
              ['social', 'Social, relaxed'],
            ] as const
          ).map(([value, label]) => (
            <button key={value} type="button" className={`toggle ${style === value ? 'on' : ''}`} onClick={() => setStyle(style === value ? undefined : value)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className={mark('happy')}>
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

      <label className={mark('notes')}>
        <span>{you ? 'Anything the organisers should know?' : 'Notes'}</span>
        <input
          className="input"
          value={notes}
          maxLength={200}
          onChange={(e) => setNotes(e.target.value)}
          placeholder={you ? 'Optional, e.g. "coming back from a knee injury"' : 'Optional'}
        />
      </label>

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
