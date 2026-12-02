import type { StripMeasurements } from "./gallery.models.js";

// The strip's translateX: centres the selected thumbnail in the viewport, clamped at both
// ends so the strip never leaves empty space beside it.
export function stripOffset({ viewportWidth, stripWidth, activeCenter }: StripMeasurements): number {
  if (stripWidth <= viewportWidth || activeCenter === undefined) {
    return (viewportWidth - stripWidth) / 2;
  }

  return Math.min(0, Math.max(viewportWidth - stripWidth, viewportWidth / 2 - activeCenter));
}
