import type { FetchImpl } from './bing.models.js';

export type ReleaseCheckDeps = {
  currentVersion: string;
  fetchImpl: FetchImpl;
  logError: (message: string, error?: unknown) => void;
};
