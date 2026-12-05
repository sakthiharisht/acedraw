import { useMemo } from 'react';
import type { ClubState, StoredPlayer, Suggestion } from '../../../shared/types';
import { api } from '../api';
import { attempt, notify } from '../components/toast';
import { grade, playersById } from '../format';

const HEADLINE: Record<Suggestion['kind'], string> = {
  raise: 'Move up',
  lower: 'Move down',
  confirm: 'Confirm grade',
};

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
            suggests grade changes. Nothing changes until you approve it.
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
    </div>
  );
}

function SuggestionCard({ suggestion: s, player }: { suggestion: Suggestion; player: StoredPlayer }) {
  const approve = () =>
    void attempt(async () => {
      await api.approveSuggestion(s.id);
      notify(
        s.kind === 'confirm' ? `${player.name} is confirmed at ${grade(s.to)}` : `${player.name} is now ${grade(s.to)}`,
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
          {s.kind === 'confirm' ? (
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
      <ul className="reasons">
        {s.reasons.map((r) => (
          <li key={r}>{r}</li>
        ))}
        {player.provisional && s.kind !== 'confirm' && <li>Their grade isn't confirmed yet; approving confirms it.</li>}
      </ul>
      <div className="suggestion-actions">
        <button type="button" className="btn ghost" onClick={dismiss} title="Hide this for four weeks">
          Not now
        </button>
        <button type="button" className="btn primary" onClick={approve}>
          {s.kind === 'confirm' ? `Confirm ${grade(s.to)}` : `Move to ${grade(s.to)}`}
        </button>
      </div>
    </div>
  );
}
