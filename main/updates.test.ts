import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { createUpdates } from './updates.js';
import type { UpdatesDeps } from './updates.models.js';

const LATEST_URL = 'https://api.github.com/repos/mrvonwyl/BingWall/releases/latest';

function fetchReturning(body: unknown, status = 200) {
  return vi.fn(async (_url: string) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    arrayBuffer: async () => new ArrayBuffer(0),
  }));
}

// A release without a Mac `.zip`, as before the Mac build made one: macOS falls back to its release page.
const release = (tag: string) => ({ tag_name: tag, html_url: `https://github.com/mrvonwyl/BingWall/releases/tag/${tag}` });

const zipUrl = (tag: string) => `https://github.com/mrvonwyl/BingWall/releases/download/${tag}/BingWall-${tag.slice(1)}-arm64.zip`;

// A release with every file the Release workflow attaches, the Mac `.zip` among them.
const releaseWithZip = (tag: string) => {
  const version = tag.slice(1);
  const asset = (name: string) => ({ name, browser_download_url: `https://github.com/mrvonwyl/BingWall/releases/download/${tag}/${name}` });
  return {
    ...release(tag),
    assets: [
      asset(`BingWall-${version}-arm64.dmg`),
      asset(`BingWall-${version}-arm64.zip`),
      asset(`BingWall-Setup-${version}.exe`),
      asset(`BingWall-Setup-${version}.exe.blockmap`),
      asset('latest.yml'),
    ],
  };
};

// A stand-in for the Mac app swapper: staging resolves when `finishStaging` is called (or right away), and
// every call is recorded in `calls`.
function fakeSwapper({ canReplace = true, autoFinish = true } = {}) {
  const calls: string[] = [];
  let finish: (error?: Error) => void = () => {};
  const swapper = {
    calls,
    finishStaging: (error?: Error) => finish(error),
    canReplaceApp: vi.fn(async () => canReplace),
    stage: vi.fn(({ version, zipUrl }: { version: string; zipUrl: string }) => {
      calls.push(`stage(${version}, ${zipUrl})`);
      return new Promise<void>((resolve, reject) => {
        finish = (error) => (error ? reject(error) : resolve());
        if (autoFinish) {
          resolve();
        }
      });
    }),
    swapOnExit: vi.fn(async ({ relaunch }: { relaunch: boolean }) => {
      calls.push(`swapOnExit(relaunch: ${relaunch})`);
    }),
  };
  return swapper;
}

// The macOS fallback offer of a release: its release page.
const offer = (tag: string) => ({ state: 'download-available', version: tag.slice(1), url: release(tag).html_url });

// A stand-in for electron-updater's autoUpdater: an event emitter whose check emits scripted events.
function fakeUpdater(script: (updater: EventEmitter) => void | Promise<void> = () => {}) {
  const updater = Object.assign(new EventEmitter(), {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    checkForUpdates: vi.fn(async () => {
      await script(updater);
      return null;
    }),
    downloadUpdate: vi.fn(async () => []),
    quitAndInstall: vi.fn(),
  });
  return updater;
}

function deps(overrides: Partial<UpdatesDeps> = {}): UpdatesDeps {
  return {
    platform: 'darwin',
    currentVersion: '1.1.0',
    isPackaged: true,
    autoUpdate: true,
    updater: fakeUpdater(),
    macAppSwapper: fakeSwapper(),
    fetchImpl: fetchReturning(release('v1.1.0')),
    openExternal: vi.fn(),
    prepareToQuit: vi.fn(),
    quit: vi.fn(),
    logError: vi.fn(),
    ...overrides,
  };
}

describe('updates on macOS', () => {
  it('offers the latest GitHub release as a download when it is newer than the running app', async () => {
    const fetchImpl = fetchReturning(release('v1.2.0'));
    const updates = createUpdates(deps({ currentVersion: '1.1.0', fetchImpl }));

    const status = await updates.check({ manual: false });

    expect(fetchImpl).toHaveBeenCalledWith(LATEST_URL);
    expect(status).toEqual({ state: 'download-available', version: '1.2.0', url: 'https://github.com/mrvonwyl/BingWall/releases/tag/v1.2.0' });
    expect(updates.status()).toEqual(status);
  });

  it.each([
    ['the same version', 'v1.10.0'],
    ['an older version, compared numerically', 'v1.9.3'],
    ['an older major version', 'v0.20.0'],
  ])('is up to date when the latest release is %s', async (_case, tag) => {
    const updates = createUpdates(deps({ currentVersion: '1.10.0', fetchImpl: fetchReturning(release(tag)) }));

    expect(await updates.check({ manual: false })).toEqual({ state: 'up-to-date' });
  });

  it('compares numerically, so 1.10.0 is newer than 1.9.0', async () => {
    const updates = createUpdates(deps({ currentVersion: '1.9.0', fetchImpl: fetchReturning(release('v1.10.0')) }));

    expect(await updates.check({ manual: false })).toMatchObject({ state: 'download-available', version: '1.10.0' });
  });

  it.each([
    ['an HTTP error', fetchReturning({ message: 'rate limited' }, 403), 'HTTP 403'],
    ['a tag that is not a version', fetchReturning(release('nightly')), 'unexpected release "nightly" for app version 1.1.0'],
    ['a body without the fields', fetchReturning({}), 'unexpected release undefined for app version 1.1.0'],
    ['a network failure', vi.fn(async () => Promise.reject(new Error('offline'))), 'offline'],
  ])('logs and reports a failed check on %s, without throwing', async (_case, fetchImpl, reason) => {
    const logError = vi.fn();
    const updates = createUpdates(deps({ fetchImpl, logError }));

    expect(await updates.check({ manual: false })).toEqual({ state: 'check-failed', reason, manual: false });
    expect(logError).toHaveBeenCalledTimes(1);
  });

  it('reports unavailable when unpackaged, and never checks GitHub', async () => {
    const fetchImpl = fetchReturning(release('v1.2.0'));
    const openExternal = vi.fn();
    const updates = createUpdates(deps({ isPackaged: false, fetchImpl, openExternal }));

    expect(updates.status()).toEqual({ state: 'unavailable' });
    expect(await updates.check({ manual: true })).toEqual({ state: 'unavailable' });
    updates.install();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(openExternal).not.toHaveBeenCalled();
  });

  it('installs by opening the release page, never calling electron-updater', async () => {
    const updater = fakeUpdater();
    const openExternal = vi.fn();
    const updates = createUpdates(deps({ fetchImpl: fetchReturning(release('v1.2.0')), updater, openExternal }));
    await updates.check({ manual: true });

    updates.install();

    expect(openExternal).toHaveBeenCalledWith('https://github.com/mrvonwyl/BingWall/releases/tag/v1.2.0');
    expect(updater.checkForUpdates).not.toHaveBeenCalled();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
  });

  // Each call to the returned fetch answers with the next tag, or fails on null.
  function fetchSequence(...tags: (string | null)[]) {
    return vi.fn(async (_url: string) => {
      const tag = tags.shift();
      if (!tag) {
        throw new Error('offline');
      }
      return { ok: true, status: 200, json: async () => release(tag), arrayBuffer: async () => new ArrayBuffer(0) };
    });
  }


  it('keeps offering a download through a failed background check, without showing checking or the failure', async () => {
    const logError = vi.fn();
    const updates = createUpdates(deps({ fetchImpl: fetchSequence('v1.2.0', null), logError }));
    await updates.check({ manual: false });
    const seen: unknown[] = [];
    updates.onChange((status) => seen.push(status));

    expect(await updates.check({ manual: false })).toEqual(offer('v1.2.0'));
    expect(seen).toEqual([]);
    expect(logError).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the same release again', 'v1.2.0', []],
    ['a newer release', 'v1.3.0', [offer('v1.3.0')]],
    ['no newer release', 'v1.1.0', [{ state: 'up-to-date' }]],
  ])('replaces an offered download only with the result of a background check that finds %s', async (_case, tag, changes) => {
    const updates = createUpdates(deps({ fetchImpl: fetchSequence('v1.2.0', tag) }));
    await updates.check({ manual: false });
    const seen: unknown[] = [];
    updates.onChange((status) => seen.push(status));

    await updates.check({ manual: false });

    expect(seen).toEqual(changes);
  });

  it('shows a manual check and its failure over an offered download', async () => {
    const updates = createUpdates(deps({ fetchImpl: fetchSequence('v1.2.0', null) }));
    await updates.check({ manual: false });
    const seen: unknown[] = [];
    updates.onChange((status) => seen.push(status));

    await updates.check({ manual: true });

    expect(seen).toEqual([{ state: 'checking' }, { state: 'check-failed', reason: 'offline', manual: true }]);
  });

  it('opens the latest offered release page even after a manual check has replaced the offer', async () => {
    const openExternal = vi.fn();
    const updates = createUpdates(deps({ fetchImpl: fetchSequence('v1.2.0', null), openExternal }));
    await updates.check({ manual: false });
    await updates.check({ manual: true });

    updates.install();

    expect(openExternal).toHaveBeenCalledWith(release('v1.2.0').html_url);
  });
});

describe('updates on Windows', () => {
  it('follows a newer version from available through downloading to ready to install', async () => {
    let finishDownload!: () => void;
    const updater = fakeUpdater((emitter) => {
      emitter.emit('checking-for-update');
      emitter.emit('update-available', { version: '1.2.0' });
      emitter.emit('download-progress', { percent: 40 });
      finishDownload = () => emitter.emit('update-downloaded', { version: '1.2.0', downloadedFile: 'BingWall-Setup-1.2.0.exe' });
    });
    const updates = createUpdates(deps({ platform: 'win32', updater }));
    const seen: unknown[] = [];
    updates.onChange((status) => seen.push(status));

    expect(await updates.check({ manual: false })).toEqual({ state: 'downloading', version: '1.2.0' });
    finishDownload();

    expect(updater.checkForUpdates).toHaveBeenCalledOnce();
    expect(seen).toEqual([
      { state: 'checking' },
      { state: 'downloading', version: '1.2.0' },
      { state: 'ready-to-install', version: '1.2.0' },
    ]);
  });

  it('checks through electron-updater and reports up to date when it finds nothing newer', async () => {
    const updater = fakeUpdater((emitter) => {
      emitter.emit('checking-for-update');
      emitter.emit('update-not-available', { version: '1.1.0' });
    });
    const updates = createUpdates(deps({ platform: 'win32', updater }));
    const seen: unknown[] = [];
    updates.onChange((status) => seen.push(status));

    const status = await updates.check({ manual: false });

    expect(updater.checkForUpdates).toHaveBeenCalledOnce();
    expect(status).toEqual({ state: 'up-to-date' });
    expect(seen).toContainEqual({ state: 'checking' });
  });

  it('reports a failed check with the reason from an error event', async () => {
    const updater = fakeUpdater((emitter) => {
      emitter.emit('checking-for-update');
      emitter.emit('error', new Error('net::ERR_INTERNET_DISCONNECTED'));
    });
    const updates = createUpdates(deps({ platform: 'win32', updater }));

    expect(await updates.check({ manual: false })).toEqual({ state: 'check-failed', reason: 'net::ERR_INTERNET_DISCONNECTED', manual: false });
  });

  it('shows the failure of a manual check that electron-updater reports through an error event', async () => {
    const updater = fakeUpdater((emitter) => {
      emitter.emit('checking-for-update');
      emitter.emit('error', new Error('net::ERR_INTERNET_DISCONNECTED'));
    });
    const updates = createUpdates(deps({ platform: 'win32', updater }));

    expect(await updates.check({ manual: true })).toEqual({ state: 'check-failed', reason: 'net::ERR_INTERNET_DISCONNECTED', manual: true });
  });

  it('logs and reports a failed check when the updater rejects (e.g. offline or no release), without throwing', async () => {
    const updater = fakeUpdater(() => Promise.reject(new Error('network error')));
    const logError = vi.fn();
    const updates = createUpdates(deps({ platform: 'win32', updater, logError }));

    await expect(updates.check({ manual: false })).resolves.toEqual({ state: 'check-failed', reason: 'network error', manual: false });
    expect(logError).toHaveBeenCalled();
  });

  it.each<[string, (emitter: EventEmitter) => void | Promise<void>]>([
    ['finds nothing newer', (emitter) => {
      emitter.emit('checking-for-update');
      emitter.emit('update-not-available', { version: '1.1.0' });
    }],
    ['fails', (emitter) => {
      emitter.emit('checking-for-update');
      emitter.emit('error', new Error('offline'));
    }],
  ])('keeps a downloaded update ready to install when a later check %s', async (_case, laterCheck) => {
    let check = 0;
    const updater = fakeUpdater((emitter) => {
      check++;
      if (check === 1) {
        emitter.emit('update-available', { version: '1.2.0' });
        emitter.emit('update-downloaded', { version: '1.2.0', downloadedFile: 'BingWall-Setup-1.2.0.exe' });
        return;
      }
      return laterCheck(emitter);
    });
    const updates = createUpdates(deps({ platform: 'win32', updater }));
    await updates.check({ manual: false });
    const seen: unknown[] = [];
    updates.onChange((status) => seen.push(status));

    expect(await updates.check({ manual: false })).toEqual({ state: 'ready-to-install', version: '1.2.0' });
    expect(seen).toEqual([]);
  });

  it('logs a failed check once when electron-updater both emits the error and rejects, as it does', async () => {
    const failure = new Error('HttpError: 404 latest.yml');
    const updater = fakeUpdater((emitter) => {
      emitter.emit('checking-for-update');
      emitter.emit('error', failure);
      return Promise.reject(failure);
    });
    const logError = vi.fn();
    const updates = createUpdates(deps({ platform: 'win32', updater, logError }));

    await expect(updates.check({ manual: false })).resolves.toEqual({ state: 'check-failed', reason: 'HttpError: 404 latest.yml', manual: false });
    expect(logError).toHaveBeenCalledTimes(1);
  });

  it('reports unavailable when unpackaged, and never calls electron-updater', async () => {
    const updater = fakeUpdater();
    const updates = createUpdates(deps({ platform: 'win32', isPackaged: false, updater }));

    expect(updates.status()).toEqual({ state: 'unavailable' });
    expect(await updates.check({ manual: true })).toEqual({ state: 'unavailable' });
    updates.install();
    expect(updater.checkForUpdates).not.toHaveBeenCalled();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
  });

  it('installs a downloaded update by preparing to quit, then quitting and installing silently and running the app after', async () => {
    const calls: string[] = [];
    const updater = fakeUpdater((emitter) => {
      emitter.emit('update-downloaded', { version: '1.2.0', downloadedFile: 'BingWall-Setup-1.2.0.exe' });
    });
    updater.quitAndInstall.mockImplementation((isSilent?: boolean, isForceRunAfter?: boolean) =>
      calls.push(`quitAndInstall(${isSilent}, ${isForceRunAfter})`),
    );
    const updates = createUpdates(deps({ platform: 'win32', updater, prepareToQuit: () => calls.push('prepareToQuit') }));
    await updates.check({ manual: false });

    updates.install();

    expect(calls).toEqual(['prepareToQuit', 'quitAndInstall(true, true)']);
  });
  it('downloads in the background and installs an ignored update when the app quits', () => {
    const updater = fakeUpdater();

    createUpdates(deps({ platform: 'win32', updater }));

    expect(updater.autoDownload).toBe(true);
    expect(updater.autoInstallOnAppQuit).toBe(true);
  });

  it('does not quit or install while no update has downloaded yet', async () => {
    const updater = fakeUpdater((emitter) => {
      emitter.emit('update-available', { version: '1.2.0' });
    });
    const prepareToQuit = vi.fn();
    const updates = createUpdates(deps({ platform: 'win32', updater, prepareToQuit }));
    await updates.check({ manual: false });

    updates.install();

    expect(prepareToQuit).not.toHaveBeenCalled();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
  });
});

describe('updates on Windows with automatic updates off', () => {
  const offers = (emitter: EventEmitter) => {
    emitter.emit('checking-for-update');
    emitter.emit('update-available', { version: '1.2.0' });
  };

  it('neither downloads in the background nor installs on quit', () => {
    const updater = fakeUpdater();

    createUpdates(deps({ platform: 'win32', autoUpdate: false, updater }));

    expect(updater.autoDownload).toBe(false);
    expect(updater.autoInstallOnAppQuit).toBe(false);
  });

  it('offers a newer version as available, without downloading it', async () => {
    const updater = fakeUpdater(offers);
    const updates = createUpdates(deps({ platform: 'win32', autoUpdate: false, updater }));

    expect(await updates.check({ manual: false })).toEqual({ state: 'update-available', version: '1.2.0' });
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
  });

  it('downloads an available update on install, then prepares to quit and restarts into it once downloaded', async () => {
    const calls: string[] = [];
    const updater = fakeUpdater(offers);
    updater.downloadUpdate.mockImplementation(async () => {
      calls.push('downloadUpdate');
      return [];
    });
    updater.quitAndInstall.mockImplementation((isSilent?: boolean, isForceRunAfter?: boolean) =>
      calls.push(`quitAndInstall(${isSilent}, ${isForceRunAfter})`),
    );
    const updates = createUpdates(deps({ platform: 'win32', autoUpdate: false, updater, prepareToQuit: () => calls.push('prepareToQuit') }));
    await updates.check({ manual: false });
    const seen: unknown[] = [];
    updates.onChange((status) => seen.push(status));

    updates.install();
    expect(calls).toEqual(['downloadUpdate']);
    updater.emit('download-progress', { percent: 50 });
    updater.emit('update-downloaded', { version: '1.2.0', downloadedFile: 'BingWall-Setup-1.2.0.exe' });

    expect(seen).toEqual([{ state: 'downloading', version: '1.2.0' }, { state: 'ready-to-install', version: '1.2.0' }]);
    expect(calls).toEqual(['downloadUpdate', 'prepareToQuit', 'quitAndInstall(true, true)']);
  });

  it('shows a failed download the user started, and offers the update again at the next check', async () => {
    const updater = fakeUpdater(offers);
    const failure = new Error('net::ERR_CONNECTION_RESET');
    updater.downloadUpdate.mockImplementation(async () => {
      updater.emit('error', failure);
      throw failure;
    });
    const logError = vi.fn();
    const updates = createUpdates(deps({ platform: 'win32', autoUpdate: false, updater, logError }));
    await updates.check({ manual: false });

    updates.install();
    await vi.waitFor(() => expect(updates.status()).toEqual({ state: 'check-failed', reason: 'net::ERR_CONNECTION_RESET', manual: true }));

    expect(logError).toHaveBeenCalledTimes(1);
    expect(await updates.check({ manual: false })).toEqual({ state: 'update-available', version: '1.2.0' });
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
  });

  it('keeps offering an available update through a failed background check', async () => {
    let check = 0;
    const updater = fakeUpdater((emitter) => {
      check++;
      if (check === 1) {
        return offers(emitter);
      }
      emitter.emit('checking-for-update');
      emitter.emit('error', new Error('offline'));
    });
    const updates = createUpdates(deps({ platform: 'win32', autoUpdate: false, updater }));
    await updates.check({ manual: false });
    const seen: unknown[] = [];
    updates.onChange((status) => seen.push(status));

    expect(await updates.check({ manual: false })).toEqual({ state: 'update-available', version: '1.2.0' });
    expect(seen).toEqual([]);
  });
});

describe('updates on Windows when Automatic updates is switched', () => {
  it('starts downloading an offered update when switched on, and installs it on quit but not right away', async () => {
    const updater = fakeUpdater((emitter) => {
      emitter.emit('update-available', { version: '1.2.0' });
    });
    const prepareToQuit = vi.fn();
    const updates = createUpdates(deps({ platform: 'win32', autoUpdate: false, updater, prepareToQuit }));
    await updates.check({ manual: false });

    updates.setAutoUpdate(true);
    updater.emit('update-downloaded', { version: '1.2.0', downloadedFile: 'BingWall-Setup-1.2.0.exe' });

    expect(updater.downloadUpdate).toHaveBeenCalledOnce();
    expect(updater.autoDownload).toBe(true);
    expect(updater.autoInstallOnAppQuit).toBe(true);
    expect(updates.status()).toEqual({ state: 'ready-to-install', version: '1.2.0' });
    expect(prepareToQuit).not.toHaveBeenCalled();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
  });

  it('keeps a downloaded update offered when switched off, but no longer installs it on quit', async () => {
    const updater = fakeUpdater((emitter) => {
      emitter.emit('update-available', { version: '1.2.0' });
      emitter.emit('update-downloaded', { version: '1.2.0', downloadedFile: 'BingWall-Setup-1.2.0.exe' });
    });
    const updates = createUpdates(deps({ platform: 'win32', autoUpdate: true, updater }));
    await updates.check({ manual: false });

    updates.setAutoUpdate(false);

    expect(updates.status()).toEqual({ state: 'ready-to-install', version: '1.2.0' });
    expect(updater.autoDownload).toBe(false);
    expect(updater.autoInstallOnAppQuit).toBe(false);
    updates.install();
    expect(updater.quitAndInstall).toHaveBeenCalledWith(true, true);
  });

  it('downloads nothing when switched on with no update offered', () => {
    const updater = fakeUpdater();
    const updates = createUpdates(deps({ platform: 'win32', autoUpdate: false, updater }));

    updates.setAutoUpdate(true);

    expect(updater.downloadUpdate).not.toHaveBeenCalled();
  });

  it('never touches electron-updater when unpackaged, whichever way it is switched', () => {
    const updater = fakeUpdater();
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = true;
    const updates = createUpdates(deps({ platform: 'win32', isPackaged: false, autoUpdate: false, updater }));

    updates.setAutoUpdate(true);
    updates.setAutoUpdate(false);
    updates.install();

    expect(updates.status()).toEqual({ state: 'unavailable' });
    expect(updater.autoDownload).toBe(true);
    expect(updater.autoInstallOnAppQuit).toBe(true);
    expect(updater.checkForUpdates).not.toHaveBeenCalled();
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
  });
});

describe('updates on macOS that replace the app', () => {
  it('downloads a newer release\'s .zip in the background, then offers it ready to install', async () => {
    const macAppSwapper = fakeSwapper();
    const updates = createUpdates(deps({ fetchImpl: fetchReturning(releaseWithZip('v1.2.0')), macAppSwapper }));
    const seen: unknown[] = [];
    updates.onChange((status) => seen.push(status));

    expect(await updates.check({ manual: false })).toEqual({ state: 'ready-to-install', version: '1.2.0' });

    expect(seen).toEqual([
      { state: 'checking' },
      { state: 'downloading', version: '1.2.0' },
      { state: 'ready-to-install', version: '1.2.0' },
    ]);
    expect(macAppSwapper.calls).toEqual([`stage(1.2.0, ${zipUrl('v1.2.0')})`]);
  });

  it('restarts to update by starting a swap that reopens the app, then quitting', async () => {
    const calls: string[] = [];
    const macAppSwapper = fakeSwapper();
    macAppSwapper.swapOnExit.mockImplementation(async ({ relaunch }) => {
      calls.push(`swapOnExit(relaunch: ${relaunch})`);
    });
    const updates = createUpdates(
      deps({
        fetchImpl: fetchReturning(releaseWithZip('v1.2.0')),
        macAppSwapper,
        prepareToQuit: () => calls.push('prepareToQuit'),
        quit: () => calls.push('quit'),
      }),
    );
    await updates.check({ manual: false });

    updates.install();
    // Quitting tells the updates module too, which mustn't start a second swap.
    updates.appWillQuit();

    await vi.waitFor(() => expect(calls).toEqual(['swapOnExit(relaunch: true)', 'prepareToQuit', 'quit']));
  });

  it('stays open and shows the failure when the swap helper cannot start, letting the user try again', async () => {
    const macAppSwapper = fakeSwapper();
    macAppSwapper.swapOnExit.mockRejectedValueOnce(new Error('spawn /bin/sh EACCES'));
    const prepareToQuit = vi.fn();
    const quit = vi.fn();
    const logError = vi.fn();
    const updates = createUpdates(
      deps({ fetchImpl: fetchReturning(releaseWithZip('v1.2.0')), macAppSwapper, prepareToQuit, quit, logError }),
    );
    await updates.check({ manual: false });

    updates.install();

    await vi.waitFor(() =>
      expect(updates.status()).toEqual({ state: 'check-failed', reason: 'could not restart to update: spawn /bin/sh EACCES', manual: true }),
    );
    expect(prepareToQuit).not.toHaveBeenCalled();
    expect(quit).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalledWith('BingWall: could not start the update helper', expect.any(Error));

    // The next check downloads the update again and offers it, and restarting then works.
    expect(await updates.check({ manual: false })).toEqual({ state: 'ready-to-install', version: '1.2.0' });
    updates.install();
    await vi.waitFor(() => expect(quit).toHaveBeenCalledOnce());
  });

  it('swaps nothing when BingWall quits because the Mac is shutting down or logging out', async () => {
    const macAppSwapper = fakeSwapper();
    const updates = createUpdates(deps({ fetchImpl: fetchReturning(releaseWithZip('v1.2.0')), macAppSwapper }));
    await updates.check({ manual: false });

    updates.systemWillShutDown();
    updates.appWillQuit();

    expect(macAppSwapper.swapOnExit).not.toHaveBeenCalled();
    expect(updates.status()).toEqual({ state: 'ready-to-install', version: '1.2.0' });
  });

  it('swaps in an ignored downloaded update, without reopening, when BingWall quits', async () => {
    const macAppSwapper = fakeSwapper();
    const quit = vi.fn();
    const updates = createUpdates(deps({ fetchImpl: fetchReturning(releaseWithZip('v1.2.0')), macAppSwapper, quit }));
    await updates.check({ manual: false });

    updates.appWillQuit();
    updates.appWillQuit();

    expect(macAppSwapper.calls.slice(1)).toEqual(['swapOnExit(relaunch: false)']);
    expect(quit).not.toHaveBeenCalled();
  });

  it('swaps nothing on quit before an update has downloaded', async () => {
    const macAppSwapper = fakeSwapper({ autoFinish: false });
    const updates = createUpdates(deps({ fetchImpl: fetchReturning(releaseWithZip('v1.2.0')), macAppSwapper }));
    void updates.check({ manual: false });
    await vi.waitFor(() => expect(updates.status()).toEqual({ state: 'downloading', version: '1.2.0' }));

    updates.appWillQuit();
    updates.install();

    expect(macAppSwapper.swapOnExit).not.toHaveBeenCalled();
  });

  it('keeps a downloaded update ready when a later check finds the same release, without downloading it again', async () => {
    const macAppSwapper = fakeSwapper();
    const updates = createUpdates(deps({ fetchImpl: fetchReturning(releaseWithZip('v1.2.0')), macAppSwapper }));
    await updates.check({ manual: false });

    expect(await updates.check({ manual: true })).toEqual({ state: 'ready-to-install', version: '1.2.0' });
    expect(macAppSwapper.stage).toHaveBeenCalledOnce();
  });

  it('lets a check during a download the user started wait for it instead of downloading again', async () => {
    const macAppSwapper = fakeSwapper({ autoFinish: false });
    const fetchImpl = fetchReturning(releaseWithZip('v1.2.0'));
    const updates = createUpdates(deps({ autoUpdate: false, fetchImpl, macAppSwapper }));
    await updates.check({ manual: false });
    updates.install();
    const seen: unknown[] = [];
    updates.onChange((status) => seen.push(status));

    const during = updates.check({ manual: false });
    macAppSwapper.finishStaging();

    expect(await during).toEqual({ state: 'ready-to-install', version: '1.2.0' });
    expect(seen).toEqual([{ state: 'ready-to-install', version: '1.2.0' }]);
    expect(macAppSwapper.stage).toHaveBeenCalledOnce();
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it.each([
    ['background', false],
    ['manual', true],
  ])('reports a failed download in a %s check like a failed check, swaps nothing, and tries again at the next check', async (_case, manual) => {
    const macAppSwapper = fakeSwapper();
    macAppSwapper.stage.mockRejectedValueOnce(new Error('unexpected version 1.1.9 in BingWall-1.2.0-arm64.zip'));
    const logError = vi.fn();
    const updates = createUpdates(deps({ fetchImpl: fetchReturning(releaseWithZip('v1.2.0')), macAppSwapper, logError }));

    expect(await updates.check({ manual })).toEqual({ state: 'check-failed', reason: 'unexpected version 1.1.9 in BingWall-1.2.0-arm64.zip', manual });
    updates.appWillQuit();
    updates.install();
    expect(macAppSwapper.swapOnExit).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalledTimes(1);

    expect(await updates.check({ manual: false })).toEqual({ state: 'ready-to-install', version: '1.2.0' });
    expect(macAppSwapper.stage).toHaveBeenCalledTimes(2);
  });

  it('falls back to the release page when BingWall cannot replace its own app', async () => {
    const macAppSwapper = fakeSwapper({ canReplace: false });
    const openExternal = vi.fn();
    const updates = createUpdates(deps({ fetchImpl: fetchReturning(releaseWithZip('v1.2.0')), macAppSwapper, openExternal }));

    expect(await updates.check({ manual: false })).toEqual(offer('v1.2.0'));
    updates.install();
    updates.appWillQuit();

    expect(openExternal).toHaveBeenCalledWith(release('v1.2.0').html_url);
    expect(macAppSwapper.stage).not.toHaveBeenCalled();
    expect(macAppSwapper.swapOnExit).not.toHaveBeenCalled();
  });

  it('falls back to the release page when the release has no Mac .zip', async () => {
    const macAppSwapper = fakeSwapper();
    const openExternal = vi.fn();
    const withoutZip = releaseWithZip('v1.2.0');
    withoutZip.assets = withoutZip.assets.filter((asset) => !asset.name.endsWith('.zip'));
    const updates = createUpdates(deps({ fetchImpl: fetchReturning(withoutZip), macAppSwapper, openExternal }));

    expect(await updates.check({ manual: false })).toEqual(offer('v1.2.0'));
    updates.install();

    expect(openExternal).toHaveBeenCalledWith(release('v1.2.0').html_url);
    expect(macAppSwapper.stage).not.toHaveBeenCalled();
  });

  it('never downloads or swaps when unpackaged, whatever happens', async () => {
    const macAppSwapper = fakeSwapper();
    const quit = vi.fn();
    const updates = createUpdates(deps({ isPackaged: false, autoUpdate: false, fetchImpl: fetchReturning(releaseWithZip('v1.2.0')), macAppSwapper, quit }));

    await updates.check({ manual: true });
    updates.setAutoUpdate(true);
    updates.install();
    updates.appWillQuit();

    expect(updates.status()).toEqual({ state: 'unavailable' });
    expect(macAppSwapper.canReplaceApp).not.toHaveBeenCalled();
    expect(macAppSwapper.stage).not.toHaveBeenCalled();
    expect(macAppSwapper.swapOnExit).not.toHaveBeenCalled();
    expect(quit).not.toHaveBeenCalled();
  });
});

describe('updates on macOS that replace the app, with automatic updates off', () => {
  it('offers a newer release as available, without downloading it', async () => {
    const macAppSwapper = fakeSwapper();
    const updates = createUpdates(deps({ autoUpdate: false, fetchImpl: fetchReturning(releaseWithZip('v1.2.0')), macAppSwapper }));

    expect(await updates.check({ manual: false })).toEqual({ state: 'update-available', version: '1.2.0' });
    expect(macAppSwapper.stage).not.toHaveBeenCalled();
  });

  it('downloads an available update on install, then swaps it in and reopens BingWall', async () => {
    const macAppSwapper = fakeSwapper({ autoFinish: false });
    const quit = vi.fn();
    const updates = createUpdates(deps({ autoUpdate: false, fetchImpl: fetchReturning(releaseWithZip('v1.2.0')), macAppSwapper, quit }));
    await updates.check({ manual: false });
    const seen: unknown[] = [];
    updates.onChange((status) => seen.push(status));

    updates.install();
    expect(macAppSwapper.calls).toEqual([`stage(1.2.0, ${zipUrl('v1.2.0')})`]);
    macAppSwapper.finishStaging();

    await vi.waitFor(() => expect(quit).toHaveBeenCalledOnce());
    expect(seen).toEqual([{ state: 'downloading', version: '1.2.0' }, { state: 'ready-to-install', version: '1.2.0' }]);
    expect(macAppSwapper.calls.slice(1)).toEqual(['swapOnExit(relaunch: true)']);
  });

  it('shows a failed download the user started, and offers the update again at the next check', async () => {
    const macAppSwapper = fakeSwapper();
    macAppSwapper.stage.mockRejectedValueOnce(new Error('HTTP 404'));
    const quit = vi.fn();
    const updates = createUpdates(deps({ autoUpdate: false, fetchImpl: fetchReturning(releaseWithZip('v1.2.0')), macAppSwapper, quit }));
    await updates.check({ manual: false });

    updates.install();
    await vi.waitFor(() => expect(updates.status()).toEqual({ state: 'check-failed', reason: 'HTTP 404', manual: true }));

    expect(await updates.check({ manual: false })).toEqual({ state: 'update-available', version: '1.2.0' });
    expect(macAppSwapper.swapOnExit).not.toHaveBeenCalled();
    expect(quit).not.toHaveBeenCalled();
  });

  it('swaps nothing on quit, even with an update downloaded before the switch went off', async () => {
    const macAppSwapper = fakeSwapper();
    const updates = createUpdates(deps({ autoUpdate: true, fetchImpl: fetchReturning(releaseWithZip('v1.2.0')), macAppSwapper }));
    await updates.check({ manual: false });

    updates.setAutoUpdate(false);
    updates.appWillQuit();

    expect(updates.status()).toEqual({ state: 'ready-to-install', version: '1.2.0' });
    expect(macAppSwapper.swapOnExit).not.toHaveBeenCalled();
  });

  it('starts downloading an offered update when switched on, and swaps it in on quit but not right away', async () => {
    const macAppSwapper = fakeSwapper();
    const quit = vi.fn();
    const updates = createUpdates(deps({ autoUpdate: false, fetchImpl: fetchReturning(releaseWithZip('v1.2.0')), macAppSwapper, quit }));
    await updates.check({ manual: false });

    updates.setAutoUpdate(true);
    await vi.waitFor(() => expect(updates.status()).toEqual({ state: 'ready-to-install', version: '1.2.0' }));
    expect(quit).not.toHaveBeenCalled();
    expect(macAppSwapper.swapOnExit).not.toHaveBeenCalled();

    updates.appWillQuit();
    expect(macAppSwapper.calls.slice(1)).toEqual(['swapOnExit(relaunch: false)']);
  });
});

describe('updates on macOS with automatic updates off', () => {
  it('offers a release without a Mac .zip as a download from its release page, whichever way it is switched', async () => {
    const openExternal = vi.fn();
    const updater = fakeUpdater();
    const updates = createUpdates(deps({ autoUpdate: false, fetchImpl: fetchReturning(release('v1.2.0')), updater, openExternal }));
    updates.setAutoUpdate(true);

    expect(await updates.check({ manual: false })).toMatchObject({ state: 'download-available', version: '1.2.0' });
    updates.install();
    expect(openExternal).toHaveBeenCalledWith(release('v1.2.0').html_url);
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
  });
});

describe('updates on either OS', () => {
  it('tells subscribers about each change, until they unsubscribe', async () => {
    const updates = createUpdates(deps({ fetchImpl: fetchReturning(release('v1.2.0')) }));
    const seen: unknown[] = [];
    const unsubscribe = updates.onChange((status) => seen.push(status));

    await updates.check({ manual: false });
    unsubscribe();
    await updates.check({ manual: false });

    expect(updates.status()).toEqual({ state: 'download-available', version: '1.2.0', url: 'https://github.com/mrvonwyl/BingWall/releases/tag/v1.2.0' });
    expect(seen).toEqual([{ state: 'checking' }, updates.status()]);
  });

  it('lets a check started during a running check wait for that one instead of starting a second', async () => {
    let answer!: () => void;
    const fetchImpl = vi.fn(
      (_url: string) =>
        new Promise<Awaited<ReturnType<UpdatesDeps['fetchImpl']>>>((resolve) => {
          answer = () => resolve({ ok: true, status: 200, json: async () => release('v1.2.0'), arrayBuffer: async () => new ArrayBuffer(0) });
        }),
    );
    const updates = createUpdates(deps({ fetchImpl }));

    const background = updates.check({ manual: false });
    const manual = updates.check({ manual: true });
    answer();

    expect(await manual).toMatchObject({ state: 'download-available', version: '1.2.0' });
    expect(await background).toEqual(await manual);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['macOS', deps({ fetchImpl: vi.fn(async () => Promise.reject(new Error('offline'))) })],
    ['Windows', deps({ platform: 'win32', updater: fakeUpdater(() => Promise.reject(new Error('offline'))) })],
  ])('on %s, marks a failed check as manual only when the user started it', async (_os, osDeps) => {
    const updates = createUpdates(osDeps);

    expect(await updates.check({ manual: true })).toEqual({ state: 'check-failed', reason: 'offline', manual: true });
    expect(await updates.check({ manual: false })).toEqual({ state: 'check-failed', reason: 'offline', manual: false });
  });

  it('shows the failure of a background check that a manual check waited for', async () => {
    let fail!: () => void;
    const fetchImpl = vi.fn(
      (_url: string) =>
        new Promise<Awaited<ReturnType<UpdatesDeps['fetchImpl']>>>((_resolve, reject) => {
          fail = () => reject(new Error('offline'));
        }),
    );
    const updates = createUpdates(deps({ fetchImpl }));

    const background = updates.check({ manual: false });
    const manual = updates.check({ manual: true });
    fail();

    expect(await manual).toEqual({ state: 'check-failed', reason: 'offline', manual: true });
    expect(await background).toEqual(await manual);
  });
});
