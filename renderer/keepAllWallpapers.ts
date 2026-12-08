import type { KeepAllWallpapersChange } from "./keepAllWallpapers.models.js";

// How many images history keeps with "Keep all wallpapers" off: main's MAX_RETAINED_ENTRIES.
const ROLLING_HISTORY_SIZE = 8;

// Switching "Keep all wallpapers" off deletes every image beyond the newest 8 (bar the current wallpaper),
// so it is confirmed first whenever there are more than 8. Switching it on deletes nothing.
export function needsTrimConfirmation({ keepAllWallpapers, storedCount }: KeepAllWallpapersChange): boolean {
  return !keepAllWallpapers && storedCount > ROLLING_HISTORY_SIZE;
}
