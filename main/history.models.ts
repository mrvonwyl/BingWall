import type { StoredImageMetadata } from './storage.models.js';

export type HistoryItem = {
  metadata: StoredImageMetadata;
  imagePath: string;
};

export type GetHistoryDeps = {
  dataFolder: string;
  readMetadata: (folder: string) => Promise<StoredImageMetadata[]>;
};

export type PruneOrphanedImagesDeps = {
  dataFolder: string;
  entries: StoredImageMetadata[];
  // File names never deleted even when no entry references them, e.g. the applied wallpaper's, which Explorer
  // may need to redraw.
  keepFileNames?: string[];
  // The `.jpg` file names in the folder.
  listImageFiles: (folder: string) => Promise<string[]>;
  deleteImage: (folder: string, fileName: string) => Promise<void>;
};
