export type WallpaperState = {
  // The date of the wallpaper last applied, by a selection or a refresh.
  selectedDate?: string;
  // The date of the newest daily image the daily auto-refresh rule has already handled: applied it, or skipped it
  // with the setting off or on a market switch. A newer daily image is applied once, with the setting on.
  lastHandledDailyDate?: string;
};

// The values to change; the ones left out keep what is saved.
export type WallpaperStateUpdate = Partial<WallpaperState>;
