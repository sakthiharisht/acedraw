/**
 * The sign-up page for phones. Members answer the sign-up questions before they
 * come, and get a code to type at the check-in screen (see shared/signupCode).
 * It's a page on its own, built into one file by npm run signup-page, and it
 * sends nothing anywhere: the clubhouse has no internet, so the code carries
 * the answers. The last code made is kept on the phone, to show again.
 */
import { gradeOf } from '../engine/explain';
import type { Gender, PlayerPreferences } from '../engine/types';
import { asksWhen, describeAnswers, startingLevel, STARTING_QUESTIONS } from '../shared/rating';
import { decodeSignUp, encodeSignUp, type SignUpAnswers } from '../shared/signupCode';
import type { StartingAnswers } from '../shared/types';

/** On the check-in screen: the page tells people to tap it. */
const BUTTON = 'Have a sign-up code?';
const KEPT = 'sign-up-code';

interface Choice {
  value: string;
  label: string;
  detail?: string;
}

const [OFTEN, COMPETITION, RALLY, LAST_COMPETED] = STARTING_QUESTIONS;

// The games you like, worded as on the check-in screen (components/Likes.tsx).
const MIXED: Choice[] = [
  { value: 'mixed', label: 'Yes please' },
  { value: 'same-gender', label: 'No thanks' },
  { value: 'any', label: "Don't mind" },
];
const GENDER: Choice[] = [
  { value: 'female', label: 'Woman' },
  { value: 'male', label: 'Man' },
  { value: 'skip', label: 'Rather not say' },
];
const STYLE: Choice[] = [
  { value: 'competitive', label: 'Hard-fought' },
  { value: 'social', label: 'Relaxed' },
  { value: 'either', label: 'Either is fine' },
];
const HAPPY = [
  { value: 'stronger', label: 'With stronger players' },
  { value: 'newer', label: 'With newer players' },
  { value: 'singles', label: 'Singles, if a court is free' },
];

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function option(type: 'radio' | 'checkbox', name: string, { value, label, detail }: Choice): string {
  return `<label class="option">
    <input type="${type}" name="${name}" value="${escape(value)}">
    <span class="mark" aria-hidden="true"></span>
    <span class="option-text"><span class="option-label">${escape(label)}</span>${detail ? `<span class="option-detail">${escape(detail)}</span>` : ''}</span>
  </label>`;
}

function pick(name: string, legend: string, choices: Choice[], help?: string, type: 'radio' | 'checkbox' = 'radio'): string {
  return `<fieldset class="pick" data-name="${name}">
    <legend>${escape(legend)}</legend>
    ${help ? `<p class="help">${escape(help)}</p>` : ''}
    <div class="options">${choices.map((c) => option(type, name, c)).join('')}</div>
    <p class="error" hidden>Pick one</p>
  </fieldset>`;
}

const questions = (q: { key: string; question: string; options: Choice[] }, help?: string) => pick(q.key, q.question, q.options, help);

const main = document.getElementById('app')!;
main.innerHTML = `
  <form id="form" novalidate>
    <section class="intro">
      <h1>Sign up before you come</h1>
      <p>Answer a few questions and you'll get a short code. At the club, type your name and the code on the check-in screen, and you're in.</p>
      <p class="private">Your answers stay on this phone. Nothing is sent anywhere.</p>
    </section>
    <section class="card">
      <h2>Your tennis</h2>
      <p class="muted">These set your starting grade. An organiser confirms it once they've seen you play.</p>
      ${questions(OFTEN)}
      ${questions(COMPETITION)}
      <div id="when" hidden>${questions(LAST_COMPETED, 'Results from over 5 years ago count a little less.')}</div>
      ${questions(RALLY)}
    </section>
    <section class="card">
      <h2>The games you like <span class="tag">Optional</span></h2>
      <p class="muted">So the draw can put you in the games you enjoy. Skip anything you don't mind about.</p>
      ${pick('mixed', 'Mixed doubles?', MIXED)}
      ${pick('gender', 'Gender', GENDER, "Only used to set up mixed, men's and ladies' doubles.")}
      <p id="gender-note" class="note" hidden></p>
      ${pick('style', 'What kind of games do you enjoy?', STYLE)}
      ${pick('happy', 'Happy to play…', HAPPY, 'Tick all that suit you.', 'checkbox')}
    </section>
    <button type="submit" class="primary">Get my code</button>
  </form>
  <section id="result" hidden></section>
`;

const form = document.getElementById('form') as HTMLFormElement;
const result = document.getElementById('result')!;
const when = document.getElementById('when')!;
const genderNote = document.getElementById('gender-note')!;

const picked = (name: string) => form.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value;
const ticked = (value: string) => form.querySelector<HTMLInputElement>(`input[name="happy"][value="${value}"]`)!.checked;
const choose = (name: string, value: string | undefined) => {
  for (const input of form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)) input.checked = input.value === value;
};
const tick = (value: string, on: boolean) => {
  form.querySelector<HTMLInputElement>(`input[name="happy"][value="${value}"]`)!.checked = on;
};

/** Shows "when" only after competition, and says when mixed or men's and ladies' doubles needs a gender. */
function update() {
  when.hidden = !asksWhen({ competition: picked('competition') as StartingAnswers['competition'] | undefined });
  const format = picked('mixed');
  const gender = picked('gender');
  const missing = format !== 'any' && format !== undefined && (gender === undefined || gender === 'skip');
  genderNote.hidden = !missing;
  genderNote.textContent = missing ? `${format === 'mixed' ? 'Mixed' : "Men's or ladies'"} doubles needs woman or man. Without it, you play any doubles.` : '';
}

function fill(said: Omit<SignUpAnswers, 'answers'> & { answers: Partial<StartingAnswers> }) {
  const { answers, preferences, gender } = said;
  choose('often', answers.often);
  choose('competition', answers.competition);
  choose('lastCompeted', answers.lastCompeted);
  choose('rally', answers.rally);
  choose('mixed', preferences.doublesFormat);
  choose('gender', gender === null ? 'skip' : gender);
  choose('style', preferences.gameStyle);
  tick('stronger', preferences.playWithStronger);
  tick('newer', preferences.playWithWeaker);
  tick('singles', preferences.singles);
  update();
}

/** The games someone likes in a few words, as the check-in screen puts it. */
function describeLikes(p: PlayerPreferences): string {
  const parts: string[] = [];
  if (p.gameStyle !== 'either') parts.push(p.gameStyle === 'social' ? 'relaxed games' : 'hard-fought games');
  if (!p.playWithStronger) parts.push('not with stronger players');
  if (!p.playWithWeaker) parts.push('not with newer players');
  if (p.singles) parts.push('singles if a court is free');
  if (p.doublesFormat !== 'any') parts.push(p.doublesFormat === 'mixed' ? 'mixed doubles' : "men's or ladies' doubles");
  return capitalise(parts.join(', ') || 'any games, happy to play anyone');
}

function show(code: string, said: SignUpAnswers) {
  const genders: Record<Gender, string> = { female: 'Woman', male: 'Man' };
  const gender = said.gender === undefined ? null : said.gender === null ? 'Rather not say' : genders[said.gender];
  result.innerHTML = `
    <div class="eyebrow">Nearly done</div>
    <h1>Your sign-up code</h1>
    <div class="code" role="img" aria-label="${[...code].join(' ')}">${[...code].map((c) => `<span>${c}</span>`).join('')}</div>
    <div class="card how">
      <h2>At the club</h2>
      <ol>
        <li>On the check-in screen, tap <strong>${BUTTON}</strong></li>
        <li>Type your name and this code.</li>
      </ol>
      <p class="muted">That's all: you're signed up and checked in. Take a screenshot of this page, as there may be no signal at the club.</p>
    </div>
    <div class="grade-card">
      <div class="grade-badge">${gradeOf(startingLevel(said.answers))}</div>
      <div>
        <strong>Your starting grade</strong>
        <p>From your answers. An organiser confirms it once they've seen you play, so it may move a step or two.</p>
      </div>
    </div>
    <dl class="summary">
      <div><dt>Your tennis</dt><dd>${escape(capitalise(describeAnswers(said.answers).join(', ')))}</dd></div>
      <div><dt>The games you like</dt><dd>${escape(describeLikes(said.preferences))}</dd></div>
      ${gender ? `<div><dt>Gender</dt><dd>${gender}</dd></div>` : ''}
    </dl>
    <button type="button" class="secondary" id="change">Change my answers</button>
  `;
  form.hidden = true;
  result.hidden = false;
  window.scrollTo({ top: 0 });
  document.getElementById('change')!.addEventListener('click', () => {
    result.hidden = true;
    form.hidden = false;
    window.scrollTo({ top: 0 });
  });
}

form.addEventListener('change', (e) => {
  const fieldset = (e.target as HTMLElement).closest('fieldset');
  fieldset?.classList.remove('missing');
  fieldset?.querySelector('.error')?.setAttribute('hidden', '');
  update();
});

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const competition = picked('competition') as StartingAnswers['competition'] | undefined;
  const needed = ['often', 'competition', ...(asksWhen({ competition }) ? ['lastCompeted'] : []), 'rally'];
  const missing = needed.filter((name) => picked(name) === undefined);
  for (const name of missing) {
    const fieldset = form.querySelector(`fieldset[data-name="${name}"]`)!;
    fieldset.classList.add('missing');
    fieldset.querySelector('.error')!.removeAttribute('hidden');
  }
  if (missing.length > 0) {
    form.querySelector(`fieldset[data-name="${missing[0]}"]`)!.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  const gender = picked('gender');
  const said: SignUpAnswers = {
    answers: {
      often: picked('often') as StartingAnswers['often'],
      competition: competition!,
      rally: picked('rally') as StartingAnswers['rally'],
      ...(asksWhen({ competition }) ? { lastCompeted: picked('lastCompeted') as StartingAnswers['lastCompeted'] } : {}),
    },
    preferences: {
      doublesFormat: picked('mixed') as PlayerPreferences['doublesFormat'],
      gameStyle: picked('style') as PlayerPreferences['gameStyle'],
      playWithStronger: ticked('stronger'),
      playWithWeaker: ticked('newer'),
      singles: ticked('singles'),
    },
    ...(gender === undefined ? {} : { gender: gender === 'skip' ? null : (gender as Gender) }),
  };
  const code = encodeSignUp(said);
  try {
    localStorage.setItem(KEPT, code);
  } catch {
    // Private browsing can refuse; the code is on screen to screenshot all the same.
  }
  show(code, said);
});

// Everything optional starts at what the check-in screen assumes.
fill({
  answers: {},
  preferences: { doublesFormat: 'any', gameStyle: 'either', playWithStronger: true, playWithWeaker: true, singles: false },
});

// Back again: show the code made last time.
let kept: string | null = null;
try {
  kept = localStorage.getItem(KEPT);
} catch {
  // As above: nothing kept, so start with the questions.
}
const keptAnswers = kept ? decodeSignUp(kept) : null;
if (kept && keptAnswers) {
  fill(keptAnswers);
  show(kept, keptAnswers);
}
