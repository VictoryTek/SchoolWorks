/**
 * FLIP animation for the dashboard grid: when the layout changes, each card slides from
 * where it was to where it is now instead of jumping. Positions are measured relative to
 * the grid, so scrolling the page between renders doesn't matter. Skipped when the user
 * prefers reduced motion. Cards opt in with a `data-flip-id` attribute.
 *
 * Pass `null` as the grid until the grid's real width is known (otherwise the first
 * positions recorded are the stacked one-column placeholder layout and every card would
 * "fly in"). For a moment after the grid first becomes ready, changes only record
 * positions without animating: the page is still settling (e.g. the To-Do card reports
 * the rows it needs a frame after it mounts).
 */

import { useLayoutEffect, useRef } from 'react';

const DURATION_MS = 200;
const SETTLE_MS = 500;

export function useFlipAnimation(grid: HTMLElement | null, signature: string): void {
  const previous = useRef<Map<string, { x: number; y: number }>>(new Map());
  const settledAt = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (!grid) {
      previous.current = new Map();
      settledAt.current = null;
      return;
    }
    if (settledAt.current === null) settledAt.current = performance.now() + SETTLE_MS;

    const settling = performance.now() < settledAt.current;
    const reduceMotion =
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const gridRect = grid.getBoundingClientRect();
    const next = new Map<string, { x: number; y: number }>();

    grid.querySelectorAll<HTMLElement>('[data-flip-id]').forEach((el) => {
      const id = el.dataset.flipId;
      if (!id) return;
      const rect = el.getBoundingClientRect();
      const position = { x: rect.left - gridRect.left, y: rect.top - gridRect.top };
      next.set(id, position);

      const before = previous.current.get(id);
      if (
        !settling &&
        !reduceMotion &&
        before &&
        typeof el.animate === 'function' &&
        (before.x !== position.x || before.y !== position.y)
      ) {
        el.animate(
          [{ transform: `translate(${before.x - position.x}px, ${before.y - position.y}px)` }, { transform: 'none' }],
          { duration: DURATION_MS, easing: 'ease' },
        );
      }
    });

    previous.current = next;
  }, [grid, signature]);
}
