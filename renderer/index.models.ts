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
  // Updates download in the background and install on restart or quit. Off, an update is only offered.
  autoUpdate: boolean;
};

export type RefreshResultPayload =
  // `wallpaperChanged`: the refresh applied a wallpaper. `warning` is set when the refresh went ahead but
  // some images failed to download.
  | { ok: true; current: CurrentWallpaperPayload; wallpaperChanged: boolean; warning?: string }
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

// Where BingWall stands on updating itself, the same on both OSes (main's UpdateStatus).
export type UpdateStatus =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'up-to-date' }
  // A newer version is known but not downloaded, because Automatic updates is off. Install downloads it,
  // then restarts into it.
  | { state: 'update-available'; version: string }
  // A newer version is downloading: in the background, or because the user chose to update.
  | { state: 'downloading'; version: string }
  // A newer version has downloaded and installs on restart (and on quit, while Automatic updates is on).
  | { state: 'ready-to-install'; version: string }
  // macOS fallback, when BingWall can't replace its own app or the release has no Mac .zip: a newer release
  // can be downloaded from its release page.
  | { state: 'download-available'; version: string; url: string }
  // `manual`: a check the user started (or joined) failed. Background failures stay silent.
  | { state: 'check-failed'; reason: string; manual: boolean }
  // An unpackaged (dev) run: nothing is checked or installed.
  | { state: 'unavailable' };

// Reply to get-update-info: the running app's version (e.g. "1.2.1") and the current update status.
export type UpdateInfo = {
  appVersion: string;
  status: UpdateStatus;
};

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
  getUpdateInfo: () => Promise<UpdateInfo>;
  // Checks now (or waits for the check already running) and resolves with the resulting status.
  checkForUpdates: () => Promise<UpdateStatus>;
  // Called with each new update status, as main pushes it.
  onUpdateStatus: (callback: (status: UpdateStatus) => void) => void;
  // Restarts into a downloaded update, downloads an available one and then restarts into it, or
  // (macOS) opens the latest release's page.
  installUpdate: () => Promise<void>;
  // process.platform of the app, for platform-specific hints.
  platform: string;
};

declare global {
  interface Window {
    bingwall: BingWallAPI;
  }
}
