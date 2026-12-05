import { useMemo, useState } from 'react';
import type { DoublesFormat, GameStyle, PlayerPreferences } from '../../../engine/types';
import type { ClubState, PlayerChanges, StoredPlayer } from '../../../shared/types';
import { api } from '../api';
import { Modal } from '../components/Modal';
import { PlayerForm } from '../components/PlayerForm';
import { attempt, notify } from '../components/toast';
import { GRADES } from '../format';

/** The club list: organisers confirm grades and keep preferences up to date. */
export function Players({ state }: { state: ClubState }) {
  const [filter, setFilter] = useState('');
  const [show, setShow] = useState<'all' | 'here' | 'new' | 'archived'>('all');
  const present = useMemo(() => new Set(state.present), [state.present]);

  const list = state.players.filter((p) => {
    if (filter.trim() && !p.name.toLowerCase().includes(filter.trim().toLowerCase())) return false;
    if (show === 'archived') return !p.active;
    if (!p.active) return false;
    if (show === 'here') return present.has(p.id);
    if (show === 'new') return p.provisional;
    return true;
  });
  const newCount = state.players.filter((p) => p.active && p.provisional).length;

  if (state.players.length === 0) {
    return (
      <div className="empty">
        <h2>No players yet</h2>
        <div>Players add themselves when they check in, or you can add them here.</div>
        <AddPlayer here={state.session !== null} />
        <button
          type="button"
          className="btn"
          onClick={() =>
            void attempt(async () => {
              const n = await api.addDemoPlayers(40);
              notify(`Added ${n} made-up players to try things out`, 'good');
            })
          }
        >
          Add 40 demo players to try it out
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className="players-bar">
        <h1>Players</h1>
        <input className="input" placeholder="Search names" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <div className="toggle-row">
          {(
            [
              ['all', 'Everyone'],
              ['here', `Here tonight (${state.present.length})`],
              ['new', `To confirm (${newCount})`],
              ['archived', 'Archived'],
            ] as const
          ).map(([key, label]) => (
            <button key={key} type="button" className={`toggle ${show === key ? 'on' : ''}`} onClick={() => setShow(key)}>
              {label}
            </button>
          ))}
        </div>
        <span style={{ flex: 1 }} />
        <AddPlayer here={state.session !== null} />
      </div>
      <table className="roster">
        <thead>
          <tr>
            <th style={{ width: '17%' }}>Name</th>
            <th style={{ width: 76 }}>Grade</th>
            <th style={{ width: 50 }} title="Grade confirmed by an organiser">OK</th>
            <th style={{ width: 104 }}>Gender</th>
            <th style={{ width: 50 }} title="Happy to play with stronger players">Up</th>
            <th style={{ width: 56 }} title="Happy to play with newer players">Down</th>
            <th style={{ width: 136 }}>Style</th>
            <th style={{ width: 64 }}>Singles</th>
            <th style={{ width: 130 }} title="Would they like mixed doubles?">Mixed?</th>
            <th style={{ width: 76 }}>WTN</th>
            <th>Notes</th>
            <th style={{ width: 90 }} />
          </tr>
        </thead>
        <tbody>
          {list.map((p) => (
            <Row key={p.id} player={p} here={present.has(p.id)} />
          ))}
        </tbody>
      </table>
      {list.length === 0 && <div className="empty">No players match.</div>}
    </div>
  );
}

function Row({ player: p, here }: { player: StoredPlayer; here: boolean }) {
  const save = (changes: PlayerChanges) => void attempt(() => api.updatePlayer(p.id, changes));
  const pref = (changes: Partial<PlayerPreferences>) => save({ preferences: changes });

  return (
    <tr className={p.active ? '' : 'inactive'}>
      <td>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <BlurInput className="name-input" value={p.name} onSave={(name) => name.trim() && save({ name })} />
          {here && <span className="badge here">Here</span>}
          {p.provisional && <span className="badge new">New</span>}
        </div>
      </td>
      <td>
        <select value={Math.round(p.level)} onChange={(e) => save({ level: Number(e.target.value), provisional: false })}>
          {GRADES.map((g) => (
            <option key={g.level} value={g.level}>
              {g.label}
            </option>
          ))}
        </select>
      </td>
      <td>
        <input
          type="checkbox"
          className="check"
          checked={!p.provisional}
          title="Grade confirmed by an organiser"
          onChange={(e) => save({ provisional: !e.target.checked })}
        />
      </td>
      <td>
        <select value={p.gender ?? ''} onChange={(e) => save({ gender: (e.target.value || null) as StoredPlayer['gender'] | null })}>
          <option value="">–</option>
          <option value="female">Woman</option>
          <option value="male">Man</option>
        </select>
      </td>
      <td>
        <input type="checkbox" className="check" checked={p.preferences.playWithStronger} onChange={(e) => pref({ playWithStronger: e.target.checked })} />
      </td>
      <td>
        <input type="checkbox" className="check" checked={p.preferences.playWithWeaker} onChange={(e) => pref({ playWithWeaker: e.target.checked })} />
      </td>
      <td>
        <select value={p.preferences.gameStyle} onChange={(e) => pref({ gameStyle: e.target.value as GameStyle })}>
          <option value="either">Either</option>
          <option value="competitive">Competitive</option>
          <option value="social">Social</option>
        </select>
      </td>
      <td>
        <input type="checkbox" className="check" checked={p.preferences.singles} onChange={(e) => pref({ singles: e.target.checked })} />
      </td>
      <td>
        <select value={p.preferences.doublesFormat} onChange={(e) => pref({ doublesFormat: e.target.value as DoublesFormat })}>
          <option value="any">Don't mind</option>
          <option value="mixed">Yes</option>
          <option value="same-gender">No</option>
        </select>
      </td>
      <td>
        <BlurInput
          type="number"
          value={p.wtnDoubles?.toString() ?? ''}
          placeholder="–"
          onSave={(v) => {
            const n = v.trim() ? Number(v) : null;
            if (n === null || (Number.isFinite(n) && n >= 1 && n <= 40)) save({ wtnDoubles: n });
            else notify('WTN is a number from 1 to 40', 'error');
          }}
        />
      </td>
      <td>
        <BlurInput value={p.notes} placeholder="Add a note" onSave={(notes) => save({ notes })} />
      </td>
      <td>
        <button type="button" className="btn small ghost" onClick={() => save({ active: !p.active })}>
          {p.active ? 'Archive' : 'Restore'}
        </button>
      </td>
    </tr>
  );
}

/** A text box that saves when you leave it or press Enter. */
function BlurInput({
  value,
  onSave,
  type = 'text',
  className,
  placeholder,
}: {
  value: string;
  onSave: (value: string) => void;
  type?: 'text' | 'number';
  className?: string;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value) onSave(draft);
    setDraft(null);
  };
  return (
    <input
      type={type}
      className={className}
      placeholder={placeholder}
      value={draft ?? value}
      step={type === 'number' ? 0.1 : undefined}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setDraft(null);
      }}
    />
  );
}

/** Always available: opens the new-player form. */
function AddPlayer({ here }: { here: boolean }) {
  const [open, setOpen] = useState(false);
  const [checkIn, setCheckIn] = useState(false);
  return (
    <>
      <button type="button" className="btn primary" onClick={() => setOpen(true)}>
        + Add player
      </button>
      {open && (
        <Modal onClose={() => setOpen(false)}>
          <h2>Add a player</h2>
          <p>Grades you set here count as confirmed.</p>
          <PlayerForm
            mode="organiser"
            submitLabel="Add player"
            onCancel={() => setOpen(false)}
            onSubmit={(player) =>
              attempt(async () => {
                await api.addPlayer(player, here && checkIn);
                notify(`Added ${player.name.trim()}${here && checkIn ? ' and checked them in' : ''}`, 'good');
                setOpen(false);
              }).then(() => undefined)
            }
            extra={
              here && (
                <label className="check-label">
                  <input type="checkbox" className="check" checked={checkIn} onChange={(e) => setCheckIn(e.target.checked)} />
                  Check them in for tonight too
                </label>
              )
            }
          />
        </Modal>
      )}
    </>
  );
}
