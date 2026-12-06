import { useMemo } from 'react';
import type { PlayerPreferences } from '../../../engine/types';
import type { ClubState, Feedback, StoredPlayer, Suggestion } from '../../../shared/types';
import { api } from '../api';
import { attempt, notify } from '../components/toast';
import { grade, playersById } from '../format';

const HEADLINE: Record<Suggestion['kind'], string> = {
  raise: 'Move up',
  lower: 'Move down',
  confirm: 'Confirm grade',
  preferences: 'Change what they like',
};

const PREFERENCE: { [K in keyof PlayerPreferences]: { label: string; value: (v: PlayerPreferences[K]) => string } } = {
  playWithStronger: { label: 'Plays with stronger players', value: (v) => (v ? 'yes' : 'no') },
  playWithWeaker: { label: 'Plays with newer players', value: (v) => (v ? 'yes' : 'no') },
  gameStyle: { label: 'Games', value: (v) => ({ competitive: 'competitive', social: 'social', either: "doesn't mind" })[v] },
  singles: { label: 'Singles when a court is free', value: (v) => (v ? 'yes' : 'no') },
  doublesFormat: { label: 'Doubles', value: (v) => ({ any: "doesn't mind", mixed: 'mixed', 'same-gender': "men's or women's" })[v] },
};

const FEEDBACK: Record<Feedback, string> = { 'too-easy': 'Too easy', 'just-right': 'Just right', 'too-hard': 'Too hard' };

/**
 * The after-session review: grade changes suggested from check-out feedback
 * and the organiser's own changes to draws. Nothing changes until an
 * organiser approves it.
 */
export function Review({ state }: { state: ClubState }) {
  const players = useMemo(() => playersById(state), [state]);
  const waiting = state.suggestions.filter((s) => players.get(s.playerId)?.active);

  return (
    <div className="review">
      <div className="review-head">
        <div>
          <h1>Review</h1>
          <p className="muted">
            After each session AceDraw reads the last six weeks of check-out feedback and your changes to its draws, and
            suggests grade changes. The AI assistant reads players' comments for changes to the games they want. Nothing
            changes until you approve it.
          </p>
        </div>
        <button
          type="button"
          className="btn"
          onClick={() =>
            void attempt(async () => {
              const n = await api.reviewRatings();
              notify(n === 0 ? 'Nothing to suggest right now' : `${n} ${n === 1 ? 'suggestion' : 'suggestions'} to review`, 'good');
            })
          }
        >
          Check again
        </button>
      </div>

      {waiting.length === 0 ? (
        <div className="empty">
          <h2>Nothing to review</h2>
          <div>Suggestions appear here after a session ends, once a player's feedback points the same way a few times.</div>
        </div>
      ) : (
        <div className="suggestions">
          {waiting.map((s) => (
            <SuggestionCard key={s.id} suggestion={s} player={players.get(s.playerId)!} />
          ))}
        </div>
      )}

      {state.comments.length > 0 && (
        <section className="comments">
          <h2>What players said</h2>
          <p className="muted">Comments left at check-out in the last two weeks.</p>
          <ul>
            {state.comments.map((c, i) => (
              <li key={i}>
                <div className="comment-who">
                  <strong>{players.get(c.playerId)?.name ?? 'A former member'}</strong>
                  <span className="muted">
                    {new Date(`${c.date}T12:00:00`).toLocaleDateString('en-NZ', { weekday: 'short', day: 'numeric', month: 'short' })}
                    {c.feedback && ` · ${FEEDBACK[c.feedback]}`}
                  </span>
                </div>
                <div className="comment-text">{c.comment}</div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function PreferenceChanges({ suggestion: s, player }: { suggestion: Suggestion; player: StoredPlayer }) {
  const keys = Object.keys(s.changes ?? {}) as (keyof PlayerPreferences)[];
  return (
    <ul className="preference-changes">
      {keys.map((key) => {
        const show = PREFERENCE[key].value as (v: unknown) => string;
        return (
          <li key={key}>
            {PREFERENCE[key].label}: <span className="was">{show(player.preferences[key])}</span>
            <span className="arrow">→</span>
            <strong>{show(s.changes![key])}</strong>
          </li>
        );
      })}
      {s.changes?.doublesFormat === 'mixed' && !player.gender && <li className="muted">Mixed doubles needs their gender: add it on the Players screen.</li>}
    </ul>
  );
}

function SuggestionCard({ suggestion: s, player }: { suggestion: Suggestion; player: StoredPlayer }) {
  const approve = () =>
    void attempt(async () => {
      await api.approveSuggestion(s.id);
      notify(
        s.kind === 'preferences'
          ? `Updated ${player.name}'s preferences`
          : s.kind === 'confirm'
            ? `${player.name} is confirmed at ${grade(s.to)}`
            : `${player.name} is now ${grade(s.to)}`,
        'good',
      );
    });
  const dismiss = () => void attempt(() => api.dismissSuggestion(s.id));

  return (
    <div className={`card suggestion ${s.kind}`}>
      <div className="suggestion-head">
        <span className="suggestion-kind">{HEADLINE[s.kind]}</span>
        <h2>{player.name}</h2>
        <span className="suggestion-move">
          {s.kind === 'preferences' ? null : s.kind === 'confirm' ? (
            <span className={`grade ${grade(s.to)[0]!.toLowerCase()}`}>{grade(s.to)}</span>
          ) : (
            <>
              <span className={`grade ${grade(s.from)[0]!.toLowerCase()}`}>{grade(s.from)}</span>
              <span className="arrow">→</span>
              <span className={`grade ${grade(s.to)[0]!.toLowerCase()}`}>{grade(s.to)}</span>
            </>
          )}
        </span>
      </div>
      {s.kind === 'preferences' && <PreferenceChanges suggestion={s} player={player} />}
      <ul className="reasons">
        {s.reasons.map((r) => (
          <li key={r}>{r}</li>
        ))}
        {player.provisional && (s.kind === 'raise' || s.kind === 'lower') && <li>Their grade isn't confirmed yet; approving confirms it.</li>}
      </ul>
      <div className="suggestion-actions">
        <button type="button" className="btn ghost" onClick={dismiss} title="Hide this for four weeks">
          Not now
        </button>
        <button type="button" className="btn primary" onClick={approve}>
          {s.kind === 'preferences' ? 'Make the change' : s.kind === 'confirm' ? `Confirm ${grade(s.to)}` : `Move to ${grade(s.to)}`}
        </button>
      </div>
    </div>
  );
}
