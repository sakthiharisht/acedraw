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
}: {
  player: StoredPlayer | undefined;
  selected?: boolean;
  warn?: 'red' | 'amber' | undefined;
  onClick?: () => void;
}) {
  if (!player) return <span className="chip muted">Unknown</span>;
  return (
    <button
      type="button"
      className={`chip ${selected ? 'selected' : ''} ${warn ? `warn-${warn}` : ''}`}
      onClick={onClick}
      aria-pressed={selected}
    >
      <span className="name">{player.name}</span>
      <Grade player={player} />
    </button>
  );
}
