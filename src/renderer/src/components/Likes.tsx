import { useState } from 'react';
import type { DoublesFormat, GameStyle, Gender, PlayerPreferences } from '../../../engine/types';
import type { StoredPlayer } from '../../../shared/types';
import { api } from '../api';
import { PickAny, PickOne } from './Choice';
import { Modal } from './Modal';
import { attempt, notify } from './toast';

/** The games a player likes. Everything has a default, so all of it can be skipped. */
export interface Likes {
  gameStyle: GameStyle;
  playWithStronger: boolean;
  playWithWeaker: boolean;
  singles: boolean;
  doublesFormat: DoublesFormat;
  /** skip: rather not say. Left out: not asked yet. */
  gender?: Gender | 'skip';
}

export const DEFAULT_LIKES: Likes = { gameStyle: 'either', playWithStronger: true, playWithWeaker: true, singles: false, doublesFormat: 'any' };

export function likesOf(player: StoredPlayer): Likes {
  return { ...player.preferences, ...(player.gender ? { gender: player.gender } : {}) };
}

export const preferencesOf = ({ gameStyle, playWithStronger, playWithWeaker, singles, doublesFormat }: Likes): PlayerPreferences => ({
  gameStyle,
  playWithStronger,
  playWithWeaker,
  singles,
  doublesFormat,
});

/** null: rather not say. undefined: not answered, so nothing to change. */
export const genderOf = (likes: Likes): Gender | null | undefined => (likes.gender === 'skip' ? null : likes.gender);

/** The games someone likes in a few words: "relaxed games, mixed doubles". */
export function describeLikes(likes: Likes): string {
  const parts: string[] = [];
  if (likes.gameStyle !== 'either') parts.push(likes.gameStyle === 'social' ? 'relaxed games' : 'hard-fought games');
  if (!likes.playWithStronger) parts.push('not with stronger players');
  if (!likes.playWithWeaker) parts.push('not with newer players');
  if (likes.singles) parts.push('singles if a court is free');
  if (likes.doublesFormat !== 'any') parts.push(likes.doublesFormat === 'mixed' ? 'mixed doubles' : "men's or ladies' doubles");
  const text = parts.join(', ') || 'any games, happy to play anyone';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Which of the likes the assistant filled in, to mark for checking. */
export type LikeField = 'style' | 'happy' | 'mixed';

/**
 * The games a player likes: kind of games, who with, singles, mixed doubles
 * and gender. For a player at the check-in screen (you) or an organiser.
 */
export function LikesFields({
  likes,
  onChange,
  you,
  filled = new Set(),
  onEdit,
}: {
  likes: Likes;
  onChange: (likes: Likes) => void;
  you: boolean;
  filled?: ReadonlySet<LikeField>;
  /** Called with the part changed, so its "from what you said" mark can go. */
  onEdit?: (field: LikeField) => void;
}) {
  const set = (field: LikeField, change: Partial<Likes>) => {
    onChange({ ...likes, ...change });
    onEdit?.(field);
  };
  return (
    <div className="likes">
      <PickOne<GameStyle>
        label={you ? 'What kind of games do you enjoy?' : 'The games they enjoy'}
        filled={filled.has('style')}
        columns={3}
        options={[
          { value: 'competitive', label: 'Hard-fought' },
          { value: 'social', label: 'Relaxed' },
          { value: 'either', label: 'Either is fine' },
        ]}
        value={likes.gameStyle}
        onChange={(gameStyle) => gameStyle && set('style', { gameStyle })}
      />
      <PickAny
        label="Happy to play…"
        help={you ? 'Tick all that suit you.' : undefined}
        filled={filled.has('happy')}
        columns={3}
        items={[
          { key: 'stronger', label: 'With stronger players', on: likes.playWithStronger, toggle: () => set('happy', { playWithStronger: !likes.playWithStronger }) },
          { key: 'newer', label: 'With newer players', on: likes.playWithWeaker, toggle: () => set('happy', { playWithWeaker: !likes.playWithWeaker }) },
          { key: 'singles', label: 'Singles, if a court is free', on: likes.singles, toggle: () => set('happy', { singles: !likes.singles }) },
        ]}
      />
      <MixedFields likes={likes} onChange={onChange} you={you} filled={filled} onEdit={onEdit} />
    </div>
  );
}

/**
 * Mixed doubles and gender, which go together: the draw needs to know who's a
 * woman or a man to set up mixed, men's and ladies' doubles. Part of the games
 * someone likes, and asked on its own at the end of signing up.
 */
export function MixedFields({
  likes,
  onChange,
  you,
  filled = new Set(),
  onEdit,
}: {
  likes: Likes;
  onChange: (likes: Likes) => void;
  you: boolean;
  filled?: ReadonlySet<LikeField>;
  onEdit?: (field: LikeField) => void;
}) {
  const genderMissing = likes.doublesFormat !== 'any' && (likes.gender === undefined || likes.gender === 'skip');
  return (
    <>
      <PickOne<DoublesFormat>
        label="Mixed doubles?"
        filled={filled.has('mixed')}
        columns={3}
        options={[
          { value: 'mixed', label: 'Yes please' },
          { value: 'same-gender', label: 'No thanks' },
          { value: 'any', label: "Don't mind" },
        ]}
        value={likes.doublesFormat}
        onChange={(doublesFormat) => {
          if (!doublesFormat) return;
          onChange({ ...likes, doublesFormat });
          onEdit?.('mixed');
        }}
      />
      <PickOne<Gender | 'skip'>
        label="Gender"
        help="Only used to set up mixed, men's and ladies' doubles."
        columns={3}
        options={[
          { value: 'female', label: 'Woman' },
          { value: 'male', label: 'Man' },
          { value: 'skip', label: 'Rather not say' },
        ]}
        value={likes.gender}
        onChange={(gender) => onChange({ ...likes, gender })}
      />
      {genderMissing && (
        <div className="field-note">
          {likes.doublesFormat === 'mixed' ? 'Mixed' : "Men's or ladies'"} doubles needs woman or man. Without it, {you ? 'you' : 'they'} play any doubles.
        </div>
      )}
    </>
  );
}

/**
 * "The games you like", from the check-in screen: optional, and kept on the
 * player's profile for every session. Offered after signing up, and from
 * "Change for today".
 */
export function GamesYouLike({ player, onClose }: { player: StoredPlayer; onClose: () => void }) {
  const [likes, setLikes] = useState<Likes>(() => likesOf(player));
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const first = player.name.split(/\s+/)[0] ?? player.name;

  const save = () =>
    attempt(async () => {
      setSaving(true);
      try {
        const gender = genderOf(likes);
        await api.saveLikes(player.id, {
          preferences: preferencesOf(likes),
          ...(gender !== undefined && gender !== (player.gender ?? null) ? { gender } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
        });
        notify(`Thanks, ${first}. That's saved for every session.`, 'good');
        onClose();
      } finally {
        setSaving(false);
      }
    });

  return (
    <Modal
      wide
      onClose={onClose}
      head={<div className="eyebrow">Optional</div>}
      title="The games you like"
      footer={
        <>
          <button type="button" className="btn ghost big" onClick={onClose}>
            Not now
          </button>
          <span className="grow" />
          <button type="button" className="btn primary big" disabled={saving} onClick={() => void save()}>
            Save
          </button>
        </>
      }
    >
      <p>Skip anything you don't mind about. You can change it whenever you like.</p>
      <LikesFields likes={likes} onChange={setLikes} you />
      <label className="field">
        <span>Anything the organisers should know?</span>
        <textarea
          className="input"
          rows={2}
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={'Optional, e.g. "coming back after a knee op"'}
        />
      </label>
    </Modal>
  );
}
