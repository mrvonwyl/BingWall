import { resolveImagePath } from './storage.js';
import type { SelectWallpaperDeps, SelectWallpaperResult } from './selectWallpaper.models.js';

// Applies a stored wallpaper. It never touches the settings or the daily auto-refresh marker, so a pick neither
// changes "Daily auto-refresh" nor uses up or resets the next daily image.
export async function selectWallpaper(date: string, deps: SelectWallpaperDeps): Promise<SelectWallpaperResult> {
  const entries = await deps.readMetadata(deps.dataFolder);
  const metadata = entries.find((entry) => entry.date === date);

  if (!metadata) {
    return null;
  }

  const imagePath = resolveImagePath(deps.dataFolder, metadata);
  const outcome = await deps.setWallpaper(imagePath);
  if (outcome.kind === 'superseded') {
    return { status: 'superseded' };
  }
  if (outcome.kind === 'error') {
    return { status: 'error', error: outcome };
  }
  // Only an applied wallpaper is remembered, so the saved selection always matches the desktop.
  await deps.writeState(deps.dataFolder, { selectedDate: date });

  return { status: 'applied', metadata, imagePath };
}
