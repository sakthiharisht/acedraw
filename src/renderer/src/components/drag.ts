import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { CourtId, PlayerId } from '../../../engine/types';

/** Something the organiser can pick up: one player, or a whole match. */
export type DragItem = { kind: 'player'; id: PlayerId; label: string } | { kind: 'match'; courtId: CourtId; label: string };

/** Where it can land: on a player (elements with data-drop-player) or a court (data-drop-court). */
export type DropTarget = { kind: 'player'; id: PlayerId } | { kind: 'court'; id: CourtId };

export interface Dragging {
  item: DragItem;
  x: number;
  y: number;
  target: DropTarget | null;
}

const START_DISTANCE = 6;

/**
 * Drag and drop with mouse, pen or finger. A press that doesn't move is still
 * a tap, so tap-to-select keeps working; moving a few pixels starts a drag.
 * Escape cancels a drag.
 */
export function useDrag(canDrop: (item: DragItem, target: DropTarget) => boolean, onDrop: (item: DragItem, target: DropTarget) => void) {
  const press = useRef<{ item: DragItem; x: number; y: number; pointerId: number; started: boolean } | null>(null);
  const suppressClick = useRef(false);
  const handlers = useRef({ canDrop, onDrop });
  handlers.current = { canDrop, onDrop };
  const [dragging, setDragging] = useState<Dragging | null>(null);

  useEffect(() => {
    const targetAt = (x: number, y: number, item: DragItem): DropTarget | null => {
      const under = document.elementFromPoint(x, y);
      let target: DropTarget | null = null;
      if (item.kind === 'player') {
        const hit = under?.closest<HTMLElement>('[data-drop-player]');
        if (hit?.dataset.dropPlayer) target = { kind: 'player', id: hit.dataset.dropPlayer };
      } else {
        const hit = under?.closest<HTMLElement>('[data-drop-court]');
        if (hit?.dataset.dropCourt) target = { kind: 'court', id: hit.dataset.dropCourt };
      }
      return target && handlers.current.canDrop(item, target) ? target : null;
    };

    const move = (e: PointerEvent) => {
      const p = press.current;
      if (!p || e.pointerId !== p.pointerId) return;
      if (!p.started && Math.hypot(e.clientX - p.x, e.clientY - p.y) < START_DISTANCE) return;
      p.started = true;
      setDragging({ item: p.item, x: e.clientX, y: e.clientY, target: targetAt(e.clientX, e.clientY, p.item) });
    };

    const end = (e: PointerEvent, drop: boolean) => {
      const p = press.current;
      if (!p || e.pointerId !== p.pointerId) return;
      press.current = null;
      if (!p.started) return;
      // The click that follows a drag is not a tap.
      suppressClick.current = true;
      setTimeout(() => (suppressClick.current = false), 0);
      setDragging(null);
      const target = drop ? targetAt(e.clientX, e.clientY, p.item) : null;
      if (target) handlers.current.onDrop(p.item, target);
    };
    const up = (e: PointerEvent) => end(e, true);
    const cancel = (e: PointerEvent) => end(e, false);
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && press.current?.started) {
        press.current = null;
        setDragging(null);
      }
    };

    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key);
    };
  }, []);

  /** Spread onto anything that can be picked up. */
  const grab = (item: DragItem) => (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    press.current = { item, x: e.clientX, y: e.clientY, pointerId: e.pointerId, started: false };
  };

  /** Wraps a click handler so the click that ends a drag is ignored. */
  const tap = (fn: () => void) => () => {
    if (!suppressClick.current) fn();
  };

  return { dragging, grab, tap };
}
