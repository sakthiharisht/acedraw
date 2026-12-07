import { useEffect, useState } from 'react';
import { asksWhen, describeAnswers, isStartingAnswers, startingLevel, STARTING_QUESTIONS } from '../../../shared/rating';
import type { ProfileGuess, StartingAnswers, StoredPlayer } from '../../../shared/types';
import { api } from '../api';
import { grade } from '../format';
import { PickOne } from './Choice';
import { DEFAULT_LIKES, describeLikes, genderOf, preferencesOf, type LikeField, type Likes, LikesFields } from './Likes';
import { Modal } from './Modal';
import { attempt, notify } from './toast';

type Step = 'name' | 'tennis' | 'check' | 'likes';
type Key = keyof StartingAnswers;

const [OFTEN, COMPETITION, RALLY, LAST_COMPETED] = STARTING_QUESTIONS;

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function StepHead({ step }: { step: 1 | 2 | 3 }) {
  return (
    <div className="step-head">
      <div className="eyebrow">Step {step} of 3</div>
      <div className="step-bars" aria-hidden="true">
        {[1, 2, 3].map((n) => (
          <span key={n} className={n <= step ? 'done' : ''} />
        ))}
      </div>
    </div>
  );
}

const Arrow = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);

/**
 * Signing up at the check-in screen, once, on someone's first visit: their
 * name, three questions about their tennis, then a check with their starting
 * grade. The games they like are left for later.
 */
export function SignUp({
  initialName,
  aiReady,
  junior,
  onClose,
  onAdded,
}: {
  initialName: string;
  aiReady: boolean;
  /** Someone adding themselves at a junior session is a junior. */
  junior: boolean;
  onClose: () => void;
  onAdded: (player: StoredPlayer) => void;
}) {
  const [step, setStep] = useState<Step>('name');
  const [name, setName] = useState(initialName.trim().replace(/\b\w/g, (c) => c.toUpperCase()));
  const [answers, setAnswers] = useState<Partial<StartingAnswers>>({});
  const [tried, setTried] = useState<Step | null>(null);
  const [saving, setSaving] = useState(false);
  // In their own words, for the assistant.
  const [wordsOpen, setWordsOpen] = useState(false);
  const [words, setWords] = useState('');
  const [reading, setReading] = useState(false);
  /** The answers the assistant filled in, marked until the player changes them. */
  const [filled, setFilled] = useState<Set<Key | LikeField>>(new Set());
  /** The games they like, if they said so in their own words. */
  const [likes, setLikes] = useState<Likes>(DEFAULT_LIKES);
  const [likesSaid, setLikesSaid] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    document.querySelector('.dialog-body')?.scrollTo({ top: 0 });
  }, [step]);

  const answered = isStartingAnswers(answers) ? answers : null;
  const competed = asksWhen(answers);
  const count = [answers.often, competed ? answers.lastCompeted : answers.competition, answers.rally].filter(Boolean).length;
  const first = name.trim().split(/\s+/)[0] ?? '';

  const answer = <K extends Key>(key: K, value: StartingAnswers[K] | undefined) => {
    setAnswers((now) => {
      const next = { ...now, [key]: value };
      if (!asksWhen(next)) delete next.lastCompeted;
      return next;
    });
    setFilled((now) => new Set([...now].filter((k) => k !== key)));
  };

  const fillIn = () =>
    attempt(async () => {
      setReading(true);
      try {
        const guess: ProfileGuess = await api.aiFillProfile(words);
        const got = new Set<Key | LikeField>();
        if (guess.answers) {
          setAnswers((now) => {
            const next = { ...now, ...guess.answers };
            if (!asksWhen(next)) delete next.lastCompeted;
            return next;
          });
          for (const key of Object.keys(guess.answers) as Key[]) got.add(key);
        }
        const said: Partial<Likes> = {};
        if (guess.gameStyle) {
          said.gameStyle = guess.gameStyle;
          got.add('style');
        }
        if (guess.playWithStronger !== undefined) said.playWithStronger = guess.playWithStronger;
        if (guess.playWithWeaker !== undefined) said.playWithWeaker = guess.playWithWeaker;
        if (guess.singles !== undefined) said.singles = guess.singles;
        if (guess.playWithStronger !== undefined || guess.playWithWeaker !== undefined || guess.singles !== undefined) got.add('happy');
        if (guess.mixed !== undefined) {
          said.doublesFormat = guess.mixed ? 'mixed' : 'same-gender';
          got.add('mixed');
        }
        if (Object.keys(said).length > 0) {
          setLikes((now) => ({ ...now, ...said }));
          setLikesSaid(true);
        }
        if (guess.note) {
          setNote(guess.note);
          setLikesSaid(true);
        }
        setFilled(got);
        if (got.size === 0 && !guess.note) notify("We couldn't pick anything out of that. Answer the questions below.", 'info');
        else setWordsOpen(false);
      } finally {
        setReading(false);
      }
    });

  const next = () => {
    if (step === 'name') {
      if (!name.trim()) return setTried('name');
      setTried(null);
      setStep('tennis');
    } else if (step === 'tennis') {
      if (!answered) return setTried('tennis');
      setTried(null);
      setStep('check');
    } else if (step === 'likes') setStep('check');
  };

  const add = () =>
    attempt(async () => {
      if (!answered || !name.trim()) return;
      setSaving(true);
      try {
        const level = startingLevel(answered);
        const gender = genderOf(likes);
        const player = await api.addPlayer(
          {
            name,
            selfRating: level >= 7 ? 'A' : level >= 4 ? 'B' : 'C',
            answers: answered,
            ...(gender ? { gender } : {}),
            preferences: preferencesOf(likes),
            ...(note.trim() ? { notes: note.trim() } : {}),
            junior,
          },
          true,
        );
        onAdded(player);
      } finally {
        setSaving(false);
      }
    });

  const missing = (key: Key) => tried === 'tennis' && !answers[key] && 'Pick one';
  const fromWords = filled.size > 0;

  if (step === 'name') {
    return (
      <Modal
        wide
        onClose={onClose}
        head={<StepHead step={1} />}
        title="Welcome! What's your name?"
        footer={
          <>
            <button type="button" className="btn ghost big" onClick={onClose}>
              Cancel
            </button>
            <span className="grow" />
            <button type="button" className="btn primary big" onClick={next}>
              Next <Arrow />
            </button>
          </>
        }
      >
        <p>Add yourself once and you'll be on the check-in list from then on.</p>
        <label className="field">
          <span>Your name</span>
          <input
            className="input huge"
            value={name}
            autoFocus
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && next()}
            placeholder="First and last name"
          />
          {tried === 'name' && !name.trim() ? (
            <span className="field-error">Add your name</span>
          ) : (
            <small className="help">This is how you'll show on the check-in list and on the board.</small>
          )}
        </label>
        <p className="muted">Already a member? Go back and tap your name on the list instead.</p>
      </Modal>
    );
  }

  if (step === 'tennis') {
    return (
      <Modal
        wide
        onClose={onClose}
        head={<StepHead step={2} />}
        title="Your tennis"
        footer={
          <>
            <button type="button" className="btn ghost big" onClick={() => setStep('name')}>
              Back
            </button>
            <span className="grow step-count">{count === 3 ? 'All three answered' : `${count} of 3 answered`}</span>
            <button type="button" className={`btn primary big ${answered ? '' : 'not-ready'}`} onClick={next}>
              Next <Arrow />
            </button>
          </>
        }
      >
        <p>Three quick questions set your starting grade. An organiser confirms it once they've seen you play.</p>
        {aiReady && (
          <div className={`in-words ${wordsOpen ? 'open' : ''}`}>
            {!wordsOpen ? (
              <>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
                </svg>
                <div className="in-words-text">
                  <strong>Rather say it in your own words?</strong> <span>The assistant fills in the answers for you to check.</span>
                </div>
                <button type="button" className="btn" onClick={() => setWordsOpen(true)}>
                  Tell us in words
                </button>
              </>
            ) : (
              <>
                <label className="field">
                  <span>Tell us about your tennis</span>
                  <textarea
                    className="input"
                    rows={3}
                    autoFocus
                    maxLength={1000}
                    value={words}
                    onChange={(e) => setWords(e.target.value)}
                    placeholder={'Like "Played interclub till a few years ago, back after a knee op, just want fun games"'}
                  />
                </label>
                <div className="in-words-actions">
                  <button type="button" className="btn ghost" onClick={() => setWordsOpen(false)}>
                    Never mind
                  </button>
                  <button type="button" className="btn primary" disabled={reading || words.trim().length < 4} onClick={() => void fillIn()}>
                    {reading ? 'Reading…' : 'Fill in the answers'}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
        {fromWords && <div className="field-note">Filled in from what you said. Check each one and change anything that isn't right.</div>}
        <div className="questions">
          <PickOne
            label={OFTEN.question}
            filled={filled.has('often')}
            error={missing('often')}
            columns={3}
            options={OFTEN.options}
            value={answers.often}
            onChange={(v) => answer('often', v)}
          />
          <div className="pick-pair">
            <PickOne
              label={COMPETITION.question}
              filled={filled.has('competition')}
              error={missing('competition')}
              columns={1}
              options={COMPETITION.options}
              value={answers.competition}
              onChange={(v) => answer('competition', v)}
            />
            <PickOne
              label={RALLY.question}
              filled={filled.has('rally')}
              error={missing('rally')}
              columns={1}
              options={RALLY.options}
              value={answers.rally}
              onChange={(v) => answer('rally', v)}
            />
          </div>
          {competed && (
            <PickOne
              label={LAST_COMPETED.question}
              help="Only asked if you've played competition. Results from over 5 years ago count a little less."
              filled={filled.has('lastCompeted')}
              error={missing('lastCompeted')}
              columns={3}
              options={LAST_COMPETED.options}
              value={answers.lastCompeted}
              onChange={(v) => answer('lastCompeted', v)}
            />
          )}
        </div>
      </Modal>
    );
  }

  if (step === 'likes') {
    return (
      <Modal
        wide
        onClose={onClose}
        head={<div className="eyebrow">Optional</div>}
        title="The games you like"
        footer={
          <>
            <span className="grow" />
            <button type="button" className="btn primary big" onClick={next}>
              Done
            </button>
          </>
        }
      >
        <p>Skip anything you don't mind about. You can change it whenever you like.</p>
        <LikesFields
          likes={likes}
          onChange={setLikes}
          you
          filled={filled as ReadonlySet<LikeField>}
          onEdit={(field) => setFilled((now) => new Set([...now].filter((k) => k !== field)))}
        />
        <label className="field">
          <span>Anything the organisers should know?</span>
          <textarea className="input" rows={2} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder={'Optional, e.g. "coming back after a knee op"'} />
        </label>
      </Modal>
    );
  }

  // Check it over, then add.
  const level = answered ? startingLevel(answered) : 1;
  return (
    <Modal
      wide
      onClose={onClose}
      head={<StepHead step={3} />}
      title={first ? `You're all set, ${first}` : "You're all set"}
      footer={
        <>
          <button type="button" className="btn ghost big" onClick={() => setStep('tennis')}>
            Back
          </button>
          <span className="grow" />
          <button type="button" className="btn primary big" disabled={saving} onClick={() => void add()}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12l5 5 9-10" />
            </svg>
            Add me and check me in
          </button>
        </>
      }
    >
      <p>Check this over, then add yourself.</p>
      <div className="grade-card">
        <div className="grade-badge">{grade(level)}</div>
        <div>
          <div className="grade-card-title">Your starting grade</div>
          <div className="grade-card-text">From your answers. An organiser confirms it once they've seen you play, so it may move a step or two.</div>
        </div>
      </div>
      <dl className="check-list">
        <div>
          <dt>Name</dt>
          <dd>{name.trim()}</dd>
          <button type="button" className="link" onClick={() => setStep('name')}>
            Change
          </button>
        </div>
        <div>
          <dt>Your tennis</dt>
          <dd>{answered ? capitalise(describeAnswers(answered).join(', ')) : ''}</dd>
          <button type="button" className="link" onClick={() => setStep('tennis')}>
            Change
          </button>
        </div>
        {likesSaid && (
          <div>
            <dt>Games you like</dt>
            <dd>
              {describeLikes(likes)}
              {note.trim() && <div className="muted">“{note.trim()}”</div>}
            </dd>
            <button type="button" className="link" onClick={() => setStep('likes')}>
              Change
            </button>
          </div>
        )}
      </dl>
      {!likesSaid && <p className="muted">Like relaxed games, or rather not play mixed? Tell us any time from the welcome message when you check in.</p>}
    </Modal>
  );
}
