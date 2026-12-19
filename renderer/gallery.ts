import type {
  ApplyOutcome,
  ApplyRequest,
  BrowseMove,
  GalleryNavigation,
  GalleryOpening,
  RefreshOutcome,
  StripMeasurements,
  ThumbnailLoadWindow,
} from "./gallery.models.js";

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

// The gallery as it opens: browsed to the applied wallpaper, or the newest image when that isn't in it.
export function openNavigation({ dates, currentDate }: GalleryOpening): GalleryNavigation {
  const appliedIndex = indexOfDate(dates, currentDate);
  return {
    dates,
    browsedIndex: appliedIndex >= 0 ? appliedIndex : dates.length - 1,
    appliedIndex,
  };
}

// Moves the browsed image, clamped at both ends (no wrap). Browsing never applies a wallpaper.
export function browse(state: GalleryNavigation, move: BrowseMove): GalleryNavigation {
  const target = "by" in move ? state.browsedIndex + move.by : move.to;
  return { ...state, browsedIndex: clampIndex(state, target) };
}

// A thumbnail click: browses to it and asks to apply it, unless it is already the applied image.
export function click(state: GalleryNavigation, index: number): ApplyRequest {
  const next = browse(state, { to: index });
  const date = next.dates[next.browsedIndex];
  const apply = date !== undefined && next.browsedIndex !== next.appliedIndex ? date : null;
  return { state: next, apply };
}

// Enter/Space on the gallery: asks to apply the browsed image, unless it is already the applied image.
export function activate(state: GalleryNavigation): ApplyRequest {
  return click(state, state.browsedIndex);
}

// Only a successful apply moves the applied marker. A failed or superseded one changes nothing: the
// desktop still shows the previous wallpaper, and the browsed image stays where the user put it.
export function applyReplied(state: GalleryNavigation, outcome: ApplyOutcome): GalleryNavigation {
  if (outcome.status !== "applied") {
    return state;
  }
  return { ...state, appliedIndex: indexOfDate(state.dates, outcome.currentDate) };
}

// The applied marker follows the reported wallpaper. The browsed image stays on its date, unless the
// refresh changed the wallpaper or that date left the gallery: then it moves as when the gallery opens.
export function refreshed(state: GalleryNavigation, outcome: RefreshOutcome): GalleryNavigation {
  const opened = openNavigation(outcome);
  const browsedIndex = indexOfDate(outcome.dates, state.dates[state.browsedIndex]);
  if (outcome.wallpaperChanged || browsedIndex < 0) {
    return { ...state, ...opened };
  }
  return { ...state, ...opened, browsedIndex };
}

function indexOfDate(dates: readonly string[], date: string | undefined): number {
  return date === undefined ? -1 : dates.indexOf(date);
}

// -1 for an empty gallery.
function clampIndex(state: GalleryNavigation, index: number): number {
  if (state.dates.length === 0) {
    return -1;
  }
  return Math.max(0, Math.min(state.dates.length - 1, index));
}
