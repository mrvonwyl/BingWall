import type { FetchImpl } from './bing.models.js';

// Where BingWall stands on updating itself, the same on both OSes.
export type UpdateStatus =
  // Nothing known yet: no check has finished.
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'up-to-date' }
  // Windows: a newer version is downloading in the background.
  | { state: 'downloading'; version: string }
  // Windows: a newer version has downloaded and installs on restart.
  | { state: 'ready-to-install'; version: string }
  // macOS: the unsigned app can't update itself, so a newer release is offered as a download from its release page.
  | { state: 'download-available'; version: string; url: string }
  // `manual`: a check the user started (or joined) failed. Background failures stay silent.
  | { state: 'check-failed'; reason: string; manual: boolean }
  // An unpackaged (dev) run: nothing is checked, and electron-updater is never called.
  | { state: 'unavailable' };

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
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
};

export type UpdatesDeps = {
  platform: NodeJS.Platform;
  // The running app's version, e.g. "1.2.1".
  currentVersion: string;
  // False for `npm run dev` / `npm start`, which report `unavailable`.
  isPackaged: boolean;
  updater: UpdaterLike;
  fetchImpl: FetchImpl;
  openExternal: (url: string) => void;
  // Lets the window close instead of hiding to the tray, as the tray's Quit does.
  prepareToQuit: () => void;
  logError: (message: string, error?: unknown) => void;
};

// `manual`: started by the user rather than at startup or by the hourly timer.
export type CheckOptions = { manual: boolean };

export type Updates = {
  status: () => UpdateStatus;
  // A check started while one is running waits for that one; resolves with the resulting status.
  check: (options: CheckOptions) => Promise<UpdateStatus>;
  // Windows: restart and install the downloaded update. macOS: open the latest offered release page.
  install: () => void;
  // Called with each new status; returns an unsubscribe function.
  onChange: (listener: (status: UpdateStatus) => void) => () => void;
};
