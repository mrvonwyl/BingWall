import type { FetchImpl } from './bing.models.js';
import type { CheckOptions, Updates, UpdatesDeps, UpdateStatus } from './updates.models.js';

const LATEST_RELEASE_URL = 'https://api.github.com/repos/mrvonwyl/BingWall/releases/latest';
const VERSION_PATTERN = /^v?(\d+)\.(\d+)\.(\d+)$/;

// Owns the update status for both OSes. The only place that talks to electron-updater (Windows) or
// checks GitHub's latest release (macOS, which can't update an unsigned app).
export function createUpdates(deps: UpdatesDeps): Updates {
  const { platform, isPackaged, updater, openExternal, prepareToQuit, logError } = deps;
  const isMac = platform === 'darwin';
  let autoUpdate = deps.autoUpdate;
  // Unpackaged (dev) runs never check: on Windows they never touch electron-updater, so they can't
  // download or install anything over the installed copy.
  let status: UpdateStatus = isPackaged ? { state: 'idle' } : { state: 'unavailable' };
  const listeners = new Set<(status: UpdateStatus) => void>();
  let running: Promise<UpdateStatus> | null = null;
  // Whether the user started the running check or joined it: only their checks' failures are shown.
  // False between checks, so an updater error outside a check stays silent too.
  let runningIsManual = false;
  // macOS: the release page of the latest offered download, kept after the status moves on so a
  // Download item built from the offer still opens it.
  let offeredUrl: string | null = null;
  // The user chose Update on an available update: restart into it as soon as it has downloaded.
  let installWhenDownloaded = false;

  function setStatus(next: UpdateStatus): void {
    if (JSON.stringify(next) === JSON.stringify(status)) {
      return;
    }
    // A downloaded update stays ready until it's installed: later checks only replace it with a newer download.
    if (status.state === 'ready-to-install' && next.state !== 'ready-to-install') {
      return;
    }
    // An offered update stays until a check succeeds: background checks show neither checking nor their failure over it.
    if ((status.state === 'download-available' || status.state === 'update-available') && !runningIsManual && (next.state === 'checking' || next.state === 'check-failed')) {
      return;
    }
    if (next.state === 'download-available') {
      offeredUrl = next.url;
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
    // A download the user started by choosing Update fails as visibly as a check they started.
    const manual = runningIsManual || installWhenDownloaded;
    installWhenDownloaded = false;
    setStatus({ state: 'check-failed', reason: describeError(error), manual });
  }

  if (!isMac && isPackaged) {
    // With Automatic updates on, download a newer version in the background, and install it on quit if
    // the user never restarts to update. Off, only offer it.
    updater.autoDownload = autoUpdate;
    updater.autoInstallOnAppQuit = autoUpdate;
    // The version `update-available` announced, which `download-progress` doesn't repeat.
    let downloadingVersion = '';
    updater.on('checking-for-update', () => setStatus({ state: 'checking' }));
    updater.on('update-available', ({ version }) => {
      downloadingVersion = version;
      setStatus({ state: autoUpdate || installWhenDownloaded ? 'downloading' : 'update-available', version });
    });
    updater.on('download-progress', () => setStatus({ state: 'downloading', version: downloadingVersion }));
    updater.on('update-downloaded', ({ version }) => {
      setStatus({ state: 'ready-to-install', version });
      if (installWhenDownloaded) {
        installWhenDownloaded = false;
        restartToInstall();
      }
    });
    updater.on('update-not-available', () => setStatus({ state: 'up-to-date' }));
    updater.on('error', reportFailure);
  }

  function check({ manual }: CheckOptions): Promise<UpdateStatus> {
    if (!isPackaged) {
      return Promise.resolve(status);
    }
    runningIsManual ||= manual;
    running ??= runCheck().finally(() => {
      running = null;
      runningIsManual = false;
    });
    return running;
  }

  async function runCheck(): Promise<UpdateStatus> {
    setStatus({ state: 'checking' });
    try {
      if (isMac) {
        setStatus(await checkLatestRelease(deps.currentVersion, deps.fetchImpl));
      } else {
        // Resolves once the check is done; a newer version then downloads in the background.
        await updater.checkForUpdates();
      }
    } catch (error) {
      reportFailure(error);
    }
    return status;
  }

  function install(): void {
    switch (status.state) {
      case 'ready-to-install':
        restartToInstall();
        return;
      case 'update-available':
        downloadOffered({ installAfter: true });
        return;
    }
    // macOS: the offer may have been replaced by a manual check's status since; its page still opens.
    if (isMac && offeredUrl) {
      openExternal(offeredUrl);
    }
  }

  // Only once the update has downloaded: quitAndInstall needs the downloaded file.
  function restartToInstall(): void {
    // Through the same quitting path as the tray's Quit, so the window closes instead of hiding to the tray.
    prepareToQuit();
    updater.quitAndInstall(true, true);
  }

  // Downloads the update an `update-available` status offers. A failure is reported like a failed check,
  // and the next check offers the update again.
  function downloadOffered({ installAfter }: { installAfter: boolean }): void {
    if (status.state !== 'update-available') {
      return;
    }
    installWhenDownloaded = installAfter;
    setStatus({ state: 'downloading', version: status.version });
    updater.downloadUpdate().catch(reportFailure);
  }

  function setAutoUpdate(enabled: boolean): void {
    autoUpdate = enabled;
    // macOS can't update itself yet, and unpackaged runs never touch electron-updater.
    if (isMac || !isPackaged) {
      return;
    }
    updater.autoDownload = enabled;
    updater.autoInstallOnAppQuit = enabled;
    if (enabled) {
      downloadOffered({ installAfter: false });
    }
  }

  return {
    status: () => status,
    check,
    install,
    setAutoUpdate,
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

// macOS: is the latest GitHub release newer than the running app? Throws when GitHub can't be reached
// or answers with something unexpected.
async function checkLatestRelease(currentVersion: string, fetchImpl: FetchImpl): Promise<UpdateStatus> {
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
