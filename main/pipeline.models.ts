import type { FetchImpl, ImageResolution, Market, StoredImageMetadata } from './bing.models.js';
import type { ApplyOutcome } from './applier/applier.models.js';
import type { WallpaperState, WallpaperStateUpdate } from './state.models.js';

export type RunDailyUpdateDeps = {
  fetchImpl: FetchImpl;
  market: Market;
  // Re-download dates that are already stored, e.g. after switching market. The selected wallpaper is
  // then re-applied from its new file whatever the daily auto-refresh setting, and the new market's daily image
  // counts as handled.
  replaceExisting: boolean;
  // Null means UHD.
  resolutionOverride: ImageResolution | null;
  dataFolder: string;
  // Apply each new daily image once, the first time a refresh sees it.
  dailyAutoRefresh: boolean;
  // Keep every stored entry and image instead of trimming history to the newest MAX_RETAINED_ENTRIES.
  keepAllWallpapers: boolean;
  readMetadata: (folder: string) => Promise<StoredImageMetadata[]>;
  writeMetadata: (folder: string, entries: StoredImageMetadata[]) => Promise<void>;
  // Resolves with the saved image's path.
  saveImage: (folder: string, fileName: string, data: ArrayBuffer) => Promise<string>;
  // The applier host's `apply`: resolves with the outcome, never rejects for an apply failure.
  setWallpaper: (imagePath: string) => Promise<ApplyOutcome>;
  // The `.jpg` file names in the data folder.
  listImageFiles: (folder: string) => Promise<string[]>;
  deleteImage: (folder: string, fileName: string) => Promise<void>;
  // Renames an image in the data folder; rejects with the file system's error code, e.g. ENOENT or EBUSY.
  renameImage: (folder: string, fromFileName: string, toFileName: string) => Promise<void>;
  readState: (folder: string) => Promise<WallpaperState | null>;
  // Merges the update into the saved wallpaper state.
  writeState: (folder: string, update: WallpaperStateUpdate) => Promise<void>;
  // Aborted when a newer refresh replaces this one.
  signal?: AbortSignal;
};

export type RunDailyUpdateResult = {
  imagePath: string;
  metadata: StoredImageMetadata;
  wallpaperChanged: boolean;
  // Dates whose download failed while the refresh as a whole went ahead; they are not in history.
  failedDates: string[];
};

// One image of a refresh: either already stored, or being downloaded.
export type ImageJob = {
  metadata: StoredImageMetadata;
  downloaded: boolean;
  // Downloaded over a stored image of the same date that turned out to be a different one.
  replacedStored: boolean;
  // Resolves with the image's path once it is on disk.
  landed: Promise<string>;
};

// What a refresh applies. `marksDailyHandled` is set when the target is a new daily image: its date becomes the
// last handled daily date once it is applied (or superseded), as long as the saved marker is still `replacing`,
// the one this refresh found.
export type TargetChoice = {
  target: ImageJob | undefined;
  marksDailyHandled?: { replacing: string | undefined };
};
