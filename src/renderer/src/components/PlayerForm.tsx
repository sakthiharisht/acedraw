import { useState } from 'react';
import { api } from '../api';
import { GRADES } from '../format';
import { PickAny, PickOne } from './Choice';
import { DEFAULT_LIKES, genderOf, type Likes, LikesFields, preferencesOf } from './Likes';
import { Modal } from './Modal';
import { attempt, notify } from './toast';

/**
 * "Add a player", for organisers: a name, the exact grade, A1 to C3, and the
 * games they like. The player starts confirmed. New players adding themselves
 * at the check-in screen use the sign-up steps instead.
 */
export function AddPlayerDialog({ here, onClose }: { here: boolean; onClose: () => void }) {
  const [name, setName] = useState('');
  const [level, setLevel] = useState<number | undefined>();
  const [likes, setLikes] = useState<Likes>(DEFAULT_LIKES);
  const [notes, setNotes] = useState('');
  const [junior, setJunior] = useState(false);
  const [checkIn, setCheckIn] = useState(false);
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);

  const add = () => {
    if (!name.trim() || level === undefined) return setTried(true);
    void attempt(async () => {
      setSaving(true);
      try {
        const gender = genderOf(likes);
        await api.addPlayer(
          {
            name,
            selfRating: level >= 7 ? 'A' : level >= 4 ? 'B' : 'C',
            level,
            ...(gender ? { gender } : {}),
            preferences: preferencesOf(likes),
            ...(notes.trim() ? { notes: notes.trim() } : {}),
            junior,
          },
          here && checkIn,
        );
        notify(`Added ${name.trim()}${here && checkIn ? ' and checked them in' : ''}`, 'good');
        onClose();
      } finally {
        setSaving(false);
      }
    });
  };

  return (
    <Modal
      wide
      onClose={onClose}
      title="Add a player"
      footer={
        <>
          <span className="grow" />
          <button type="button" className="btn ghost big" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary big" disabled={saving} onClick={add}>
            Add player
          </button>
        </>
      }
    >
      <p>Grades you set here count as confirmed.</p>
      <label className="field">
        <span>Name</span>
        <input
          className="input large"
          value={name}
          autoFocus
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
          placeholder="First and last name"
        />
        {tried && !name.trim() && <span className="field-error">Add their name</span>}
      </label>
      <div className="likes">
        <PickOne
          label="Grade"
          columns={3}
          error={tried && level === undefined && 'Pick a grade'}
          options={GRADES.map((g) => ({ value: g.level, label: g.label }))}
          value={level}
          onChange={setLevel}
        />
        <LikesFields likes={likes} onChange={setLikes} you={false} />
        <label className="field">
          <span>Notes</span>
          <input className="input" value={notes} maxLength={200} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
        </label>
        <PickAny
          columns={2}
          items={[
            { key: 'junior', label: 'Junior: plays at junior sessions', on: junior, toggle: () => setJunior(!junior) },
            ...(here ? [{ key: 'in', label: 'Check them in for today too', on: checkIn, toggle: () => setCheckIn(!checkIn) }] : []),
          ]}
        />
      </div>
    </Modal>
  );
}
