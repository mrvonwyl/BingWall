import type { ImageResolution, Market } from './bing.models.js';

// The engines the location and credit links can search with.
export const SEARCH_ENGINES = ['google', 'bing', 'duckduckgo', 'ecosia', 'brave'] as const;

export type SearchEngine = (typeof SEARCH_ENGINES)[number];

export type Settings = {
  dailyAutoRefresh: boolean;
  resolutionOverride: ImageResolution | null;
  market: Market;
  startMinimized: boolean;
  searchEngine: SearchEngine;
  // Refreshes keep every stored image instead of trimming history to the newest 8.
  keepAllWallpapers: boolean;
  // Updates download in the background and install on restart or quit. Off, an update is only offered.
  autoUpdate: boolean;
};

// The settings as they were before an update and as it wrote them.
export type SettingsUpdate = {
  previous: Settings;
  next: Settings;
};

// A refresh a settings change starts: a market switch replaces the stored images, an ordinary one doesn't.
export type SettingsRefresh = {
  replaceExisting: boolean;
};

// Returns the settings to write, or null to leave them as they are.
export type SettingsUpdater = (current: Settings) => Settings | null;

export const DEFAULT_SETTINGS: Settings = {
  dailyAutoRefresh: true,
  resolutionOverride: null,
  market: 'de-DE',
  startMinimized: true,
  searchEngine: 'google',
  keepAllWallpapers: false,
  autoUpdate: true,
};
