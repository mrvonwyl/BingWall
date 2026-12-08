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

const release = (tag: string) => ({ tag_name: tag, html_url: `https://github.com/mrvonwyl/BingWall/releases/tag/${tag}` });

// A stand-in for electron-updater's autoUpdater: an event emitter whose check emits scripted events.
function fakeUpdater(script: (updater: EventEmitter) => void | Promise<void> = () => {}) {
  const updater = Object.assign(new EventEmitter(), {
    checkForUpdatesAndNotify: vi.fn(async () => {
      await script(updater);
      return null;
    }),
    quitAndInstall: vi.fn(),
  });
  return updater;
}

function deps(overrides: Partial<UpdatesDeps> = {}): UpdatesDeps {
  return {
    platform: 'darwin',
    currentVersion: '1.1.0',
    isPackaged: true,
    updater: fakeUpdater(),
    fetchImpl: fetchReturning(release('v1.1.0')),
    openExternal: vi.fn(),
    prepareToQuit: vi.fn(),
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

    expect(await updates.check({ manual: false })).toEqual({ state: 'check-failed', reason });
    expect(logError).toHaveBeenCalledTimes(1);
  });

  it('installs by opening the release page, never calling electron-updater', async () => {
    const updater = fakeUpdater();
    const openExternal = vi.fn();
    const updates = createUpdates(deps({ fetchImpl: fetchReturning(release('v1.2.0')), updater, openExternal }));
    await updates.check({ manual: true });

    updates.install();

    expect(openExternal).toHaveBeenCalledWith('https://github.com/mrvonwyl/BingWall/releases/tag/v1.2.0');
    expect(updater.checkForUpdatesAndNotify).not.toHaveBeenCalled();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
  });
});

describe('updates on Windows', () => {
  it('checks through electron-updater and reports up to date when it finds nothing newer', async () => {
    const updater = fakeUpdater((emitter) => {
      emitter.emit('checking-for-update');
      emitter.emit('update-not-available', { version: '1.1.0' });
    });
    const updates = createUpdates(deps({ platform: 'win32', updater }));
    const seen: unknown[] = [];
    updates.onChange((status) => seen.push(status));

    const status = await updates.check({ manual: false });

    expect(updater.checkForUpdatesAndNotify).toHaveBeenCalledOnce();
    expect(status).toEqual({ state: 'up-to-date' });
    expect(seen).toContainEqual({ state: 'checking' });
  });

  it('reports a failed check with the reason from an error event', async () => {
    const updater = fakeUpdater((emitter) => {
      emitter.emit('checking-for-update');
      emitter.emit('error', new Error('net::ERR_INTERNET_DISCONNECTED'));
    });
    const updates = createUpdates(deps({ platform: 'win32', updater }));

    expect(await updates.check({ manual: false })).toEqual({ state: 'check-failed', reason: 'net::ERR_INTERNET_DISCONNECTED' });
  });

  it('logs and reports a failed check when the updater rejects (e.g. offline or no release), without throwing', async () => {
    const updater = fakeUpdater(() => Promise.reject(new Error('network error')));
    const logError = vi.fn();
    const updates = createUpdates(deps({ platform: 'win32', updater, logError }));

    await expect(updates.check({ manual: false })).resolves.toEqual({ state: 'check-failed', reason: 'network error' });
    expect(logError).toHaveBeenCalled();
  });

  it('reports unavailable when unpackaged, and never calls electron-updater', async () => {
    const updater = fakeUpdater();
    const updates = createUpdates(deps({ platform: 'win32', isPackaged: false, updater }));

    expect(updates.status()).toEqual({ state: 'unavailable' });
    expect(await updates.check({ manual: true })).toEqual({ state: 'unavailable' });
    updates.install();
    expect(updater.checkForUpdatesAndNotify).not.toHaveBeenCalled();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
  });

  it('installs by preparing to quit, then quitting and installing silently and running the app after', () => {
    const calls: string[] = [];
    const updater = fakeUpdater();
    updater.quitAndInstall.mockImplementation((isSilent?: boolean, isForceRunAfter?: boolean) =>
      calls.push(`quitAndInstall(${isSilent}, ${isForceRunAfter})`),
    );
    const updates = createUpdates(deps({ platform: 'win32', updater, prepareToQuit: () => calls.push('prepareToQuit') }));

    updates.install();

    expect(calls).toEqual(['prepareToQuit', 'quitAndInstall(true, true)']);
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
});

