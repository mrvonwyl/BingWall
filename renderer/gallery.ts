import type {
  ApplyReplyOutcome,
  ApplyRequest,
  BrowseMove,
  GalleryNavigation,
  GalleryOpening,
  RefreshOutcome,
  StripMeasurements,
  ThumbnailLoadWindow,
  WheelDelta,
  WheelStep,
} from "./gallery.models.js";
import { WHEEL_DELTA_MODE } from "./gallery.models.js";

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
    wheelAccumulator: 0,
    applyPending: false,
  };
}

// Moves the browsed image, clamped at both ends (no wrap). Browsing never applies a wallpaper.
export function browse(state: GalleryNavigation, move: BrowseMove): GalleryNavigation {
  const target = "by" in move ? state.browsedIndex + move.by : move.to;
  return { ...state, browsedIndex: clampIndex(state, target) };
}

// Pixels of wheel travel per browse step: one notch of a standard mouse wheel in Chromium.
const WHEEL_STEP_PX = 100;
// What a line and a page of wheel travel count as, in pixels, so a notch is one step in every
// deltaMode: a notch scrolls three lines (Chromium's 100/3 px a line) or one page.
const WHEEL_PX_PER_LINE = WHEEL_STEP_PX / 3;
const WHEEL_PX_PER_PAGE = WHEEL_STEP_PX;
const WHEEL_PX_PER_MODE: Readonly<Record<number, number>> = {
  [WHEEL_DELTA_MODE.pixel]: 1,
  [WHEEL_DELTA_MODE.line]: WHEEL_PX_PER_LINE,
  [WHEEL_DELTA_MODE.page]: WHEEL_PX_PER_PAGE,
};

// Turns a wheel event into browse steps, the same moves as ◀/▶. Never applies a wallpaper.
export function wheel(state: GalleryNavigation, { deltaX, deltaY, deltaMode }: WheelDelta): WheelStep {
  // The stronger axis wins, so a slightly diagonal swipe doesn't cancel itself out.
  const delta = (Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY) * (WHEEL_PX_PER_MODE[deltaMode] ?? 1);
  // A flip of direction drops what the other direction had built up.
  const carried = delta * state.wheelAccumulator < 0 ? 0 : state.wheelAccumulator;
  const travel = carried + delta;
  const steps = Math.trunc(travel / WHEEL_STEP_PX);
  // A step drops the leftover travel, so a notch that reports a little more than WHEEL_STEP_PX (display
  // scaling, more lines per notch) is still one image rather than now and then two.
  const leftover = steps === 0 ? travel : 0;
  const next = browse({ ...state, wheelAccumulator: leftover }, { by: steps });
  return { state: next, steps: next.browsedIndex - state.browsedIndex };
}

// A thumbnail click: browses to it and asks to apply it, unless it is already the applied image. While
// another apply is pending, the applied image is asked for too, so the last click ends on the desktop.
export function click(state: GalleryNavigation, index: number): ApplyRequest {
  const next = browse(state, { to: index });
  const date = next.dates[next.browsedIndex];
  const applyDate = date !== undefined && (next.browsedIndex !== next.appliedIndex || next.applyPending) ? date : null;
  return { state: applyDate === null ? next : { ...next, applyPending: true }, applyDate };
}

// Enter/Space on the gallery: asks to apply the browsed image, unless it is already the applied image.
export function activate(state: GalleryNavigation): ApplyRequest {
  return click(state, state.browsedIndex);
}

// The newest request is answered, so no apply is pending. Only a successful apply moves the applied
// marker. A failed or superseded one leaves it: the desktop still shows the previous wallpaper, and the
// browsed image stays where the user put it.
export function applyReplied(state: GalleryNavigation, outcome: ApplyReplyOutcome): GalleryNavigation {
  const answered = { ...state, applyPending: false };
  if (outcome.status !== "applied") {
    return answered;
  }
  return { ...answered, appliedIndex: indexOfDate(state.dates, outcome.currentDate) };
}

// The applied marker follows the reported wallpaper. The browsed image stays on its date, unless the
// refresh changed the wallpaper or that date left the gallery: then it moves as when the gallery opens.
// A pending apply stays pending: its reply is still to come.
export function refreshed(state: GalleryNavigation, outcome: RefreshOutcome): GalleryNavigation {
  const opened = { ...openNavigation(outcome), applyPending: state.applyPending };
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
