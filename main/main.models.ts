import type { StoredImageMetadata } from './storage.models.js';

// The current wallpaper as the renderer gets it; null when there is none.
export type WallpaperPayload = { metadata: StoredImageMetadata; imageUrl: string } | null;

// Mirrors RefreshResultPayload in preload.models.cts and renderer/index.models.ts.
export type RefreshResult =
  | { ok: true; current: WallpaperPayload; wallpaperChanged: boolean; warning?: string }
  | { ok: false; error: string }
  | { superseded: true };
