import type { FetchImpl } from './bing.models.js';
import type { MacAppSwapper } from './macAppSwapper.models.js';

// Where BingWall stands on updating itself, the same on both OSes.
export type UpdateStatus =
  // Nothing known yet: no check has finished.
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
  // macOS fallback: BingWall can't replace its own app, or the release has no Mac `.zip`, so a newer release is
  // offered as a download from its release page.
  | { state: 'download-available'; version: string; url: string }
  // `manual`: a check the user started (or joined) failed. Background failures stay silent.
  | { state: 'check-failed'; reason: string; manual: boolean }
  // An unpackaged (dev) run: nothing is checked, and electron-updater is never called.
  | { state: 'unavailable' };

// A status offering an update the user can act on (see isOffer).
export type UpdateOffer = Extract<UpdateStatus, { state: 'ready-to-install' | 'update-available' | 'download-available' }>;

// `installAfter`: the user chose Update, so restart into the update once it has downloaded.
export type DownloadOptions = { installAfter: boolean };

// The part of electron-updater's autoUpdater that the updates module uses.
export type UpdaterLike = {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  on(event: 'checking-for-update', listener: () => void): unknown;
  on(event: 'update-available', listener: (info: { version: string }) => void): unknown;
  // Carries no version: the download belongs to the latest `update-available`.
  on(event: 'download-progress', listener: () => void): unknown;
  on(event: 'update-downloaded', listener: (info: { version: string }) => void): unknown;
  on(event: 'update-not-available', listener: () => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  // Not the notify variant: BingWall shows the update itself, with no OS notification.
  checkForUpdates(): Promise<unknown>;
  // Downloads the update the latest check found; used while autoDownload is off.
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
};

export type UpdatesDeps = {
  platform: NodeJS.Platform;
  // The running app's version, e.g. "1.2.1".
  currentVersion: string;
  // False for `npm run dev` / `npm start`, which report `unavailable`.
  isPackaged: boolean;
  // The Automatic updates setting at startup; later changes come through setAutoUpdate.
  autoUpdate: boolean;
  updater: UpdaterLike;
  // macOS: downloads, stages and swaps in a newer app. Never used on Windows.
  macAppSwapper: MacAppSwapper;
  fetchImpl: FetchImpl;
  openExternal: (url: string) => void;
  // Lets the window close instead of hiding to the tray, as the tray's Quit does.
  prepareToQuit: () => void;
  // Quits BingWall (macOS Restart to update, after the swap helper has started).
  quit: () => void;
  logError: (message: string, error?: unknown) => void;
};

// macOS: the latest GitHub release, newer than the running app.
export type LatestRelease = {
  version: string;
  // Its release page.
  url: string;
  // Its Mac app `.zip`, or null when the release has none.
  zipUrl: string | null;
};

// `manual`: started by the user rather than at startup or by the hourly timer.
export type CheckOptions = { manual: boolean };

export type Updates = {
  status: () => UpdateStatus;
  // A check started while one is running waits for that one; resolves with the resulting status.
  check: (options: CheckOptions) => Promise<UpdateStatus>;
  // Acts on the offered update: restarts into a downloaded one, downloads an available one and then
  // restarts into it, or (macOS fallback) opens the latest offered release page.
  install: () => void;
  // Called as BingWall quits. macOS: with Automatic updates on, swaps in a downloaded update without
  // reopening, as electron-updater's autoInstallOnAppQuit does on Windows.
  appWillQuit: () => void;
  // macOS: the Mac is shutting down or logging out. A swap helper could be killed midway then, leaving no
  // app, so quitting from here on swaps nothing; the update downloads again after the next start.
  systemWillShutDown: () => void;
  // Follows the Automatic updates setting. Switching on downloads an offered update; switching off keeps
  // a downloaded one offered but no longer installs it on quit.
  setAutoUpdate: (enabled: boolean) => void;
  // Called with each new status; returns an unsubscribe function.
  onChange: (listener: (status: UpdateStatus) => void) => () => void;
};
