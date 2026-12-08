export type StoredImageMetadata = {
  date: string;
  title: string;
  description: string;
  copyright: string;
  copyrightlink: string;
};

export type CurrentWallpaperPayload = {
  metadata: StoredImageMetadata;
  imageUrl: string;
} | null;

export type HistoryItemPayload = {
  metadata: StoredImageMetadata;
  imageUrl: string;
};

export type ImageResolution = '1024x768' | '1280x720' | '1366x768' | '1920x1080' | '1920x1200' | 'UHD';

export type Market = 'en-US' | 'en-GB' | 'de-DE' | 'ja-JP';

export type SearchEngine = 'google' | 'bing' | 'duckduckgo' | 'ecosia' | 'brave';

export type Settings = {
  dailyAutoRefresh: boolean;
  resolutionOverride: ImageResolution | null;
  market: Market;
  startMinimized: boolean;
  // What the location and credit links search with.
  searchEngine: SearchEngine;
  // Refreshes keep every stored image instead of trimming history to the newest 8.
  keepAllWallpapers: boolean;
};

export type RefreshResultPayload =
  // `warning` is set when the refresh went ahead but some images failed to download.
  | { ok: true; current: CurrentWallpaperPayload; warning?: string }
  | { ok: false; error: string }
  // A newer refresh replaced this one and reports its own result; this one changes nothing.
  | { superseded: true };

// Reply to select-wallpaper (null when the date isn't in history). A superseded request was replaced
// by a newer one and changes nothing; an error leaves the previous wallpaper and selection in place.
// `updatedSettings` is set when applying an older image turned daily auto-refresh off.
export type SelectWallpaperReply =
  | { status: 'applied'; current: CurrentWallpaperPayload; updatedSettings: Settings | null }
  | { status: 'superseded' }
  | { status: 'error'; error: string; message: string }
  | null;

export type BingWallAPI = {
  getCurrentWallpaper: () => Promise<CurrentWallpaperPayload>;
  getHistory: () => Promise<HistoryItemPayload[]>;
  selectWallpaper: (date: string) => Promise<SelectWallpaperReply>;
  getSettings: () => Promise<Settings>;
  // Takes only the changed fields and resolves with the settings as saved.
  updateSettings: (change: Partial<Settings>) => Promise<Settings>;
  // Whether the OS starts BingWall at login; set resolves with the state as the OS now reports it.
  getLaunchOnLogin: () => Promise<boolean>;
  setLaunchOnLogin: (enabled: boolean) => Promise<boolean>;
  refresh: () => Promise<RefreshResultPayload>;
  onRefreshResult: (callback: (result: RefreshResultPayload) => void) => void;
  // The OS regional format locale (e.g. de-CH), which dates are formatted with.
  getSystemLocale: () => Promise<string>;
  getDataFolder: () => Promise<string>;
  // Opens the data folder in Finder / Explorer.
  openDataFolder: () => Promise<void>;
  chooseDataFolder: () => Promise<string | null>;
  relocateDataFolder: (newFolder: string) => Promise<string>;
  downloadWallpaper: (date: string) => Promise<string | null>;
  // process.platform of the app, for platform-specific hints.
  platform: string;
};

declare global {
  interface Window {
    bingwall: BingWallAPI;
  }
}
