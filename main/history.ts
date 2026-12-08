import { resolveImagePath, storedImageFileName } from './storage.js';
import type { GetHistoryDeps, HistoryItem, PruneOrphanedImagesDeps } from './history.models.js';

export async function getHistory(deps: GetHistoryDeps): Promise<HistoryItem[]> {
  const entries = await deps.readMetadata(deps.dataFolder);
  const sorted = [...entries].sort((a, b) => b.date.localeCompare(a.date));

  return sorted.map((metadata) => ({
    metadata,
    imagePath: resolveImagePath(deps.dataFolder, metadata),
  }));
}

export async function pruneOrphanedImages(deps: PruneOrphanedImagesDeps): Promise<string[]> {
  const retained = new Set([...deps.entries.map(storedImageFileName), ...(deps.keepFileNames ?? [])]);
  const files = await deps.listImageFiles(deps.dataFolder);
  const orphaned = files.filter((file) => !retained.has(file));

  for (const file of orphaned) {
    await deps.deleteImage(deps.dataFolder, file);
  }

  return orphaned;
}
