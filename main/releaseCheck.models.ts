import type { FetchImpl } from './bing.models.js';

// A release newer than the running app, offered as a download where the app can't update itself (macOS).
export type AvailableUpdate = { version: string; url: string };

export type ReleaseCheckDeps = {
  currentVersion: string;
  fetchImpl: FetchImpl;
  logError: (message: string, error?: unknown) => void;
};
