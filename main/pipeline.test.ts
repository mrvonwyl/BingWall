import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { runDailyUpdate } from './pipeline.js';
import type { RunDailyUpdateDeps } from './pipeline.models.js';
import type { HPImageArchiveResponse, StoredImageMetadata } from './bing.models.js';
import type { ApplyOutcome } from './applier/applier.models.js';
import { ApplyFailedError } from './applier/applierHost.js';
import { getCurrentWallpaper } from './currentWallpaper.js';
import { getHistory } from './history.js';
import type { WallpaperState, WallpaperStateUpdate } from './state.models.js';

const sampleResponse: HPImageArchiveResponse = {
  images: [
    {
      startdate: '20260816',
      fullstartdate: '202608161200',
      urlbase: '/th?id=OHR.Sample_EN-US1234567890',
      copyright: 'Sample place (© Someone)',
      copyrightlink: 'https://www.bing.com/search?q=sample',
      title: 'Sample title',
    },
  ],
};

const multiDayResponse: HPImageArchiveResponse = {
  images: [
    {
      startdate: '20260816',
      fullstartdate: '202608161200',
      urlbase: '/th?id=OHR.Newest_EN-US1234567890',
      copyright: 'Newest place (© Someone)',
      copyrightlink: 'https://www.bing.com/search?q=newest',
      title: 'Newest title',
    },
    {
      startdate: '20260815',
      fullstartdate: '202608151200',
      urlbase: '/th?id=OHR.Middle_EN-US1234567890',
      copyright: 'Middle place (© Someone)',
      copyrightlink: 'https://www.bing.com/search?q=middle',
      title: 'Middle title',
    },
    {
      startdate: '20260814',
      fullstartdate: '202608141200',
      urlbase: '/th?id=OHR.Oldest_EN-US1234567890',
      copyright: 'Oldest place (© Someone)',
      copyrightlink: 'https://www.bing.com/search?q=oldest',
      title: 'Oldest title',
    },
  ],
};

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void; reject: (reason: unknown) => void };

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// A fake fetch whose image downloads only finish when the test says so, keyed by the image's name.
function gatedFetch(response: HPImageArchiveResponse) {
  const gates = new Map<string, Deferred<ArrayBuffer>>();
  const gateFor = (name: string) => {
    let gate = gates.get(name);
    if (!gate) {
      gate = deferred<ArrayBuffer>();
      gates.set(name, gate);
    }
    return gate;
  };
  const fetchImpl = vi.fn(async (url: string) => {
    if (url.includes('HPImageArchive')) {
      return { ok: true, status: 200, json: async () => response, arrayBuffer: async () => new ArrayBuffer(0) };
    }
    const name = /OHR\.(\w+)_/.exec(url)?.[1] ?? url;
    return { ok: true, status: 200, json: async () => ({}), arrayBuffer: () => gateFor(name).promise };
  });
  const imageRequests = () => fetchImpl.mock.calls.filter(([url]) => !url.includes('HPImageArchive')).length;
  return { fetchImpl, gateFor, imageRequests };
}

function buildDeps(overrides: Partial<RunDailyUpdateDeps> = {}): RunDailyUpdateDeps {
  return {
    fetchImpl: vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => sampleResponse,
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    })),
    market: 'de-DE',
    replaceExisting: false,
    resolutionOverride: null,
    dataFolder: 'C:\\fake\\Pictures\\BingWallpapers',
    dailyAutoRefresh: true,
    keepAllWallpapers: false,
    readMetadata: vi.fn(async () => []),
    writeMetadata: vi.fn(async () => undefined),
    saveImage: vi.fn(async (folder: string, fileName: string) => `${folder}\\${fileName}`),
    setWallpaper: vi.fn(async (): Promise<ApplyOutcome> => ({ kind: 'applied' })),
    listImageFiles: vi.fn(async () => ['2026-08-16_Sample place.jpg']),
    deleteImage: vi.fn(async () => undefined),
    renameImage: vi.fn(async () => undefined),
    readState: vi.fn(async () => null),
    writeState: vi.fn(async () => undefined),
    ...overrides,
  };
}

// The file a refresh saves a date's image under, and what `storedEntry` records.
const savedName = (date: string) => `${date}_Place ${date}.jpg`;

const storedEntry = (date: string): StoredImageMetadata => ({
  date,
  title: `Title ${date}`,
  description: `Place ${date}`,
  copyright: '© Someone',
  copyrightlink: `https://www.bing.com/search?q=${date}`,
  fileName: savedName(date),
});

// Bing's answer for a single day, as an `HPImageArchive` response.
const dayResponse = (date: string): HPImageArchiveResponse => ({
  images: [
    {
      startdate: date.replaceAll('-', ''),
      fullstartdate: `${date.replaceAll('-', '')}1200`,
      urlbase: `/th?id=OHR.Day${date.replaceAll('-', '')}_EN-US1234567890`,
      copyright: `Place ${date} (© Someone)`,
      copyrightlink: `https://www.bing.com/search?q=${date}`,
      title: `Title ${date}`,
    },
  ],
});

const fetchFor = (response: HPImageArchiveResponse) =>
  vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => response,
    arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
  }));

const eightStored = () =>
  ['2026-08-15', '2026-08-14', '2026-08-13', '2026-08-12', '2026-08-11', '2026-08-10', '2026-08-09', '2026-08-08'].map(
    storedEntry,
  );

// An in-memory data folder: metadata, image files and state persist across runs.
function memoryStore(entries: ReturnType<typeof storedEntry>[], selectedDate: string | null, lastHandledDailyDate?: string) {
  const store = {
    metadata: entries,
    files: new Set(entries.map((entry) => entry.fileName ?? `${entry.date}.jpg`)),
    state: (selectedDate || lastHandledDailyDate
      ? { ...(selectedDate ? { selectedDate } : {}), ...(lastHandledDailyDate ? { lastHandledDailyDate } : {}) }
      : null) as WallpaperState | null,
  };
  const deps: Partial<RunDailyUpdateDeps> = {
    readMetadata: vi.fn(async () => store.metadata),
    writeMetadata: vi.fn(async (_folder: string, written: ReturnType<typeof storedEntry>[]) => {
      store.metadata = written;
    }),
    saveImage: vi.fn(async (folder: string, fileName: string) => {
      store.files.add(fileName);
      return `${folder}\\${fileName}`;
    }),
    listImageFiles: vi.fn(async () => [...store.files]),
    deleteImage: vi.fn(async (_folder: string, fileName: string) => {
      store.files.delete(fileName);
    }),
    renameImage: vi.fn(async (_folder: string, from: string, to: string) => {
      store.files.delete(from);
      store.files.add(to);
    }),
    readState: vi.fn(async () => store.state),
    writeState: vi.fn(async (_folder: string, update: WallpaperStateUpdate) => {
      store.state = { ...store.state, ...update };
    }),
  };
  return { store, deps };
}

describe('runDailyUpdate', () => {
  it('fetches, stores, and sets today\'s image as the wallpaper', async () => {
    const deps = buildDeps();

    const result = await runDailyUpdate(deps);

    expect(deps.saveImage).toHaveBeenCalledWith(deps.dataFolder, '2026-08-16_Sample place.jpg', expect.any(ArrayBuffer));
    expect(deps.writeMetadata).toHaveBeenCalledWith(
      deps.dataFolder,
      expect.arrayContaining([expect.objectContaining({ date: '2026-08-16', title: 'Sample title' })]),
    );
    expect(deps.setWallpaper).toHaveBeenCalledWith('C:\\fake\\Pictures\\BingWallpapers\\2026-08-16_Sample place.jpg');
    expect(result.metadata.date).toBe('2026-08-16');
    expect(result.imagePath).toBe('C:\\fake\\Pictures\\BingWallpapers\\2026-08-16_Sample place.jpg');
  });

  it('prunes image files that dropped out of retained metadata', async () => {
    const deps = buildDeps({ listImageFiles: vi.fn(async () => ['2026-08-16_Sample place.jpg', '2026-08-01.jpg']) });

    await runDailyUpdate(deps);

    expect(deps.deleteImage).toHaveBeenCalledWith(deps.dataFolder, '2026-08-01.jpg');
    expect(deps.deleteImage).not.toHaveBeenCalledWith(deps.dataFolder, '2026-08-16_Sample place.jpg');
  });

  it('applies a new daily image with daily auto-refresh on and records it as selected and handled', async () => {
    const deps = buildDeps({ dailyAutoRefresh: true });

    const result = await runDailyUpdate(deps);

    expect(deps.setWallpaper).toHaveBeenCalledWith('C:\\fake\\Pictures\\BingWallpapers\\2026-08-16_Sample place.jpg');
    expect(deps.writeState).toHaveBeenCalledWith(deps.dataFolder, { selectedDate: '2026-08-16', lastHandledDailyDate: '2026-08-16' });
    expect(result.wallpaperChanged).toBe(true);
  });

  it('records no selection when a newer apply superseded the refresh apply', async () => {
    const deps = buildDeps({ setWallpaper: vi.fn(async (): Promise<ApplyOutcome> => ({ kind: 'superseded' })) });

    const result = await runDailyUpdate(deps);

    expect(deps.setWallpaper).toHaveBeenCalledWith('C:\\fake\\Pictures\\BingWallpapers\\2026-08-16_Sample place.jpg');
    expect(deps.writeState).not.toHaveBeenCalledWith(deps.dataFolder, expect.objectContaining({ selectedDate: expect.anything() }));
    expect(result.wallpaperChanged).toBe(false);
  });

  it('fails with the typed apply error and keeps the last applied selection when the apply fails', async () => {
    const deps = buildDeps({
      setWallpaper: vi.fn(async (): Promise<ApplyOutcome> => ({ kind: 'error', error: 'os-rejected', code: 1813 })),
    });

    const rejection = await runDailyUpdate(deps).catch((error: unknown) => error);

    expect(rejection).toBeInstanceOf(ApplyFailedError);
    expect((rejection as ApplyFailedError).outcome).toEqual({ kind: 'error', error: 'os-rejected', code: 1813 });
    expect(deps.writeState).not.toHaveBeenCalled();
  });

  it('downloads UHD images when no resolution override is set', async () => {
    const deps = buildDeps();

    await runDailyUpdate(deps);

    expect(deps.fetchImpl).toHaveBeenCalledWith(expect.stringContaining('_UHD.jpg'), expect.anything());
  });

  it('requests the overridden resolution instead of UHD', async () => {
    const deps = buildDeps({ resolutionOverride: '1280x720' });

    await runDailyUpdate(deps);

    expect(deps.fetchImpl).toHaveBeenCalledWith(expect.stringContaining('_1280x720.jpg'), expect.anything());
  });

  it('fetches and stores the image but leaves the wallpaper alone when daily auto-refresh is off', async () => {
    const deps = buildDeps({ dailyAutoRefresh: false });

    const result = await runDailyUpdate(deps);

    expect(deps.saveImage).toHaveBeenCalledWith(deps.dataFolder, '2026-08-16_Sample place.jpg', expect.any(ArrayBuffer));
    expect(deps.setWallpaper).not.toHaveBeenCalled();
    expect(deps.writeState).toHaveBeenCalledTimes(1);
    expect(deps.writeState).toHaveBeenCalledWith(deps.dataFolder, { lastHandledDailyDate: '2026-08-16' });
    expect(result.wallpaperChanged).toBe(false);
  });

  it('backfills every image Bing returns, not just the newest', async () => {
    const deps = buildDeps({
      fetchImpl: vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => multiDayResponse,
        arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
      })),
      readMetadata: vi.fn(async () => []),
      listImageFiles: vi.fn(async () => []),
    });

    const result = await runDailyUpdate(deps);

    expect(deps.saveImage).toHaveBeenCalledWith(deps.dataFolder, '2026-08-16_Newest place.jpg', expect.any(ArrayBuffer));
    expect(deps.saveImage).toHaveBeenCalledWith(deps.dataFolder, '2026-08-15_Middle place.jpg', expect.any(ArrayBuffer));
    expect(deps.saveImage).toHaveBeenCalledWith(deps.dataFolder, '2026-08-14_Oldest place.jpg', expect.any(ArrayBuffer));
    expect(deps.writeMetadata).toHaveBeenCalledWith(
      deps.dataFolder,
      expect.arrayContaining([
        expect.objectContaining({ date: '2026-08-16' }),
        expect.objectContaining({ date: '2026-08-15' }),
        expect.objectContaining({ date: '2026-08-14' }),
      ]),
    );
    expect(result.metadata.date).toBe('2026-08-16');
  });

  it('stores backfilled images newest first', async () => {
    const deps = buildDeps({
      fetchImpl: vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => multiDayResponse,
        arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
      })),
      readMetadata: vi.fn(async () => []),
      listImageFiles: vi.fn(async () => []),
    });

    await runDailyUpdate(deps);

    const writtenEntries = (deps.writeMetadata as ReturnType<typeof vi.fn>).mock.calls[0][1] as { date: string }[];
    expect(writtenEntries.map((entry) => entry.date)).toEqual(['2026-08-16', '2026-08-15', '2026-08-14']);
  });

  it('does not re-download images that are already stored', async () => {
    const deps = buildDeps({
      fetchImpl: vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => multiDayResponse,
        arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
      })),
      readMetadata: vi.fn(async () => [
        { date: '2026-08-15', title: 'Middle title', description: 'Middle place', copyright: '© Someone', copyrightlink: 'https://www.bing.com/search?q=middle' },
        { date: '2026-08-14', title: 'Oldest title', description: 'Oldest place', copyright: '© Someone', copyrightlink: 'https://www.bing.com/search?q=oldest' },
      ]),
      listImageFiles: vi.fn(async () => ['2026-08-15.jpg', '2026-08-14.jpg']),
    });

    await runDailyUpdate(deps);

    expect(deps.saveImage).toHaveBeenCalledTimes(1);
    expect(deps.saveImage).toHaveBeenCalledWith(deps.dataFolder, '2026-08-16_Newest place.jpg', expect.any(ArrayBuffer));
  });

  it('re-downloads a stored date whose image Bing now dates differently, e.g. one stored a day early', async () => {
    const deps = buildDeps({
      fetchImpl: vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => multiDayResponse,
        arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
      })),
      readMetadata: vi.fn(async () => [
        { date: '2026-08-15', title: 'Newest title', description: 'Newest place', copyright: '© Someone', copyrightlink: 'https://www.bing.com/search?q=newest' },
        { date: '2026-08-14', title: 'Oldest title', description: 'Oldest place', copyright: '© Someone', copyrightlink: 'https://www.bing.com/search?q=oldest' },
      ]),
      listImageFiles: vi.fn(async () => ['2026-08-16_Newest place.jpg', '2026-08-15_Middle place.jpg', '2026-08-15.jpg', '2026-08-14.jpg']),
    });

    await runDailyUpdate(deps);

    expect(deps.saveImage).toHaveBeenCalledTimes(2);
    expect(deps.saveImage).toHaveBeenCalledWith(deps.dataFolder, '2026-08-16_Newest place.jpg', expect.any(ArrayBuffer));
    expect(deps.saveImage).toHaveBeenCalledWith(deps.dataFolder, '2026-08-15_Middle place.jpg', expect.any(ArrayBuffer));
    expect(deps.writeMetadata).toHaveBeenLastCalledWith(deps.dataFolder, [
      expect.objectContaining({ date: '2026-08-16', title: 'Newest title' }),
      expect.objectContaining({ date: '2026-08-15', title: 'Middle title' }),
      expect.objectContaining({ date: '2026-08-14', title: 'Oldest title' }),
    ]);
  });

  it('re-applies the selected date when its image was re-downloaded and daily auto-refresh is off', async () => {
    const deps = buildDeps({
      fetchImpl: vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => multiDayResponse,
        arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
      })),
      dailyAutoRefresh: false,
      readMetadata: vi.fn(async () => [
        { date: '2026-08-15', title: 'Newest title', description: 'Newest place', copyright: '© Someone', copyrightlink: 'https://www.bing.com/search?q=newest' },
      ]),
      readState: vi.fn(async () => ({ selectedDate: '2026-08-15' })),
      listImageFiles: vi.fn(async () => ['2026-08-16_Newest place.jpg', '2026-08-15_Middle place.jpg', '2026-08-15.jpg', '2026-08-14_Oldest place.jpg']),
    });

    await runDailyUpdate(deps);

    expect(deps.setWallpaper).toHaveBeenCalledTimes(1);
    expect(deps.setWallpaper).toHaveBeenCalledWith('C:\\fake\\Pictures\\BingWallpapers\\2026-08-15_Middle place.jpg');
  });

  it('leaves the wallpaper alone when daily auto-refresh is off and the selected date kept its image', async () => {
    const deps = buildDeps({
      fetchImpl: vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => multiDayResponse,
        arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
      })),
      dailyAutoRefresh: false,
      readMetadata: vi.fn(async () => [
        { date: '2026-08-15', title: 'Middle title', description: 'Middle place', copyright: '© Someone', copyrightlink: 'https://www.bing.com/search?q=middle' },
      ]),
      readState: vi.fn(async () => ({ selectedDate: '2026-08-15' })),
      listImageFiles: vi.fn(async () => ['2026-08-16_Newest place.jpg', '2026-08-15.jpg', '2026-08-14_Oldest place.jpg']),
    });

    await runDailyUpdate(deps);

    expect(deps.setWallpaper).not.toHaveBeenCalled();
  });

  it('downloads every image in parallel and applies the target as soon as it lands', async () => {
    const gated = gatedFetch(multiDayResponse);
    const deps = buildDeps({ fetchImpl: gated.fetchImpl, listImageFiles: vi.fn(async () => []) });

    const run = runDailyUpdate(deps);

    await vi.waitFor(() => expect(gated.imageRequests()).toBe(3));
    expect(deps.setWallpaper).not.toHaveBeenCalled();

    gated.gateFor('Newest').resolve(new Uint8Array([1]).buffer);
    await vi.waitFor(() =>
      expect(deps.setWallpaper).toHaveBeenCalledWith('C:\\fake\\Pictures\\BingWallpapers\\2026-08-16_Newest place.jpg'),
    );
    expect(deps.writeMetadata).not.toHaveBeenCalled();

    gated.gateFor('Middle').resolve(new Uint8Array([2]).buffer);
    gated.gateFor('Oldest').resolve(new Uint8Array([3]).buffer);
    await run;

    expect(deps.setWallpaper).toHaveBeenCalledTimes(1);
    const writtenEntries = (deps.writeMetadata as ReturnType<typeof vi.fn>).mock.calls[0][1] as { date: string }[];
    expect(writtenEntries.map((entry) => entry.date)).toEqual(['2026-08-16', '2026-08-15', '2026-08-14']);
  });

  it('saves no file for an image whose download fails', async () => {
    const gated = gatedFetch(multiDayResponse);
    const deps = buildDeps({ fetchImpl: gated.fetchImpl, listImageFiles: vi.fn(async () => []) });
    gated.gateFor('Newest').resolve(new Uint8Array([1]).buffer);
    gated.gateFor('Middle').reject(new Error('connection reset'));
    gated.gateFor('Oldest').resolve(new Uint8Array([3]).buffer);

    await runDailyUpdate(deps).catch(() => undefined);

    expect(deps.saveImage).not.toHaveBeenCalledWith(deps.dataFolder, '2026-08-15_Middle place.jpg', expect.anything());
    expect(deps.saveImage).toHaveBeenCalledWith(deps.dataFolder, '2026-08-16_Newest place.jpg', expect.any(ArrayBuffer));
  });

  it('still applies the target, saves the rest and reports the dates that failed when a non-target download fails', async () => {
    const gated = gatedFetch(multiDayResponse);
    const deps = buildDeps({
      fetchImpl: gated.fetchImpl,
      replaceExisting: true,
      readMetadata: vi.fn(async () => [
        { date: '2026-08-15', title: 'Old market title', description: 'Old place', copyright: '© Someone', copyrightlink: 'https://www.bing.com/search?q=old' },
      ]),
      listImageFiles: vi.fn(async () => ['2026-08-16_Newest place.jpg', '2026-08-15.jpg', '2026-08-14_Oldest place.jpg']),
    });
    gated.gateFor('Newest').resolve(new Uint8Array([1]).buffer);
    gated.gateFor('Middle').reject(new Error('connection reset'));
    gated.gateFor('Oldest').resolve(new Uint8Array([3]).buffer);

    const result = await runDailyUpdate(deps);

    expect(deps.setWallpaper).toHaveBeenCalledWith('C:\\fake\\Pictures\\BingWallpapers\\2026-08-16_Newest place.jpg');
    expect(deps.writeState).toHaveBeenCalledWith(deps.dataFolder, { selectedDate: '2026-08-16' });
    expect(result.failedDates).toEqual(['2026-08-15']);
    const writtenEntries = (deps.writeMetadata as ReturnType<typeof vi.fn>).mock.calls[0][1] as { date: string }[];
    expect(writtenEntries.map((entry) => entry.date)).toEqual(['2026-08-16', '2026-08-14']);
    expect(deps.deleteImage).toHaveBeenCalledWith(deps.dataFolder, '2026-08-15.jpg');
    expect(deps.deleteImage).toHaveBeenCalledTimes(1);
  });

  it('applies nothing and fails when the target download fails', async () => {
    const gated = gatedFetch(multiDayResponse);
    const deps = buildDeps({ fetchImpl: gated.fetchImpl, listImageFiles: vi.fn(async () => []) });
    gated.gateFor('Newest').reject(new Error('connection reset'));
    gated.gateFor('Middle').resolve(new Uint8Array([2]).buffer);
    gated.gateFor('Oldest').resolve(new Uint8Array([3]).buffer);

    await expect(runDailyUpdate(deps)).rejects.toThrow('connection reset');

    expect(deps.setWallpaper).not.toHaveBeenCalled();
    expect(deps.writeState).not.toHaveBeenCalled();
  });

  it('leaves no download failure unhandled while it is still choosing the target', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      const gated = gatedFetch(multiDayResponse);
      const deps = buildDeps({
        fetchImpl: gated.fetchImpl,
        replaceExisting: true,
        dailyAutoRefresh: false,
        readState: vi.fn(async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
          throw new Error('state unreadable');
        }),
      });
      gated.gateFor('Newest').resolve(new Uint8Array([1]).buffer);
      gated.gateFor('Middle').reject(new Error('connection reset'));
      gated.gateFor('Oldest').resolve(new Uint8Array([3]).buffer);

      await expect(runDailyUpdate(deps)).rejects.toThrow('state unreadable');
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('never prunes the image currently applied, and keeps its entry when its re-download fails', async () => {
    const gated = gatedFetch(multiDayResponse);
    const deps = buildDeps({
      fetchImpl: gated.fetchImpl,
      replaceExisting: true,
      dailyAutoRefresh: false,
      readState: vi.fn(async () => ({ selectedDate: '2026-08-15' })),
      readMetadata: vi.fn(async () => [
        { date: '2026-08-15', title: 'Old market title', description: 'Old place', copyright: '© Someone', copyrightlink: 'https://www.bing.com/search?q=old' },
      ]),
      listImageFiles: vi.fn(async () => ['2026-08-16_Newest place.jpg', '2026-08-15.jpg', '2026-08-14_Oldest place.jpg']),
    });
    gated.gateFor('Newest').resolve(new Uint8Array([1]).buffer);
    gated.gateFor('Middle').reject(new Error('connection reset'));
    gated.gateFor('Oldest').resolve(new Uint8Array([3]).buffer);

    await expect(runDailyUpdate(deps)).rejects.toThrow('connection reset');

    expect(deps.setWallpaper).not.toHaveBeenCalled();
    const writtenEntries = (deps.writeMetadata as ReturnType<typeof vi.fn>).mock.calls[0][1] as { date: string; title: string }[];
    expect(writtenEntries.map((entry) => entry.date)).toEqual(['2026-08-16', '2026-08-15', '2026-08-14']);
    expect(writtenEntries.find((entry) => entry.date === '2026-08-15')?.title).toBe('Old market title');
    expect(deps.deleteImage).not.toHaveBeenCalled();
  });

  describe('abort', () => {
    it('writes no files, metadata or state and applies nothing once aborted mid-download', async () => {
      const gated = gatedFetch(multiDayResponse);
      const controller = new AbortController();
      const deps = buildDeps({ fetchImpl: gated.fetchImpl, listImageFiles: vi.fn(async () => []), signal: controller.signal });

      const run = runDailyUpdate(deps);
      await vi.waitFor(() => expect(gated.imageRequests()).toBe(3));
      controller.abort();
      gated.gateFor('Newest').resolve(new Uint8Array([1]).buffer);
      gated.gateFor('Middle').resolve(new Uint8Array([2]).buffer);
      gated.gateFor('Oldest').resolve(new Uint8Array([3]).buffer);

      await expect(run).rejects.toThrow();
      expect(deps.saveImage).not.toHaveBeenCalled();
      expect(deps.setWallpaper).not.toHaveBeenCalled();
      expect(deps.writeState).not.toHaveBeenCalled();
      expect(deps.writeMetadata).not.toHaveBeenCalled();
      expect(deps.deleteImage).not.toHaveBeenCalled();
    });

    it('settles without waiting for downloads that ignore the abort', async () => {
      const gated = gatedFetch(multiDayResponse);
      const controller = new AbortController();
      const deps = buildDeps({ fetchImpl: gated.fetchImpl, listImageFiles: vi.fn(async () => []), signal: controller.signal });

      const run = runDailyUpdate(deps);
      await vi.waitFor(() => expect(gated.imageRequests()).toBe(3));
      controller.abort();

      await expect(run).rejects.toThrow();
    });

    it('saves no more images and no metadata when aborted after the target was applied', async () => {
      const gated = gatedFetch(multiDayResponse);
      const controller = new AbortController();
      const deps = buildDeps({ fetchImpl: gated.fetchImpl, listImageFiles: vi.fn(async () => []), signal: controller.signal });

      const run = runDailyUpdate(deps);
      gated.gateFor('Newest').resolve(new Uint8Array([1]).buffer);
      await vi.waitFor(() => expect(deps.setWallpaper).toHaveBeenCalledTimes(1));
      controller.abort();
      gated.gateFor('Middle').resolve(new Uint8Array([2]).buffer);
      gated.gateFor('Oldest').resolve(new Uint8Array([3]).buffer);

      await expect(run).rejects.toThrow();
      expect(deps.saveImage).toHaveBeenCalledTimes(1);
      expect(deps.writeMetadata).not.toHaveBeenCalled();
      expect(deps.deleteImage).not.toHaveBeenCalled();
    });

    it('does not settle until an apply already sent and its state write have settled', async () => {
      const gated = gatedFetch(sampleResponse);
      const controller = new AbortController();
      const applying = deferred<ApplyOutcome>();
      const events: string[] = [];
      const deps = buildDeps({
        fetchImpl: gated.fetchImpl,
        signal: controller.signal,
        setWallpaper: vi.fn(() => applying.promise),
        writeState: vi.fn(async () => {
          events.push('state written');
        }),
      });

      const run = runDailyUpdate(deps).then(
        () => events.push('settled'),
        () => events.push('settled'),
      );
      gated.gateFor('Sample').resolve(new Uint8Array([1]).buffer);
      await vi.waitFor(() => expect(deps.setWallpaper).toHaveBeenCalledTimes(1));
      controller.abort();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(events).toEqual([]);

      applying.resolve({ kind: 'applied' });
      await run;

      expect(events).toEqual(['state written', 'settled']);
      expect(deps.writeState).toHaveBeenCalledWith(deps.dataFolder, { selectedDate: '2026-08-16', lastHandledDailyDate: '2026-08-16' });
      expect(deps.writeMetadata).not.toHaveBeenCalled();
    });

    it('passes the abort signal on to every request', async () => {
      const controller = new AbortController();
      const deps = buildDeps({ signal: controller.signal });

      await runDailyUpdate(deps);

      for (const call of (deps.fetchImpl as ReturnType<typeof vi.fn>).mock.calls) {
        expect(call[1]).toEqual({ signal: controller.signal });
      }
    });
  });

  describe('market switch (replaceExisting)', () => {
    function switchDeps(overrides: Partial<RunDailyUpdateDeps>) {
      return buildDeps({
        fetchImpl: vi.fn(async () => ({
          ok: true,
          status: 200,
          json: async () => multiDayResponse,
          arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
        })),
        replaceExisting: true,
        readMetadata: vi.fn(async () => [
          { date: '2026-08-15', title: 'Old market title', description: 'Old place', copyright: '© Someone', copyrightlink: 'https://www.bing.com/search?q=old' },
        ]),
        listImageFiles: vi.fn(async () => ['2026-08-15.jpg']),
        ...overrides,
      });
    }

    it('re-applies the selected date\'s new image when daily auto-refresh is off', async () => {
      const deps = switchDeps({ dailyAutoRefresh: false, readState: vi.fn(async () => ({ selectedDate: '2026-08-15' })) });

      const result = await runDailyUpdate(deps);

      expect(deps.setWallpaper).toHaveBeenCalledTimes(1);
      expect(deps.setWallpaper).toHaveBeenCalledWith('C:\\fake\\Pictures\\BingWallpapers\\2026-08-15_Middle place.jpg');
      expect(deps.writeState).toHaveBeenCalledWith(deps.dataFolder, { selectedDate: '2026-08-15' });
      expect(result.wallpaperChanged).toBe(true);
    });

    it('applies the newest image when auto-refresh is off and the selected date is not in the new market', async () => {
      const deps = switchDeps({ dailyAutoRefresh: false, readState: vi.fn(async () => ({ selectedDate: '2026-08-01' })) });

      await runDailyUpdate(deps);

      expect(deps.setWallpaper).toHaveBeenCalledTimes(1);
      expect(deps.setWallpaper).toHaveBeenCalledWith('C:\\fake\\Pictures\\BingWallpapers\\2026-08-16_Newest place.jpg');
      expect(deps.writeState).toHaveBeenCalledWith(deps.dataFolder, { selectedDate: '2026-08-16' });
    });

    it('re-applies the selected date\'s new image when daily auto-refresh is on, even with a new daily image', async () => {
      const deps = switchDeps({
        dailyAutoRefresh: true,
        readState: vi.fn(async () => ({ selectedDate: '2026-08-15', lastHandledDailyDate: '2026-08-15' })),
      });

      await runDailyUpdate(deps);

      expect(deps.setWallpaper).toHaveBeenCalledTimes(1);
      expect(deps.setWallpaper).toHaveBeenCalledWith('C:\\fake\\Pictures\\BingWallpapers\\2026-08-15_Middle place.jpg');
      expect(deps.writeState).toHaveBeenCalledWith(deps.dataFolder, { lastHandledDailyDate: '2026-08-16' });
      expect(deps.writeState).toHaveBeenCalledWith(deps.dataFolder, { selectedDate: '2026-08-15' });
    });
  });

  describe('keeping the selected wallpaper in history', () => {
    // The `count` dates up to and including `newest`, newest first.
    const datesUpTo = (newest: string, count: number) =>
      Array.from({ length: count }, (_, back) => {
        const day = new Date(`${newest}T00:00:00Z`);
        day.setUTCDate(day.getUTCDate() - back);
        return day.toISOString().slice(0, 10);
      });

    // Bing's 8-day window ending at `newest`, as an `HPImageArchive` response.
    const windowResponse = (newest: string): HPImageArchiveResponse => ({
      images: datesUpTo(newest, 8).flatMap((date) => dayResponse(date).images),
    });

    const writtenDates = (deps: RunDailyUpdateDeps) =>
      ((deps.writeMetadata as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[1] as { date: string }[]).map(
        (entry) => entry.date,
      );

    it('keeps the selected oldest entry on top of the newest 8 when auto-refresh is off', async () => {
      const memory = memoryStore(eightStored(), '2026-08-08');
      const deps = buildDeps({ ...memory.deps, dailyAutoRefresh: false, fetchImpl: fetchFor(dayResponse('2026-08-16')) });

      const result = await runDailyUpdate(deps);

      expect(writtenDates(deps)).toEqual([
        '2026-08-16', '2026-08-15', '2026-08-14', '2026-08-13', '2026-08-12', '2026-08-11', '2026-08-10', '2026-08-09',
        '2026-08-08',
      ]);
      expect(memory.store.metadata.at(-1)).toEqual(storedEntry('2026-08-08'));
      expect(deps.deleteImage).not.toHaveBeenCalledWith(deps.dataFolder, savedName('2026-08-08'));
      expect(deps.setWallpaper).not.toHaveBeenCalled();
      expect(result.wallpaperChanged).toBe(false);
    });

    it('keeps the selected entry over several back-to-back refreshes, at 9 entries', async () => {
      const memory = memoryStore(eightStored(), '2026-08-08');

      for (const date of ['2026-08-16', '2026-08-17', '2026-08-18']) {
        await runDailyUpdate(buildDeps({ ...memory.deps, dailyAutoRefresh: false, fetchImpl: fetchFor(dayResponse(date)) }));
      }

      expect(memory.store.metadata.map((entry) => entry.date)).toEqual([
        '2026-08-18', '2026-08-17', '2026-08-16', '2026-08-15', '2026-08-14', '2026-08-13', '2026-08-12', '2026-08-11',
        '2026-08-08',
      ]);
      expect(memory.store.files.has(savedName('2026-08-08'))).toBe(true);
      expect(memory.deps.deleteImage).toHaveBeenCalledWith(expect.any(String), savedName('2026-08-10'));
    });

    it('keeps history at 8 when the selected date is among the newest 8', async () => {
      const memory = memoryStore(eightStored(), '2026-08-12');
      const deps = buildDeps({ ...memory.deps, dailyAutoRefresh: false, fetchImpl: fetchFor(dayResponse('2026-08-16')) });

      await runDailyUpdate(deps);

      expect(writtenDates(deps)).toEqual([
        '2026-08-16', '2026-08-15', '2026-08-14', '2026-08-13', '2026-08-12', '2026-08-11', '2026-08-10', '2026-08-09',
      ]);
      expect(deps.deleteImage).toHaveBeenCalledWith(deps.dataFolder, savedName('2026-08-08'));
    });

    it('trims the old pick once daily auto-refresh applies the new image', async () => {
      const memory = memoryStore(eightStored(), '2026-08-08');
      const deps = buildDeps({ ...memory.deps, dailyAutoRefresh: true, fetchImpl: fetchFor(dayResponse('2026-08-16')) });

      const result = await runDailyUpdate(deps);

      expect(deps.setWallpaper).toHaveBeenCalledWith('C:\\fake\\Pictures\\BingWallpapers\\2026-08-16_Place 2026-08-16.jpg');
      expect(memory.store.state).toEqual({ selectedDate: '2026-08-16', lastHandledDailyDate: '2026-08-16' });
      expect(writtenDates(deps)).toHaveLength(8);
      expect(writtenDates(deps)).not.toContain('2026-08-08');
      expect(deps.deleteImage).toHaveBeenCalledWith(deps.dataFolder, savedName('2026-08-08'));
      expect(result.wallpaperChanged).toBe(true);
    });

    it('trims the old entry normally once another date is selected', async () => {
      const memory = memoryStore(eightStored(), '2026-08-08');
      await runDailyUpdate(buildDeps({ ...memory.deps, dailyAutoRefresh: false, fetchImpl: fetchFor(dayResponse('2026-08-16')) }));
      memory.store.state = { selectedDate: '2026-08-14' };

      const deps = buildDeps({ ...memory.deps, dailyAutoRefresh: false, fetchImpl: fetchFor(dayResponse('2026-08-17')) });
      await runDailyUpdate(deps);

      expect(writtenDates(deps)).toEqual([
        '2026-08-17', '2026-08-16', '2026-08-15', '2026-08-14', '2026-08-13', '2026-08-12', '2026-08-11', '2026-08-10',
      ]);
      expect(deps.deleteImage).toHaveBeenCalledWith(deps.dataFolder, savedName('2026-08-09'));
      expect(deps.deleteImage).toHaveBeenCalledWith(deps.dataFolder, savedName('2026-08-08'));
    });

    it('re-applies on a market switch as before and keeps whatever ends up selected', async () => {
      const memory = memoryStore(eightStored(), '2026-08-08');
      const deps = buildDeps({
        ...memory.deps,
        dailyAutoRefresh: false,
        replaceExisting: true,
        fetchImpl: fetchFor(multiDayResponse),
      });

      await runDailyUpdate(deps);

      expect(deps.setWallpaper).toHaveBeenCalledTimes(1);
      expect(deps.setWallpaper).toHaveBeenCalledWith('C:\\fake\\Pictures\\BingWallpapers\\2026-08-16_Newest place.jpg');
      expect(memory.store.state).toEqual({ selectedDate: '2026-08-16', lastHandledDailyDate: '2026-08-16' });
      expect(writtenDates(deps)).toHaveLength(8);
      expect(writtenDates(deps)[0]).toBe('2026-08-16');
      expect(deps.deleteImage).toHaveBeenCalledWith(deps.dataFolder, savedName('2026-08-08'));
    });

    it('keeps the old selection on a market switch whose apply was superseded', async () => {
      const memory = memoryStore(eightStored(), '2026-08-08');
      const deps = buildDeps({
        ...memory.deps,
        dailyAutoRefresh: false,
        replaceExisting: true,
        fetchImpl: fetchFor(multiDayResponse),
        setWallpaper: vi.fn(async (): Promise<ApplyOutcome> => ({ kind: 'superseded' })),
      });

      await runDailyUpdate(deps);

      expect(memory.store.state).toEqual({ selectedDate: '2026-08-08', lastHandledDailyDate: '2026-08-16' });
      expect(writtenDates(deps)).toHaveLength(9);
      expect(writtenDates(deps).at(-1)).toBe('2026-08-08');
      expect(deps.deleteImage).not.toHaveBeenCalledWith(deps.dataFolder, savedName('2026-08-08'));
    });

    it('keeps an entry selected while the trimmed metadata was being written', async () => {
      const memory = memoryStore(eightStored(), '2026-08-12');
      const write = memory.deps.writeMetadata!;
      const writeMetadata = vi.fn(async (folder: string, written: ReturnType<typeof storedEntry>[]) => {
        // An explicit selection of the oldest entry lands while the first write is under way.
        if (writeMetadata.mock.calls.length === 1) {
          memory.store.state = { selectedDate: '2026-08-08' };
        }
        await write(folder, written);
      });
      const deps = buildDeps({
        ...memory.deps,
        writeMetadata,
        dailyAutoRefresh: false,
        fetchImpl: fetchFor(dayResponse('2026-08-16')),
      });

      await runDailyUpdate(deps);

      expect(memory.store.metadata.map((entry) => entry.date)).toEqual([
        '2026-08-16', '2026-08-15', '2026-08-14', '2026-08-13', '2026-08-12', '2026-08-11', '2026-08-10', '2026-08-09',
        '2026-08-08',
      ]);
      expect(memory.store.files.has(savedName('2026-08-08'))).toBe(true);
      expect(deps.deleteImage).not.toHaveBeenCalled();
    });

    it('trims to 8 when there is no saved state', async () => {
      const memory = memoryStore(eightStored(), null);
      const deps = buildDeps({ ...memory.deps, dailyAutoRefresh: false, fetchImpl: fetchFor(dayResponse('2026-08-16')) });

      await runDailyUpdate(deps);

      expect(writtenDates(deps)).toHaveLength(8);
      expect(writtenDates(deps)).not.toContain('2026-08-08');
      expect(deps.deleteImage).toHaveBeenCalledWith(deps.dataFolder, savedName('2026-08-08'));
    });

    it('keeps the selected entry when another download in the run fails', async () => {
      const gated = gatedFetch(multiDayResponse);
      const memory = memoryStore(eightStored().slice(2).concat(storedEntry('2026-08-01')), '2026-08-01');
      const deps = buildDeps({ ...memory.deps, dailyAutoRefresh: false, fetchImpl: gated.fetchImpl });
      gated.gateFor('Newest').resolve(new Uint8Array([1]).buffer);
      gated.gateFor('Middle').reject(new Error('connection reset'));
      gated.gateFor('Oldest').resolve(new Uint8Array([3]).buffer);

      const result = await runDailyUpdate(deps);

      expect(result.failedDates).toEqual(['2026-08-15']);
      expect(writtenDates(deps)).toContain('2026-08-01');
      expect(deps.deleteImage).not.toHaveBeenCalledWith(deps.dataFolder, savedName('2026-08-01'));
    });

    it('keeps the selected entry whose own re-download failed when its image is already on disk', async () => {
      const gated = gatedFetch(multiDayResponse);
      const memory = memoryStore(eightStored(), '2026-08-15');
      const deps = buildDeps({ ...memory.deps, dailyAutoRefresh: false, replaceExisting: true, fetchImpl: gated.fetchImpl });
      gated.gateFor('Newest').resolve(new Uint8Array([1]).buffer);
      gated.gateFor('Middle').reject(new Error('connection reset'));
      gated.gateFor('Oldest').resolve(new Uint8Array([3]).buffer);

      await expect(runDailyUpdate(deps)).rejects.toThrow('connection reset');

      expect(deps.setWallpaper).not.toHaveBeenCalled();
      expect(writtenDates(deps)).toContain('2026-08-15');
      expect(memory.store.metadata.find((entry) => entry.date === '2026-08-15')).toEqual(storedEntry('2026-08-15'));
      expect(deps.deleteImage).not.toHaveBeenCalledWith(deps.dataFolder, savedName('2026-08-15'));
    });

    describe('with keep all wallpapers on', () => {
      const savedDates = (deps: Partial<RunDailyUpdateDeps>) =>
        (deps.saveImage as ReturnType<typeof vi.fn>).mock.calls.map(([, fileName]) => (fileName as string).slice(0, 10));

      it('stores all 8 images Bing returns into an empty folder', async () => {
        const memory = memoryStore([], null);
        const deps = buildDeps({ ...memory.deps, keepAllWallpapers: true, fetchImpl: fetchFor(windowResponse('2026-08-18')) });

        await runDailyUpdate(deps);

        expect(writtenDates(deps)).toEqual(datesUpTo('2026-08-18', 8));
        expect([...memory.store.files].sort()).toEqual(datesUpTo('2026-08-18', 8).map(savedName).sort());
      });

      it('adds only the dates Bing moved on by and keeps every stored entry and image', async () => {
        const memory = memoryStore(eightStored(), '2026-08-15');
        const deps = buildDeps({ ...memory.deps, keepAllWallpapers: true, fetchImpl: fetchFor(windowResponse('2026-08-18')) });

        await runDailyUpdate(deps);

        expect(deps.saveImage).toHaveBeenCalledTimes(3);
        expect(writtenDates(deps)).toEqual(datesUpTo('2026-08-18', 11));
        expect(deps.deleteImage).not.toHaveBeenCalled();
        expect([...memory.store.files].sort()).toEqual(
          [...datesUpTo('2026-08-18', 3).map(savedName), ...datesUpTo('2026-08-15', 8).map(savedName)].sort(),
        );
      });

      it('removes no stored entry or image when a download fails, and reports the failed date', async () => {
        const memory = memoryStore(eightStored(), '2026-08-15');
        const succeed = fetchFor(windowResponse('2026-08-18'));
        // Every image downloads except 2026-08-12's, which is already stored, and the new 2026-08-17.
        const fetchImpl = vi.fn(async (url: string) =>
          /OHR\.Day2026081[27]_/.test(url) ? Promise.reject(new Error('connection reset')) : succeed(),
        );
        const deps = buildDeps({ ...memory.deps, keepAllWallpapers: true, replaceExisting: true, fetchImpl });

        const result = await runDailyUpdate(deps);

        expect(result.failedDates.sort()).toEqual(['2026-08-12', '2026-08-17']);
        expect(writtenDates(deps)).toEqual(datesUpTo('2026-08-18', 11).filter((date) => date !== '2026-08-17'));
        expect(memory.store.metadata.find((entry) => entry.date === '2026-08-12')).toEqual(storedEntry('2026-08-12'));
        expect(memory.store.metadata.every((entry: StoredImageMetadata) => memory.store.files.has(entry.fileName!))).toBe(true);
        expect(deps.deleteImage).not.toHaveBeenCalled();
      });

      it('only grows history over back-to-back refreshes as the window slides, never re-downloading a stored date', async () => {
        const memory = memoryStore(eightStored(), '2026-08-15');
        const sizes: number[] = [];

        for (const newest of ['2026-08-16', '2026-08-17', '2026-08-19']) {
          await runDailyUpdate(buildDeps({ ...memory.deps, keepAllWallpapers: true, fetchImpl: fetchFor(windowResponse(newest)) }));
          sizes.push(memory.store.metadata.length);
        }

        expect(sizes).toEqual([9, 10, 12]);
        expect(memory.store.metadata.map((entry) => entry.date)).toEqual(datesUpTo('2026-08-19', 12));
        expect(savedDates(memory.deps).sort()).toEqual(['2026-08-16', '2026-08-17', '2026-08-18', '2026-08-19']);
        expect(memory.deps.deleteImage).not.toHaveBeenCalled();
      });

      it('re-downloads only Bing\'s dates on a market switch and leaves older archived entries untouched', async () => {
        const archive = datesUpTo('2026-08-15', 11).map(storedEntry);
        const memory = memoryStore(archive, '2026-08-15');
        const newMarket = windowResponse('2026-08-15');
        newMarket.images = newMarket.images.map((image) => ({ ...image, title: `New market ${image.startdate}` }));
        const deps = buildDeps({ ...memory.deps, keepAllWallpapers: true, replaceExisting: true, fetchImpl: fetchFor(newMarket) });

        await runDailyUpdate(deps);

        expect(savedDates(deps).sort()).toEqual(datesUpTo('2026-08-15', 8).sort());
        expect(writtenDates(deps)).toEqual(datesUpTo('2026-08-15', 11));
        expect(memory.store.metadata.find((entry) => entry.date === '2026-08-08')?.title).toBe('New market 20260808');
        expect(memory.store.metadata.slice(8)).toEqual(archive.slice(8));
        expect(deps.deleteImage).not.toHaveBeenCalled();
        expect([...memory.store.files].sort()).toEqual(datesUpTo('2026-08-15', 11).map(savedName).sort());
      });
    });

    describe('once keep all wallpapers is switched off', () => {
      it('trims 20 stored entries to the newest 8 plus the selected one and prunes the rest, with nothing new to download', async () => {
        const archive = datesUpTo('2026-08-18', 20);
        const memory = memoryStore(archive.map(storedEntry), '2026-08-01');
        const deps = buildDeps({ ...memory.deps, dailyAutoRefresh: false, fetchImpl: fetchFor(windowResponse('2026-08-18')) });

        await runDailyUpdate(deps);

        const kept = [...archive.slice(0, 8), '2026-08-01'];
        expect(deps.saveImage).not.toHaveBeenCalled();
        expect(writtenDates(deps)).toEqual(kept);
        expect(memory.store.metadata.at(-1)).toEqual(storedEntry('2026-08-01'));
        expect([...memory.store.files].sort()).toEqual(kept.map(savedName).sort());
        expect(deps.deleteImage).toHaveBeenCalledTimes(11);
        expect(deps.setWallpaper).not.toHaveBeenCalled();
      });
    });
  });

  describe('image file names', () => {
    // A recorded file name is the current scheme's name for the entry's location.
    const named = (date: string, title: string, fileName?: string) => ({
      date,
      title,
      description: fileName ? fileName.slice('YYYY-MM-DD_'.length, -'.jpg'.length) : `${title} place`,
      copyright: '© Someone',
      copyrightlink: 'https://www.bing.com/search?q=x',
      ...(fileName ? { fileName } : {}),
    });
    const writtenEntries = (deps: RunDailyUpdateDeps) =>
      (deps.writeMetadata as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[1] as { date: string; fileName?: string }[];

    it('applies an already stored image from its recorded file name and keeps that file', async () => {
      const deps = buildDeps({
        readMetadata: vi.fn(async () => [named('2026-08-16', 'Sample title', '2026-08-16_Sample place.jpg')]),
        listImageFiles: vi.fn(async () => ['2026-08-16_Sample place.jpg']),
      });

      const result = await runDailyUpdate(deps);

      const storedPath = path.join(deps.dataFolder, '2026-08-16_Sample place.jpg');
      expect(deps.saveImage).not.toHaveBeenCalled();
      expect(deps.setWallpaper).toHaveBeenCalledWith(storedPath);
      expect(result.imagePath).toBe(storedPath);
      expect(writtenEntries(deps)).toEqual([expect.objectContaining({ date: '2026-08-16', fileName: '2026-08-16_Sample place.jpg' })]);
      expect(deps.deleteImage).not.toHaveBeenCalled();
    });

    it('keeps the applied wallpaper by its recorded file name and prunes files no entry references', async () => {
      const deps = buildDeps({
        dailyAutoRefresh: false,
        readState: vi.fn(async () => ({ selectedDate: '2026-08-16' })),
        readMetadata: vi.fn(async () => [named('2026-08-16', 'Sample title', '2026-08-16_Sample place.jpg')]),
        listImageFiles: vi.fn(async () => ['2026-08-16_Sample place.jpg', '2026-08-16.jpg', '2026-08-10_Elsewhere.jpg']),
      });

      await runDailyUpdate(deps);

      expect(deps.deleteImage).toHaveBeenCalledWith(deps.dataFolder, '2026-08-16.jpg');
      expect(deps.deleteImage).toHaveBeenCalledWith(deps.dataFolder, '2026-08-10_Elsewhere.jpg');
      expect(deps.deleteImage).toHaveBeenCalledTimes(2);
    });

    it('keeps a selected entry whose re-download failed while its recorded file is on disk, and reports that file', async () => {
      const gated = gatedFetch(multiDayResponse);
      const deps = buildDeps({
        fetchImpl: gated.fetchImpl,
        replaceExisting: true,
        dailyAutoRefresh: false,
        readState: vi.fn(async () => ({ selectedDate: '2026-08-16' })),
        readMetadata: vi.fn(async () => [named('2026-08-16', 'Old market title', '2026-08-16_Old place.jpg')]),
        listImageFiles: vi.fn(async () => ['2026-08-16_Old place.jpg', '2026-08-15_Middle place.jpg', '2026-08-14_Oldest place.jpg']),
      });
      gated.gateFor('Newest').reject(new Error('connection reset'));
      gated.gateFor('Middle').resolve(new Uint8Array([2]).buffer);
      gated.gateFor('Oldest').resolve(new Uint8Array([3]).buffer);

      await expect(runDailyUpdate(deps)).rejects.toThrow('connection reset');

      expect(writtenEntries(deps)).toContainEqual(named('2026-08-16', 'Old market title', '2026-08-16_Old place.jpg'));
      expect(deps.deleteImage).not.toHaveBeenCalled();
    });

    it('records the new file name of a re-downloaded entry whose location changed, and prunes its old file', async () => {
      const deps = buildDeps({
        replaceExisting: true,
        readMetadata: vi.fn(async () => [named('2026-08-16', 'Old market title', '2026-08-16_Old place.jpg')]),
        listImageFiles: vi.fn(async () => ['2026-08-16_Old place.jpg', '2026-08-16_Sample place.jpg']),
      });

      await runDailyUpdate(deps);

      expect(deps.saveImage).toHaveBeenCalledWith(deps.dataFolder, '2026-08-16_Sample place.jpg', expect.any(ArrayBuffer));
      expect(writtenEntries(deps)).toEqual([
        expect.objectContaining({ date: '2026-08-16', title: 'Sample title', fileName: '2026-08-16_Sample place.jpg' }),
      ]);
      expect(deps.deleteImage).toHaveBeenCalledWith(deps.dataFolder, '2026-08-16_Old place.jpg');
      expect(deps.deleteImage).toHaveBeenCalledTimes(1);
    });
  });

  describe('naming stored images by date and location', () => {
    const DATES = ['2026-12-08', '2026-12-07', '2026-12-06', '2026-12-05', '2026-12-04', '2026-12-03', '2026-12-02', '2026-12-01'];

    // Bing's answer for the given dates, newest first, each with its own location.
    const responseFor = (locations: Record<string, string>): HPImageArchiveResponse => ({
      images: Object.entries(locations).map(([date, location]) => ({
        startdate: date.replaceAll('-', ''),
        fullstartdate: `${date.replaceAll('-', '')}1200`,
        urlbase: `/th?id=OHR.Day${date.replaceAll('-', '')}_EN-US1234567890`,
        copyright: `${location} (© Someone)`,
        copyrightlink: `https://www.bing.com/search?q=${date}`,
        title: `Title ${date}`,
      })),
    });

    const fetchFor = (response: HPImageArchiveResponse) =>
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => response,
        arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
      }));

    // An in-memory data folder whose image files are keyed by file name. A file in `locked` can't be renamed,
    // the way Explorer or antivirus can hold one on Windows. A file in `vanishing` is listed but deleted by
    // someone else before it can be renamed.
    function folder(metadata: StoredImageMetadata[] = [], files: string[] = []) {
      const store = { metadata, files: new Set(files), locked: new Set<string>(), vanishing: new Set<string>() };
      const deps: Partial<RunDailyUpdateDeps> = {
        readMetadata: vi.fn(async () => store.metadata),
        writeMetadata: vi.fn(async (_folder: string, written: StoredImageMetadata[]) => {
          store.metadata = written;
        }),
        saveImage: vi.fn(async (dataFolder: string, fileName: string) => {
          store.files.add(fileName);
          return path.join(dataFolder, fileName);
        }),
        listImageFiles: vi.fn(async () => [...store.files]),
        deleteImage: vi.fn(async (_folder: string, fileName: string) => {
          store.files.delete(fileName);
        }),
        renameImage: vi.fn(async (_folder: string, from: string, to: string) => {
          if (store.vanishing.has(from)) {
            store.files.delete(from);
          }
          if (!store.files.has(from)) {
            throw Object.assign(new Error(`ENOENT: no such file, rename '${from}'`), { code: 'ENOENT' });
          }
          if (store.locked.has(from)) {
            throw Object.assign(new Error(`EBUSY: resource busy or locked, rename '${from}'`), { code: 'EBUSY' });
          }
          store.files.delete(from);
          store.files.add(to);
        }),
      };
      return { store, deps };
    }

    const legacy = (date: string): StoredImageMetadata => ({
      date,
      title: `Title ${date}`,
      description: `Place ${date}`,
      copyright: 'Someone',
      copyrightlink: `https://www.bing.com/search?q=${date}`,
    });

    it('saves every image of a first refresh as YYYY-MM-DD_<location>.jpg and records that name', async () => {
      const locations = Object.fromEntries(DATES.map((date) => [date, `Place ${date}`]));
      locations['2026-12-02'] = 'Die Altstadt von Valletta, Malta';
      const empty = folder();
      const deps = buildDeps({ ...empty.deps, fetchImpl: fetchFor(responseFor(locations)) });

      const result = await runDailyUpdate(deps);

      expect([...empty.store.files].sort()).toEqual([
        '2026-12-01_Place 2026-12-01.jpg',
        '2026-12-02_Die Altstadt von Valletta, Malta.jpg',
        '2026-12-03_Place 2026-12-03.jpg',
        '2026-12-04_Place 2026-12-04.jpg',
        '2026-12-05_Place 2026-12-05.jpg',
        '2026-12-06_Place 2026-12-06.jpg',
        '2026-12-07_Place 2026-12-07.jpg',
        '2026-12-08_Place 2026-12-08.jpg',
      ]);
      expect(empty.store.metadata.map((entry) => [entry.date, entry.fileName])).toEqual([
        ['2026-12-08', '2026-12-08_Place 2026-12-08.jpg'],
        ['2026-12-07', '2026-12-07_Place 2026-12-07.jpg'],
        ['2026-12-06', '2026-12-06_Place 2026-12-06.jpg'],
        ['2026-12-05', '2026-12-05_Place 2026-12-05.jpg'],
        ['2026-12-04', '2026-12-04_Place 2026-12-04.jpg'],
        ['2026-12-03', '2026-12-03_Place 2026-12-03.jpg'],
        ['2026-12-02', '2026-12-02_Die Altstadt von Valletta, Malta.jpg'],
        ['2026-12-01', '2026-12-01_Place 2026-12-01.jpg'],
      ]);
      const newestPath = path.join(deps.dataFolder, '2026-12-08_Place 2026-12-08.jpg');
      expect(deps.setWallpaper).toHaveBeenCalledWith(newestPath);
      expect(result.imagePath).toBe(newestPath);
      expect(deps.deleteImage).not.toHaveBeenCalled();
    });

    it('renames legacy YYYY-MM-DD.jpg images to the new scheme and records their names, downloading none again', async () => {
      const data = folder(DATES.slice(1).map(legacy), DATES.slice(1).map((date) => `${date}.jpg`));
      const locations = Object.fromEntries(DATES.map((date) => [date, `Place ${date}`]));
      const deps = buildDeps({ ...data.deps, fetchImpl: fetchFor(responseFor(locations)) });

      await runDailyUpdate(deps);

      expect(deps.saveImage).toHaveBeenCalledTimes(1);
      expect(deps.deleteImage).not.toHaveBeenCalled();
      expect([...data.store.files].sort()).toEqual(DATES.map((date) => `${date}_Place ${date}.jpg`).reverse());
      expect(data.store.metadata.map((entry) => [entry.date, entry.title, entry.fileName])).toEqual(
        DATES.map((date) => [date, `Title ${date}`, `${date}_Place ${date}.jpg`]),
      );
    });

    it('leaves an image whose rename hits a lock error on its old name, and renames it at a later refresh', async () => {
      const data = folder(DATES.map(legacy), DATES.map((date) => `${date}.jpg`));
      data.store.locked.add('2026-12-05.jpg');
      const locations = Object.fromEntries(DATES.map((date) => [date, `Place ${date}`]));
      const deps = buildDeps({ ...data.deps, fetchImpl: fetchFor(responseFor(locations)) });

      const result = await runDailyUpdate(deps);

      expect(result.failedDates).toEqual([]);
      expect(deps.deleteImage).not.toHaveBeenCalled();
      expect(data.store.metadata.find((entry) => entry.date === '2026-12-05')).toEqual(legacy('2026-12-05'));
      expect(data.store.files.has('2026-12-05.jpg')).toBe(true);
      expect(data.store.metadata.find((entry) => entry.date === '2026-12-04')?.fileName).toBe('2026-12-04_Place 2026-12-04.jpg');

      data.store.locked.clear();
      await runDailyUpdate(buildDeps({ ...data.deps, fetchImpl: fetchFor(responseFor(locations)) }));

      expect([...data.store.files].sort()).toEqual(DATES.map((date) => `${date}_Place ${date}.jpg`).reverse());
      expect(data.store.metadata.find((entry) => entry.date === '2026-12-05')?.fileName).toBe('2026-12-05_Place 2026-12-05.jpg');
    });

    it('skips a legacy image deleted between listing and renaming, and renames the rest', async () => {
      const data = folder(DATES.map(legacy), DATES.map((date) => `${date}.jpg`));
      data.store.vanishing.add('2026-12-03.jpg');
      const locations = Object.fromEntries(DATES.map((date) => [date, `Place ${date}`]));
      const deps = buildDeps({ ...data.deps, fetchImpl: fetchFor(responseFor(locations)) });

      const result = await runDailyUpdate(deps);

      expect(result.failedDates).toEqual([]);
      expect(data.store.metadata.find((entry) => entry.date === '2026-12-03')).toEqual(legacy('2026-12-03'));
      expect([...data.store.files].sort()).toEqual(
        DATES.filter((date) => date !== '2026-12-03').map((date) => `${date}_Place ${date}.jpg`).reverse(),
      );
    });

    it('skips a legacy entry whose image file is missing and renames the rest', async () => {
      const data = folder(DATES.map(legacy), DATES.filter((date) => date !== '2026-12-03').map((date) => `${date}.jpg`));
      const locations = Object.fromEntries(DATES.map((date) => [date, `Place ${date}`]));
      const deps = buildDeps({ ...data.deps, fetchImpl: fetchFor(responseFor(locations)) });

      const result = await runDailyUpdate(deps);

      expect(result.failedDates).toEqual([]);
      expect(deps.saveImage).not.toHaveBeenCalled();
      expect(data.store.metadata.find((entry) => entry.date === '2026-12-03')).toEqual(legacy('2026-12-03'));
      expect([...data.store.files].sort()).toEqual(
        DATES.filter((date) => date !== '2026-12-03').map((date) => `${date}_Place ${date}.jpg`).reverse(),
      );
    });

    it('renames the selected wallpaper\'s legacy file without pruning or re-applying it, and the readers follow', async () => {
      // The selection is older than the newest 8, so only the selection keeps it in history.
      const data = folder([...DATES, '2026-11-20'].map(legacy), [...DATES, '2026-11-20'].map((date) => `${date}.jpg`));
      const readState = vi.fn(async () => ({ selectedDate: '2026-11-20' }));
      const locations = Object.fromEntries(DATES.map((date) => [date, `Place ${date}`]));
      const deps = buildDeps({ ...data.deps, readState, dailyAutoRefresh: false, fetchImpl: fetchFor(responseFor(locations)) });

      const result = await runDailyUpdate(deps);

      const renamedPath = path.join(deps.dataFolder, '2026-11-20_Place 2026-11-20.jpg');
      expect(result.wallpaperChanged).toBe(false);
      expect(result.imagePath).toBe(path.join(deps.dataFolder, '2026-12-08_Place 2026-12-08.jpg'));
      expect(deps.setWallpaper).not.toHaveBeenCalled();
      expect(deps.deleteImage).not.toHaveBeenCalled();
      expect(data.store.files.has('2026-11-20_Place 2026-11-20.jpg')).toBe(true);
      const readers = { dataFolder: deps.dataFolder, readMetadata: data.deps.readMetadata!, readState };
      expect((await getCurrentWallpaper(readers))?.imagePath).toBe(renamedPath);
      expect((await getHistory(readers)).find((item) => item.metadata.date === '2026-11-20')?.imagePath).toBe(renamedPath);
    });

    it('keeps the renamed file names when a selection lands while the metadata is written', async () => {
      const data = folder([...DATES, '2026-11-20'].map(legacy), [...DATES, '2026-11-20'].map((date) => `${date}.jpg`));
      const state = { selectedDate: '2026-12-08' };
      const write = data.deps.writeMetadata!;
      const writeMetadata = vi.fn(async (folder: string, written: StoredImageMetadata[]) => {
        // An explicit selection of the oldest entry lands while the first write is under way.
        state.selectedDate = '2026-11-20';
        await write(folder, written);
      });
      const locations = Object.fromEntries(DATES.map((date) => [date, `Place ${date}`]));
      const deps = buildDeps({
        ...data.deps,
        writeMetadata,
        readState: vi.fn(async () => ({ ...state })),
        dailyAutoRefresh: false,
        fetchImpl: fetchFor(responseFor(locations)),
      });

      await runDailyUpdate(deps);

      expect(writeMetadata).toHaveBeenCalledTimes(2);
      expect(deps.deleteImage).not.toHaveBeenCalled();
      expect(data.store.metadata.every((entry) => data.store.files.has(entry.fileName ?? `${entry.date}.jpg`))).toBe(true);
      expect(data.store.metadata.find((entry) => entry.date === '2026-12-08')?.fileName).toBe('2026-12-08_Place 2026-12-08.jpg');
    });

    it('records the new name of a legacy entry whose file already carries it, e.g. after a run that stopped mid-way', async () => {
      const files = DATES.map((date) => (date === '2026-12-06' ? '2026-12-06_Place 2026-12-06.jpg' : `${date}.jpg`));
      const data = folder(DATES.map(legacy), files);
      const locations = Object.fromEntries(DATES.map((date) => [date, `Place ${date}`]));
      const deps = buildDeps({ ...data.deps, fetchImpl: fetchFor(responseFor(locations)) });

      await runDailyUpdate(deps);

      expect(deps.deleteImage).not.toHaveBeenCalled();
      expect([...data.store.files].sort()).toEqual(DATES.map((date) => `${date}_Place ${date}.jpg`).reverse());
      expect(data.store.metadata.find((entry) => entry.date === '2026-12-06')?.fileName).toBe('2026-12-06_Place 2026-12-06.jpg');
    });

    it('saves an image whose location has unsafe characters and a trailing dot under a valid name', async () => {
      const empty = folder();
      const deps = buildDeps({
        ...empty.deps,
        fetchImpl: fetchFor(responseFor({ '2026-12-08': 'Rhein/Main: "Skyline"?  Frankfurt.' })),
      });

      await runDailyUpdate(deps);

      expect([...empty.store.files]).toEqual(['2026-12-08_Rhein Main Skyline Frankfurt.jpg']);
      expect(empty.store.metadata[0].fileName).toBe('2026-12-08_Rhein Main Skyline Frankfurt.jpg');
    });

    it('saves an image without a location as YYYY-MM-DD.jpg and records that name', async () => {
      const empty = folder();
      const deps = buildDeps({ ...empty.deps, fetchImpl: fetchFor(responseFor({ '2026-12-08': '' })) });

      await runDailyUpdate(deps);

      expect([...empty.store.files]).toEqual(['2026-12-08.jpg']);
      expect(empty.store.metadata[0].fileName).toBe('2026-12-08.jpg');
    });

    it('stores a market switch\'s images under their new locations and prunes the old-named files', async () => {
      const german = (date: string): StoredImageMetadata => ({
        date,
        title: `Titel ${date}`,
        description: `Ort ${date}`,
        copyright: 'Someone',
        copyrightlink: `https://www.bing.com/search?q=${date}`,
        fileName: `${date}_Ort ${date}.jpg`,
      });
      const data = folder(DATES.map(german), DATES.map((date) => `${date}_Ort ${date}.jpg`));
      const deps = buildDeps({
        ...data.deps,
        replaceExisting: true,
        fetchImpl: fetchFor(responseFor(Object.fromEntries(DATES.map((date) => [date, `Place ${date}`])))),
      });

      await runDailyUpdate(deps);

      expect([...data.store.files].sort()).toEqual(DATES.map((date) => `${date}_Place ${date}.jpg`).reverse());
      expect(data.store.metadata.map((entry) => entry.fileName)).toEqual(DATES.map((date) => `${date}_Place ${date}.jpg`));
      expect(deps.deleteImage).toHaveBeenCalledTimes(8);
    });
  });

  it('re-downloads already stored images when replaceExisting is set', async () => {
    const deps = buildDeps({
      fetchImpl: vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => multiDayResponse,
        arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
      })),
      replaceExisting: true,
      readMetadata: vi.fn(async () => [
        { date: '2026-08-15', title: 'Old market title', description: 'Old place', copyright: '© Someone', copyrightlink: 'https://www.bing.com/search?q=old' },
      ]),
      listImageFiles: vi.fn(async () => ['2026-08-15.jpg']),
    });

    await runDailyUpdate(deps);

    expect(deps.saveImage).toHaveBeenCalledTimes(3);
    const writtenEntries = (deps.writeMetadata as ReturnType<typeof vi.fn>).mock.calls[0][1] as { date: string; title: string }[];
    expect(writtenEntries.map((entry) => entry.date)).toEqual(['2026-08-16', '2026-08-15', '2026-08-14']);
    expect(writtenEntries.find((entry) => entry.date === '2026-08-15')?.title).toBe('Middle title');
  });

  describe('daily auto-refresh applies each new daily image once', () => {
    // Bing's answer listing these dates, newest first; the first is the daily image.
    const bingShows = (...dates: string[]) => fetchFor({ images: dates.flatMap((date) => dayResponse(date).images) });
    // The file names this run applied, whether downloaded or already stored.
    const appliedFiles = (deps: RunDailyUpdateDeps) =>
      (deps.setWallpaper as ReturnType<typeof vi.fn>).mock.calls.map(([imagePath]) => (imagePath as string).split(/[\\/]/).at(-1));

    it('applies a new daily image with the setting on and marks it handled', async () => {
      const memory = memoryStore([storedEntry('2026-08-15')], '2026-08-15', '2026-08-15');
      const deps = buildDeps({ ...memory.deps, dailyAutoRefresh: true, fetchImpl: bingShows('2026-08-16', '2026-08-15') });

      const result = await runDailyUpdate(deps);

      expect(appliedFiles(deps)).toEqual([savedName('2026-08-16')]);
      expect(memory.store.state).toEqual({ selectedDate: '2026-08-16', lastHandledDailyDate: '2026-08-16' });
      expect(result.wallpaperChanged).toBe(true);
    });

    it('applies nothing on a later refresh of the same daily image, keeping a date picked meanwhile', async () => {
      const memory = memoryStore([storedEntry('2026-08-16'), storedEntry('2026-08-15')], '2026-08-15', '2026-08-16');
      const deps = buildDeps({ ...memory.deps, dailyAutoRefresh: true, fetchImpl: bingShows('2026-08-16', '2026-08-15') });

      const result = await runDailyUpdate(deps);

      expect(deps.setWallpaper).not.toHaveBeenCalled();
      expect(memory.store.state).toEqual({ selectedDate: '2026-08-15', lastHandledDailyDate: '2026-08-16' });
      expect(result.wallpaperChanged).toBe(false);
    });

    it('applies nothing to a new daily image with the setting off but marks it handled', async () => {
      const memory = memoryStore([storedEntry('2026-08-15')], '2026-08-15', '2026-08-15');
      const deps = buildDeps({ ...memory.deps, dailyAutoRefresh: false, fetchImpl: bingShows('2026-08-16', '2026-08-15') });

      const result = await runDailyUpdate(deps);

      expect(deps.setWallpaper).not.toHaveBeenCalled();
      expect(memory.store.state).toEqual({ selectedDate: '2026-08-15', lastHandledDailyDate: '2026-08-16' });
      expect(result.wallpaperChanged).toBe(false);
    });

    it('applies nothing once the setting is turned on after the day\'s image was handled, until a newer one arrives', async () => {
      const memory = memoryStore([storedEntry('2026-08-15')], '2026-08-15', '2026-08-15');
      await runDailyUpdate(buildDeps({ ...memory.deps, dailyAutoRefresh: false, fetchImpl: bingShows('2026-08-16', '2026-08-15') }));

      const sameDay = buildDeps({ ...memory.deps, dailyAutoRefresh: true, fetchImpl: bingShows('2026-08-16', '2026-08-15') });
      await runDailyUpdate(sameDay);
      expect(sameDay.setWallpaper).not.toHaveBeenCalled();
      expect(memory.store.state).toEqual({ selectedDate: '2026-08-15', lastHandledDailyDate: '2026-08-16' });

      const nextDay = buildDeps({ ...memory.deps, dailyAutoRefresh: true, fetchImpl: bingShows('2026-08-17', '2026-08-16') });
      await runDailyUpdate(nextDay);
      expect(appliedFiles(nextDay)).toEqual([savedName('2026-08-17')]);
      expect(memory.store.state).toEqual({ selectedDate: '2026-08-17', lastHandledDailyDate: '2026-08-17' });
    });

    it('applies the newest image with the setting on when no daily image was handled yet, e.g. after an upgrade', async () => {
      const memory = memoryStore([storedEntry('2026-08-16'), storedEntry('2026-08-15')], '2026-08-15');
      const deps = buildDeps({ ...memory.deps, dailyAutoRefresh: true, fetchImpl: bingShows('2026-08-16', '2026-08-15') });

      await runDailyUpdate(deps);

      expect(appliedFiles(deps)).toEqual([savedName('2026-08-16')]);
      expect(memory.store.state).toEqual({ selectedDate: '2026-08-16', lastHandledDailyDate: '2026-08-16' });
    });

    it('leaves the new daily image unhandled when its download fails, and applies it at the next refresh', async () => {
      const memory = memoryStore([storedEntry('2026-08-15')], '2026-08-15', '2026-08-15');
      const failing = gatedFetch({ images: ['2026-08-16', '2026-08-15'].flatMap((date) => dayResponse(date).images) });
      failing.gateFor('Day20260816').reject(new Error('connection reset'));

      await expect(runDailyUpdate(buildDeps({ ...memory.deps, dailyAutoRefresh: true, fetchImpl: failing.fetchImpl }))).rejects.toThrow('connection reset');
      expect(memory.store.state).toEqual({ selectedDate: '2026-08-15', lastHandledDailyDate: '2026-08-15' });

      const retry = buildDeps({ ...memory.deps, dailyAutoRefresh: true, fetchImpl: bingShows('2026-08-16', '2026-08-15') });
      await runDailyUpdate(retry);
      expect(appliedFiles(retry)).toEqual([savedName('2026-08-16')]);
      expect(memory.store.state).toEqual({ selectedDate: '2026-08-16', lastHandledDailyDate: '2026-08-16' });
    });

    it('leaves the new daily image unhandled when its apply fails, and applies it at the next refresh', async () => {
      const memory = memoryStore([storedEntry('2026-08-15')], '2026-08-15', '2026-08-15');
      const failedApply = buildDeps({
        ...memory.deps,
        dailyAutoRefresh: true,
        fetchImpl: bingShows('2026-08-16', '2026-08-15'),
        setWallpaper: vi.fn(async (): Promise<ApplyOutcome> => ({ kind: 'error', error: 'os-rejected', code: 1813 })),
      });

      await expect(runDailyUpdate(failedApply)).rejects.toBeInstanceOf(ApplyFailedError);
      expect(memory.store.state).toEqual({ selectedDate: '2026-08-15', lastHandledDailyDate: '2026-08-15' });

      const retry = buildDeps({ ...memory.deps, dailyAutoRefresh: true, fetchImpl: bingShows('2026-08-16', '2026-08-15') });
      await runDailyUpdate(retry);
      expect(appliedFiles(retry)).toEqual([savedName('2026-08-16')]);
      expect(memory.store.state).toEqual({ selectedDate: '2026-08-16', lastHandledDailyDate: '2026-08-16' });
    });

    it('leaves the new daily image unhandled when the refresh is aborted before its apply, and applies it at the next refresh', async () => {
      const memory = memoryStore([storedEntry('2026-08-15')], '2026-08-15', '2026-08-15');
      const gated = gatedFetch({ images: ['2026-08-16', '2026-08-15'].flatMap((date) => dayResponse(date).images) });
      const controller = new AbortController();
      const aborted = buildDeps({ ...memory.deps, dailyAutoRefresh: true, fetchImpl: gated.fetchImpl, signal: controller.signal });

      const run = runDailyUpdate(aborted);
      await vi.waitFor(() => expect(gated.imageRequests()).toBe(1));
      controller.abort();
      gated.gateFor('Day20260816').resolve(new Uint8Array([1]).buffer);
      await expect(run).rejects.toThrow();
      expect(aborted.setWallpaper).not.toHaveBeenCalled();
      expect(memory.store.state).toEqual({ selectedDate: '2026-08-15', lastHandledDailyDate: '2026-08-15' });

      const retry = buildDeps({ ...memory.deps, dailyAutoRefresh: true, fetchImpl: bingShows('2026-08-16', '2026-08-15') });
      await runDailyUpdate(retry);
      expect(appliedFiles(retry)).toEqual([savedName('2026-08-16')]);
      expect(memory.store.state).toEqual({ selectedDate: '2026-08-16', lastHandledDailyDate: '2026-08-16' });
    });

    it('marks the daily image handled when a pick superseded its apply, so the pick stays', async () => {
      const memory = memoryStore([storedEntry('2026-08-15')], '2026-08-15', '2026-08-15');
      const superseded = buildDeps({
        ...memory.deps,
        dailyAutoRefresh: true,
        fetchImpl: bingShows('2026-08-16', '2026-08-15'),
        setWallpaper: vi.fn(async (): Promise<ApplyOutcome> => {
          // The pick that superseded the refresh's apply records itself.
          memory.store.state = { ...memory.store.state, selectedDate: '2026-08-14' };
          return { kind: 'superseded' };
        }),
      });

      await runDailyUpdate(superseded);
      expect(memory.store.state).toEqual({ selectedDate: '2026-08-14', lastHandledDailyDate: '2026-08-16' });

      const later = buildDeps({ ...memory.deps, dailyAutoRefresh: true, fetchImpl: bingShows('2026-08-16', '2026-08-15') });
      await runDailyUpdate(later);
      expect(later.setWallpaper).not.toHaveBeenCalled();
    });

    it('keeps a market switch\'s marker when the refresh it replaced has its daily apply superseded by the switch\'s', async () => {
      const memory = memoryStore([storedEntry('2026-08-15')], '2026-08-15', '2026-08-15');
      const replacedApply = deferred<ApplyOutcome>();
      const controller = new AbortController();
      const replaced = buildDeps({
        ...memory.deps,
        dailyAutoRefresh: true,
        fetchImpl: bingShows('2026-08-16', '2026-08-15'),
        setWallpaper: vi.fn(() => replacedApply.promise),
        signal: controller.signal,
      });
      const replacedRun = runDailyUpdate(replaced);
      await vi.waitFor(() => expect(replaced.setWallpaper).toHaveBeenCalled());

      // The switch aborts the refresh in flight; its own apply supersedes that refresh's daily apply.
      controller.abort();
      const switched = buildDeps({
        ...memory.deps,
        dailyAutoRefresh: true,
        replaceExisting: true,
        fetchImpl: bingShows('2026-08-17', '2026-08-16', '2026-08-15'),
        setWallpaper: vi.fn(async (): Promise<ApplyOutcome> => {
          replacedApply.resolve({ kind: 'superseded' });
          return { kind: 'applied' };
        }),
      });
      await runDailyUpdate(switched);
      await expect(replacedRun).rejects.toThrow();

      expect(memory.store.state).toEqual({ selectedDate: '2026-08-15', lastHandledDailyDate: '2026-08-17' });
    });

    it('keeps a market switch\'s marker when the refresh it replaced has its daily image applied after the switch marked its own', async () => {
      const memory = memoryStore([storedEntry('2026-08-15')], '2026-08-15', '2026-08-15');
      const replacedApply = deferred<ApplyOutcome>();
      const controller = new AbortController();
      const replaced = buildDeps({
        ...memory.deps,
        dailyAutoRefresh: true,
        fetchImpl: bingShows('2026-08-16', '2026-08-15'),
        setWallpaper: vi.fn(() => replacedApply.promise),
        signal: controller.signal,
      });
      const replacedRun = runDailyUpdate(replaced);
      await vi.waitFor(() => expect(replaced.setWallpaper).toHaveBeenCalled());

      // The replaced refresh's apply lands, and records itself, just before the switch's own apply goes out.
      controller.abort();
      const switched = buildDeps({
        ...memory.deps,
        dailyAutoRefresh: true,
        replaceExisting: true,
        fetchImpl: bingShows('2026-08-17', '2026-08-16', '2026-08-15'),
        setWallpaper: vi.fn(async (): Promise<ApplyOutcome> => {
          replacedApply.resolve({ kind: 'applied' });
          await expect(replacedRun).rejects.toThrow();
          return { kind: 'applied' };
        }),
      });
      await runDailyUpdate(switched);

      expect(memory.store.state).toEqual({ selectedDate: '2026-08-15', lastHandledDailyDate: '2026-08-17' });
    });

    it('re-applies the selected date\'s new image on a market switch and marks the new market\'s daily image handled', async () => {
      const memory = memoryStore([storedEntry('2026-08-15'), storedEntry('2026-08-14')], '2026-08-14', '2026-08-15');
      // The new market already shows the 16th; its images replace the stored ones.
      const switched = buildDeps({
        ...memory.deps,
        dailyAutoRefresh: true,
        replaceExisting: true,
        fetchImpl: bingShows('2026-08-16', '2026-08-15', '2026-08-14'),
      });

      const result = await runDailyUpdate(switched);
      expect(appliedFiles(switched)).toEqual([savedName('2026-08-14')]);
      expect(memory.store.state).toEqual({ selectedDate: '2026-08-14', lastHandledDailyDate: '2026-08-16' });
      expect(result.wallpaperChanged).toBe(true);

      const sameDay = buildDeps({ ...memory.deps, dailyAutoRefresh: true, fetchImpl: bingShows('2026-08-16', '2026-08-15', '2026-08-14') });
      await runDailyUpdate(sameDay);
      expect(sameDay.setWallpaper).not.toHaveBeenCalled();

      const nextDay = buildDeps({ ...memory.deps, dailyAutoRefresh: true, fetchImpl: bingShows('2026-08-17', '2026-08-16', '2026-08-15') });
      await runDailyUpdate(nextDay);
      expect(appliedFiles(nextDay)).toEqual([savedName('2026-08-17')]);
      expect(memory.store.state).toEqual({ selectedDate: '2026-08-17', lastHandledDailyDate: '2026-08-17' });
    });

    it('still re-applies a selected date whose stored image turned out to be a different one, with the marker up to date', async () => {
      const otherImage = { ...storedEntry('2026-08-15'), title: 'Another image', fileName: '2026-08-15.jpg' };
      const memory = memoryStore([storedEntry('2026-08-16'), otherImage], '2026-08-15', '2026-08-16');
      const deps = buildDeps({ ...memory.deps, dailyAutoRefresh: true, fetchImpl: bingShows('2026-08-16', '2026-08-15') });

      await runDailyUpdate(deps);

      expect(appliedFiles(deps)).toEqual([savedName('2026-08-15')]);
      expect(memory.store.state).toEqual({ selectedDate: '2026-08-15', lastHandledDailyDate: '2026-08-16' });
    });
  });
});
