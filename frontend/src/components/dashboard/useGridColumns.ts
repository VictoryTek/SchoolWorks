/**
 * How many columns fit the dashboard grid, from its real rendered width (reuses the
 * app's ResizeObserver width hook). Also hands back the element for the FLIP animation.
 *
 * The grid element must ALWAYS be rendered (skeletons go inside it while data loads):
 * the width is only measured once the element exists.
 */

import { useCallback, useState } from 'react';
import { useContainerWidth } from '@/hooks/useContainerWidth';
import { columnsForWidth } from './dashboardLayout';

export function useGridColumns() {
  const [measureRef, width] = useContainerWidth();
  const [element, setElement] = useState<HTMLElement | null>(null);

  const ref = useCallback(
    (node: HTMLElement | null) => {
      setElement(node);
      measureRef(node);
    },
    [measureRef],
  );

  // `measured` is false until the real width is known; until then `cols` is a placeholder of 1.
  return { ref, element, measured: width > 0, cols: width > 0 ? columnsForWidth(width) : 1 };
}
