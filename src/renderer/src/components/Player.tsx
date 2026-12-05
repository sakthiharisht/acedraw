import type { PointerEventHandler } from 'react';
import type { StoredPlayer } from '../../../shared/types';
import { grade } from '../format';

export function Grade({ player }: { player: Pick<StoredPlayer, 'level' | 'provisional'> }) {
  const label = grade(player.level);
  return (
    <span
      className={`grade ${label[0]!.toLowerCase()} ${player.provisional ? 'provisional' : ''}`}
      title={player.provisional ? 'Self-rated, not yet confirmed by an organiser' : undefined}
    >
      {label}
    </span>
  );
}

export function PlayerChip({
  player,
  selected,
  warn,
  onClick,
  onPointerDown,
  lifted,
  dropOver,
}: {
  player: StoredPlayer | undefined;
  selected?: boolean;
  warn?: 'red' | 'amber' | undefined;
  onClick?: () => void;
  /** Makes the chip draggable, and a place to drop another player. */
  onPointerDown?: PointerEventHandler;
  /** This player is being dragged. */
  lifted?: boolean;
  /** Another player is being dragged over this one. */
  dropOver?: boolean;
}) {
  if (!player) return <span className="chip muted">Unknown</span>;
  const classes = ['chip', selected && 'selected', warn && `warn-${warn}`, onPointerDown && 'draggable', lifted && 'lifted', dropOver && 'drop-over'];
  return (
    <button
      type="button"
      className={classes.filter(Boolean).join(' ')}
      onClick={onClick}
      onPointerDown={onPointerDown}
      data-drop-player={onPointerDown ? player.id : undefined}
      aria-pressed={selected}
    >
      <span className="name">{player.name}</span>
      <Grade player={player} />
    </button>
  );
}
