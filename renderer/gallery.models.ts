// Widths and positions are in CSS pixels, measured along the strip from its left edge.
export type StripMeasurements = {
  viewportWidth: number;
  stripWidth: number;
  // Centre of the selected thumbnail; undefined when nothing is selected.
  activeCenter: number | undefined;
};

export type ThumbnailLoadWindow = {
  itemCount: number;
  // Index of the selected thumbnail; -1 when nothing is selected.
  selectedIndex: number;
  // How many thumbnails on each side of the selection get their image.
  radius: number;
};

// Where the gallery stands. The browsed image is where the strip is centred and what the window
// previews; the applied image is what's on the desktop, as main last reported it. Moving through the
// gallery changes only the browsed one. Transitions return a new state and carry every other field
// along unchanged.
export type GalleryNavigation = {
  // The gallery's image dates (YYYY-MM-DD), oldest first, as the strip shows them.
  dates: readonly string[];
  // -1 when the gallery is empty.
  browsedIndex: number;
  // -1 when the applied wallpaper isn't in the gallery (or nothing is applied).
  appliedIndex: number;
  // Wheel travel in pixels (negative is older) not yet turned into a browse step.
  wheelAccumulator: number;
  // An apply request is out and main hasn't answered the newest one yet, so the desktop may still change
  // away from the applied image.
  applyPending: boolean;
};

export type GalleryOpening = {
  dates: readonly string[];
  // Date of the wallpaper on the desktop; undefined when there is none.
  currentDate: string | undefined;
};

// A browse move: a number of images (negative is older, positive newer) or straight to an index.
export type BrowseMove = { by: number } | { to: number };

// The units of a wheel event's deltas: WheelEvent.deltaMode's values (the DOM's DOM_DELTA_PIXEL, _LINE and
// _PAGE), spelt out here because the gallery module doesn't depend on the DOM.
export const WHEEL_DELTA_MODE = { pixel: 0, line: 1, page: 2 } as const;

// A wheel event's deltas, as the DOM reports them. Positive is down/right (newer images).
export type WheelDelta = {
  deltaX: number;
  deltaY: number;
  // One of WHEEL_DELTA_MODE; any other value counts as pixels.
  deltaMode: number;
};

// The result of a wheel event: the new state, and how many images it browsed (negative is older).
export type WheelStep = {
  state: GalleryNavigation;
  steps: number;
};

// The result of a click or Enter/Space: the new state, and the date to ask main to apply, or null
// when there's nothing to apply (the image is already applied with no other apply pending, or the gallery
// is empty).
export type ApplyRequest = {
  state: GalleryNavigation;
  applyDate: string | null;
};

// Main's reply to the newest apply request (older replies are dropped before they get here).
export type ApplyReplyOutcome =
  // `currentDate`: the wallpaper now on the desktop, as main reports it.
  | { status: "applied"; currentDate: string | undefined }
  | { status: "error" }
  | { status: "superseded" };

// A successful refresh: the rebuilt gallery and the wallpaper main now reports.
export type RefreshOutcome = GalleryOpening & {
  // The refresh applied a wallpaper (main's `wallpaperChanged`).
  wallpaperChanged: boolean;
};
