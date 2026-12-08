import { useEffect, useRef, useState } from 'react';
import { asksWhen, describeAnswers, isStartingAnswers, startingLevel, STARTING_QUESTIONS } from '../../../shared/rating';
import { decodeSignUp } from '../../../shared/signupCode';
import type { ProfileGuess, StartingAnswers, StoredPlayer } from '../../../shared/types';
import { api } from '../api';
import { grade } from '../format';
import { PickOne } from './Choice';
import { Ball } from './Court';
import { DEFAULT_LIKES, describeLikes, genderOf, preferencesOf, type LikeField, type Likes, LikesFields, MixedFields } from './Likes';
import { Modal } from './Modal';
import { SpeakButton } from './Speak';
import { attempt, notify } from './toast';

type Step = 'name' | 'code' | 'tennis' | 'check' | 'likes';
type Key = keyof StartingAnswers;

const [OFTEN, COMPETITION, RALLY, LAST_COMPETED] = STARTING_QUESTIONS;

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function StepHead({ step, of = 3 }: { step: number; of?: number }) {
  return (
    <div className="step-head">
      <div className="eyebrow">
        Step {step} of {of}
      </div>
      <div className="step-bars" aria-hidden="true">
        {Array.from({ length: of }, (_, i) => i + 1).map((n) => (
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
 * grade, where they can also say whether they'd like mixed doubles. The rest
 * of the games they like is a tap away, and all of it is optional.
 *
 * Someone who answered the questions on the sign-up page for phones types
 * their name and the code it gave them instead, and goes straight to the check.
 */
export function SignUp({
  initialName,
  withCode = false,
  aiReady,
  voice,
  junior,
  onClose,
  onAdded,
}: {
  initialName: string;
  /** Start with the code from the sign-up page for phones. */
  withCode?: boolean;
  aiReady: boolean;
  /** Voice typing is set up, so they can say it instead of typing it. */
  voice: boolean;
  /** Someone adding themselves at a junior session is a junior. */
  junior: boolean;
  onClose: () => void;
  onAdded: (player: StoredPlayer) => void;
}) {
  const [step, setStep] = useState<Step>(withCode ? 'code' : 'name');
  const [name, setName] = useState(initialName.trim().replace(/\b\w/g, (c) => c.toUpperCase()));
  const [answers, setAnswers] = useState<Partial<StartingAnswers>>({});
  const [tried, setTried] = useState<Step | null>(null);
  // From the sign-up page for phones.
  const [code, setCode] = useState('');
  const [badCode, setBadCode] = useState(false);
  const [viaCode, setViaCode] = useState(withCode);
  const [saving, setSaving] = useState(false);
  // In their own words, for the assistant.
  const [wordsOpen, setWordsOpen] = useState(false);
  const [words, setWords] = useState('');
  const [reading, setReading] = useState(false);
  const wordsBox = useRef<HTMLTextAreaElement>(null);
  /** The answers the assistant filled in, marked until the player changes them. */
  const [filled, setFilled] = useState<Set<Key | LikeField>>(new Set());
  /** The games they like, if they said so in their own words. */
  const [likes, setLikes] = useState<Likes>(DEFAULT_LIKES);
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
        if (Object.keys(said).length > 0) setLikes((now) => ({ ...now, ...said }));
        if (guess.note) setNote(guess.note);
        setFilled(got);
        if (got.size === 0 && !guess.note) notify("We couldn't pick anything out of that. Answer the questions below.", 'info');
        else setWordsOpen(false);
      } finally {
        setReading(false);
      }
    });

  const next = () => {
    if (step === 'code') {
      const said = decodeSignUp(code);
      setBadCode(code.trim() !== '' && !said);
      if (!name.trim() || !said) return setTried('code');
      setTried(null);
      setAnswers(said.answers);
      setLikes({ ...said.preferences, ...(said.gender !== undefined ? { gender: said.gender ?? 'skip' } : {}) });
      setFilled(new Set());
      setNote('');
      setViaCode(true);
      setStep('check');
    } else if (step === 'name') {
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
        <p className="muted">
          Answered the questions on your phone?{' '}
          <button type="button" className="link" onClick={() => setStep('code')}>
            Type your sign-up code
          </button>
        </p>
      </Modal>
    );
  }

  if (step === 'code') {
    const codeError = tried === 'code' && (badCode ? "That code doesn't add up. Check each letter and number against your phone." : !code.trim() && 'Add the code from your phone');
    return (
      <Modal
        wide
        onClose={onClose}
        head={<StepHead step={1} of={2} />}
        title="Your name and sign-up code"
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
        <p>The sign-up page on your phone gave you a code of 5 letters and numbers. It holds your answers.</p>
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
          {tried === 'code' && !name.trim() ? (
            <span className="field-error">Add your name</span>
          ) : (
            <small className="help">This is how you'll show on the check-in list and on the board.</small>
          )}
        </label>
        <label className="field">
          <span>Your code</span>
          <input
            className="input huge code-input"
            value={code}
            maxLength={9}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => {
              setCode(e.target.value.toUpperCase());
              setBadCode(false);
            }}
            onKeyDown={(e) => e.key === 'Enter' && next()}
            placeholder="Like 1VD5H"
          />
          {codeError ? <span className="field-error">{codeError}</span> : <small className="help">No code? Cancel and tap “New here? Add yourself” to answer the questions here.</small>}
        </label>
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
                  <strong>Rather say it in your own words?</strong>{' '}
                  <span>{voice ? 'Type it or say it, and the' : 'The'} assistant fills in the answers for you to check.</span>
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
                    ref={wordsBox}
                    className="input"
                    rows={3}
                    autoFocus
                    maxLength={1000}
                    value={words}
                    disabled={reading}
                    onChange={(e) => setWords(e.target.value)}
                    placeholder={'Like "Played interclub till a few years ago, back after a knee op, just want fun games"'}
                  />
                </label>
                {voice && !reading && (
                  <div className="speak-row">
                    <SpeakButton
                      onText={(text) => {
                        setWords((now) => (now.trim() ? `${now.trim()} ${text}` : text).slice(0, 1000));
                        wordsBox.current?.focus();
                      }}
                    />
                    <span className="muted">Written down on this PC. Nothing is recorded or kept.</span>
                  </div>
                )}
                {reading ? (
                  <div className="in-words-reading" role="status">
                    <span className="in-words-ball" aria-hidden="true">
                      <Ball className="spinning" />
                    </span>
                    Reading what you said and filling in the answers below. This takes a few seconds.
                  </div>
                ) : (
                  <div className="in-words-actions">
                    <span className="in-words-hint">{words.trim().length < 4 ? `${voice ? 'Type or say' : 'Type'} a sentence or two, then fill in the answers.` : ''}</span>
                    <button type="button" className="btn ghost" onClick={() => setWordsOpen(false)}>
                      Never mind
                    </button>
                    <button type="button" className="btn primary" disabled={words.trim().length < 4} onClick={() => void fillIn()}>
                      Fill in the answers
                    </button>
                  </div>
                )}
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
  // What else they said they like, besides mixed doubles, which is asked right here.
  const otherLikes = [describeLikes({ ...likes, doublesFormat: 'any' }), note.trim() && `“${note.trim()}”`]
    .filter((part) => part && part !== describeLikes(DEFAULT_LIKES))
    .join('. ');
  return (
    <Modal
      wide
      onClose={onClose}
      head={viaCode ? <StepHead step={2} of={2} /> : <StepHead step={3} />}
      title={first ? `You're all set, ${first}` : "You're all set"}
      footer={
        <>
          <button type="button" className="btn ghost big" onClick={() => setStep(viaCode ? 'code' : 'tennis')}>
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
          <button type="button" className="link" onClick={() => setStep(viaCode ? 'code' : 'name')}>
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
      </dl>
      <section className="signup-extras">
        <div className="signup-extras-head">
          <h3>The games you like</h3>
          <span className="optional-tag">Optional</span>
        </div>
        <p className="muted">So the draw can put you in the games you enjoy. Skip anything you don't mind about.</p>
        <div className="likes labels-left">
          <MixedFields
            likes={likes}
            onChange={setLikes}
            you
            filled={filled as ReadonlySet<LikeField>}
            onEdit={(field) => setFilled((now) => new Set([...now].filter((k) => k !== field)))}
          />
        </div>
        <div className="signup-extras-more">
          <span>{otherLikes ? `Also: ${otherLikes}` : 'Relaxed or hard-fought games, singles, who you play with'}</span>
          <button type="button" className="btn" onClick={() => setStep('likes')}>
            {otherLikes ? 'Change' : 'More choices'}
          </button>
        </div>
      </section>
    </Modal>
  );
}
