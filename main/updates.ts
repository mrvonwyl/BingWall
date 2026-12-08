import type { CheckOptions, Updates, UpdatesDeps, UpdateStatus } from './updates.models.js';

const LATEST_RELEASE_URL = 'https://api.github.com/repos/mrvonwyl/BingWall/releases/latest';
const VERSION_PATTERN = /^v?(\d+)\.(\d+)\.(\d+)$/;

// Owns the update status for both OSes. The only place that talks to electron-updater (Windows) or
// checks GitHub's latest release (macOS, which can't update an unsigned app).
export function createUpdates(deps: UpdatesDeps): Updates {
  const { platform, isPackaged, updater, openExternal, prepareToQuit, logError } = deps;
  const isMac = platform === 'darwin';
  // Unpackaged (dev) runs on Windows never touch electron-updater, so they can't download or install anything.
  const isAvailable = isMac || isPackaged;

  let status: UpdateStatus = isAvailable ? { state: 'idle' } : { state: 'unavailable' };
  const listeners = new Set<(status: UpdateStatus) => void>();
  let running: Promise<UpdateStatus> | null = null;

  function setStatus(next: UpdateStatus): void {
    if (JSON.stringify(next) === JSON.stringify(status)) {
      return;
    }
    // A downloaded update stays ready until it's installed: later checks only replace it with a newer download.
    if (status.state === 'ready-to-install' && next.state !== 'ready-to-install') {
      return;
    }
    status = next;
    for (const listener of listeners) {
      listener(status);
    }
  }

  // electron-updater emits a failed check's error and also rejects with it: report it once.
  let lastReported: unknown;

  function reportFailure(error: unknown): void {
    if (error === lastReported) {
      return;
    }
    lastReported = error;
    logError('BingWall: update check failed', error);
    setStatus({ state: 'check-failed', reason: describeError(error) });
  }

  if (!isMac && isAvailable) {
    // Download a newer version in the background, and install it on quit if the user never restarts to update.
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = true;
    // The version `update-available` announced, which `download-progress` doesn't repeat.
    let downloadingVersion = '';
    updater.on('checking-for-update', () => setStatus({ state: 'checking' }));
    updater.on('update-available', ({ version }) => {
      downloadingVersion = version;
      setStatus({ state: 'downloading', version });
    });
    updater.on('download-progress', () => setStatus({ state: 'downloading', version: downloadingVersion }));
    updater.on('update-downloaded', ({ version }) => setStatus({ state: 'ready-to-install', version }));
    updater.on('update-not-available', () => setStatus({ state: 'up-to-date' }));
    updater.on('error', reportFailure);
  }

  function check(_options: CheckOptions): Promise<UpdateStatus> {
    if (!isAvailable) {
      return Promise.resolve(status);
    }
    running ??= runCheck().finally(() => {
      running = null;
    });
    return running;
  }

  async function runCheck(): Promise<UpdateStatus> {
    setStatus({ state: 'checking' });
    if (isMac) {
      setStatus(await checkLatestRelease(deps));
      return status;
    }
    try {
      // Resolves once the check is done; a newer version then downloads in the background.
      await updater.checkForUpdates();
    } catch (error) {
      reportFailure(error);
    }
    return status;
  }

  function install(): void {
    if (isMac) {
      if (status.state === 'download-available') {
        openExternal(status.url);
      }
      return;
    }
    // quitAndInstall only works once electron-updater has downloaded the update.
    if (status.state !== 'ready-to-install') {
      return;
    }
    // Through the same quitting path as the tray's Quit, so the window closes instead of hiding to the tray.
    prepareToQuit();
    updater.quitAndInstall(true, true);
  }

  return {
    status: () => status,
    check,
    install,
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

// macOS: is the latest GitHub release newer than the running app? Any failure is logged and reported;
// the next hourly check tries again.
async function checkLatestRelease({ currentVersion, fetchImpl, logError }: UpdatesDeps): Promise<UpdateStatus> {
  try {
    const response = await fetchImpl(LATEST_RELEASE_URL);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const release = (await response.json()) as Record<string, unknown>;
    const latest = typeof release.tag_name === 'string' ? parseVersion(release.tag_name) : null;
    const current = parseVersion(currentVersion);
    if (!latest || !current || typeof release.html_url !== 'string') {
      throw new Error(`unexpected release ${JSON.stringify(release.tag_name)} for app version ${currentVersion}`);
    }
    return isNewer(latest, current)
      ? { state: 'download-available', version: latest.join('.'), url: release.html_url }
      : { state: 'up-to-date' };
  } catch (error) {
    logError('BingWall: release check failed', error);
    return { state: 'check-failed', reason: describeError(error) };
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function parseVersion(text: string): number[] | null {
  const match = VERSION_PATTERN.exec(text);
  return match ? match.slice(1).map(Number) : null;
}

function isNewer(candidate: number[], current: number[]): boolean {
  for (let part = 0; part < candidate.length; part++) {
    if (candidate[part] !== current[part]) {
      return candidate[part] > current[part];
    }
  }
  return false;
}
