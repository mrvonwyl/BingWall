import path from 'node:path';
import { buildImageFileName, resolveImagePath } from './storage.js';
import type { DownloadWallpaperDeps, DownloadWallpaperResult } from './download.models.js';
import type { StoredImageMetadata } from './storage.models.js';

// The copy is named like a stored image of today's scheme, even when the stored file still has a legacy name.
export async function downloadWallpaper(
  metadata: StoredImageMetadata,
  deps: DownloadWallpaperDeps,
): Promise<DownloadWallpaperResult> {
  const destinationPath = path.join(deps.downloadsFolder, buildImageFileName(metadata));
  await deps.copyFile(resolveImagePath(deps.dataFolder, metadata), destinationPath);
  return { destinationPath };
}
