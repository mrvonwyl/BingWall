import type { FetchImpl } from './bing.models.js';
import type { MacRelease } from './macAppSwapper.models.js';
import type { CheckOptions, DownloadOptions, LatestRelease, UpdateOffer, Updates, UpdatesDeps, UpdateStatus } from './updates.models.js';

const LATEST_RELEASE_URL = 'https://api.github.com/repos/mrvonwyl/BingWall/releases/latest';
const VERSION_PATTERN = /^v?(\d+)\.(\d+)\.(\d+)$/;

// Owns the update status for both OSes. The only place that talks to electron-updater (Windows) or
// checks GitHub's latest release and decides when the Mac app swapper acts (macOS).
export function createUpdates(deps: UpdatesDeps): Updates {
  const { platform, isPackaged, updater, macAppSwapper, openExternal, prepareToQuit, quit, logError } = deps;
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
  // macOS fallback: the release page of the latest offered download, kept after the status moves on so a
  // Download item built from the offer still opens it.
  let offeredUrl: string | null = null;
  // The user chose Update on an available update: restart into it as soon as it has downloaded.
  let installWhenDownloaded = false;
  // macOS: the newer release the latest check found that BingWall can update itself to.
  let offeredRelease: MacRelease | null = null;
  // macOS: the running download and unpacking of offeredRelease, if any.
  let staging: Promise<void> | null = null;
  // macOS: the swap helper is starting or has started, so quitting mustn't start a second one.
  let swapStarted = false;
  // macOS: the Mac is shutting down or logging out, which could kill a swap helper midway: no swap on quit.
  let systemShuttingDown = false;

  function setStatus(next: UpdateStatus): void {
    if (JSON.stringify(next) === JSON.stringify(status)) {
      return;
    }
    // A downloaded update stays ready until it's installed: later checks only replace it with a newer download.
    if (status.state === 'ready-to-install' && next.state !== 'ready-to-install') {
      return;
    }
    // An offered update stays until a check succeeds: background checks show neither checking nor their failure over it.
    if (isOffer(status) && !runningIsManual && (next.state === 'checking' || next.state === 'check-failed')) {
      return;
    }
    publish(next);
  }

  // Sets the status without setStatus's guards, for the one failure that withdraws a downloaded update.
  function publish(next: UpdateStatus): void {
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
    updater.on('update-downloaded', ({ version }) => downloaded(version));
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
    // macOS: a check during a download waits for it rather than starting a second one.
    if (staging) {
      await staging;
      return status;
    }
    setStatus({ state: 'checking' });
    try {
      if (isMac) {
        await checkMac();
      } else {
        // Resolves once the check is done; a newer version then downloads in the background.
        await updater.checkForUpdates();
      }
    } catch (error) {
      reportFailure(error);
    }
    return status;
  }

  // macOS: offers a newer release as BingWall can install it: downloaded in the background with Automatic
  // updates on, offered for Update with it off, or as its release page when BingWall can't replace itself.
  async function checkMac(): Promise<void> {
    const latest = await checkLatestRelease(deps.currentVersion, deps.fetchImpl);
    if (!latest) {
      setStatus({ state: 'up-to-date' });
      return;
    }
    // A downloaded update stays ready until it's installed; a newer release comes after that.
    if (status.state === 'ready-to-install') {
      return;
    }
    if (!latest.zipUrl || !(await macAppSwapper.canReplaceApp())) {
      setStatus({ state: 'download-available', version: latest.version, url: latest.url });
      return;
    }
    offeredRelease = { version: latest.version, zipUrl: latest.zipUrl };
    if (autoUpdate) {
      await stageOffered({ installAfter: false });
    } else {
      setStatus({ state: 'update-available', version: latest.version });
    }
  }

  // macOS: downloads and unpacks offeredRelease, then offers it ready to install. A failure is reported like
  // a failed check, and the next check tries again.
  function stageOffered({ installAfter }: DownloadOptions): Promise<void> {
    const release = offeredRelease!;
    startDownload(release.version, { installAfter });
    staging = macAppSwapper
      .stage(release)
      .then(() => downloaded(release.version), reportFailure)
      .finally(() => {
        staging = null;
      });
    return staging;
  }

  // Shows a download starting, and whether to restart into it once it has downloaded.
  function startDownload(version: string, { installAfter }: DownloadOptions): void {
    installWhenDownloaded = installAfter;
    setStatus({ state: 'downloading', version });
  }

  // Offers a downloaded update, restarting into it right away if the user chose Update.
  function downloaded(version: string): void {
    setStatus({ state: 'ready-to-install', version });
    if (installWhenDownloaded) {
      installWhenDownloaded = false;
      restartToInstall();
    }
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
    // macOS fallback: the offer may have been replaced by a manual check's status since; its page still opens.
    if (isMac && offeredUrl) {
      openExternal(offeredUrl);
    }
  }

  // Only once the update has downloaded: quitAndInstall and the swap need the downloaded files.
  function restartToInstall(): void {
    if (isMac) {
      if (swapStarted) {
        return;
      }
      swapStarted = true;
      macAppSwapper.swapOnExit({ relaunch: true }).then(
        () => {
          prepareToQuit();
          quit();
        },
        (error: unknown) => {
          // Quitting now would leave BingWall closed and not updated. The next check downloads the update again.
          swapStarted = false;
          logError('BingWall: could not start the update helper', error);
          publish({ state: 'check-failed', reason: `could not restart to update: ${describeError(error)}`, manual: true });
        },
      );
      return;
    }
    // Through the same quitting path as the tray's Quit, so the window closes instead of hiding to the tray.
    prepareToQuit();
    updater.quitAndInstall(true, true);
  }

  // macOS: install a downloaded update on quit, as electron-updater's autoInstallOnAppQuit does on Windows.
  function appWillQuit(): void {
    if (!isMac || swapStarted || systemShuttingDown || !autoUpdate || status.state !== 'ready-to-install') {
      return;
    }
    swapStarted = true;
    macAppSwapper.swapOnExit({ relaunch: false }).catch((error: unknown) => logError('BingWall: could not start the update helper', error));
  }

  // Downloads the update an `update-available` status offers. A failure is reported like a failed check,
  // and the next check offers the update again.
  function downloadOffered({ installAfter }: DownloadOptions): void {
    if (status.state !== 'update-available') {
      return;
    }
    if (isMac) {
      void stageOffered({ installAfter });
      return;
    }
    startDownload(status.version, { installAfter });
    updater.downloadUpdate().catch(reportFailure);
  }

  function setAutoUpdate(enabled: boolean): void {
    autoUpdate = enabled;
    // Unpackaged runs never download, swap or touch electron-updater.
    if (!isPackaged) {
      return;
    }
    if (!isMac) {
      updater.autoDownload = enabled;
      updater.autoInstallOnAppQuit = enabled;
    }
    if (enabled) {
      downloadOffered({ installAfter: false });
    }
  }

  return {
    status: () => status,
    check,
    install,
    appWillQuit,
    systemWillShutDown: () => {
      systemShuttingDown = true;
    },
    setAutoUpdate,
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

// A status offering an update the user can act on: restart into it, update to it, or download it.
export function isOffer(status: UpdateStatus): status is UpdateOffer {
  return status.state === 'ready-to-install' || status.state === 'update-available' || status.state === 'download-available';
}

// The name of the Mac app's `.zip` in a release, as package.json's `build.mac.artifactName` makes it. The one
// definition: install.sh and the Release workflow match the same name.
export function macZipName(version: string): string {
  return `BingWall-${version}-arm64.zip`;
}

// macOS: the latest GitHub release if it is newer than the running app, else null. Throws when GitHub can't
// be reached or answers with something unexpected.
async function checkLatestRelease(currentVersion: string, fetchImpl: FetchImpl): Promise<LatestRelease | null> {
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
  if (!isNewer(latest, current)) {
    return null;
  }
  const version = latest.join('.');
  return { version, url: release.html_url, zipUrl: findMacZip(release.assets, version) };
}

// The Mac app's `.zip` among a release's files, picked by the name the Mac build gives it.
function findMacZip(assets: unknown, version: string): string | null {
  if (!Array.isArray(assets)) {
    return null;
  }
  const name = macZipName(version);
  const asset = assets.find((candidate) => candidate?.name === name && typeof candidate.browser_download_url === 'string');
  return asset ? asset.browser_download_url : null;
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
