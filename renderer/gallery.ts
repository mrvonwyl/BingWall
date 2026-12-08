import type { StripMeasurements, ThumbnailLoadWindow } from "./gallery.models.js";

// The strip's translateX: centres the selected thumbnail in the viewport, clamped at both
// ends so the strip never leaves empty space beside it.
export function stripOffset({ viewportWidth, stripWidth, activeCenter }: StripMeasurements): number {
  if (stripWidth <= viewportWidth || activeCenter === undefined) {
    return (viewportWidth - stripWidth) / 2;
  }

  return Math.min(0, Math.max(viewportWidth - stripWidth, viewportWidth / 2 - activeCenter));
}

// The indices of the thumbnails that should have their image: the selection and `radius`
// thumbnails on each side of it.
export function thumbnailsToLoad({ itemCount, selectedIndex, radius }: ThumbnailLoadWindow): number[] {
  const first = Math.max(0, selectedIndex - radius);
  const last = Math.min(itemCount - 1, selectedIndex + radius);
  const indices: number[] = [];
  for (let index = first; index <= last; index++) {
    indices.push(index);
  }
  return indices;
}
