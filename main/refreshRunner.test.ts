import { describe, expect, it, vi } from 'vitest';
import { createRefreshRunner } from './refreshRunner.js';
import { runDailyUpdate } from './pipeline.js';
import type { RefreshRun } from './refreshRunner.models.js';
import type { HPImageArchiveResponse, Market, StoredImageMetadata } from './bing.models.js';
import type { ApplyOutcome } from './applier/applier.models.js';
import type { WallpaperState } from './state.models.js';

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

// A run that settles when the test says so, or rejects with the signal's reason once aborted.
function scriptedRuns() {
  const calls: { replaceExisting: boolean; signal: AbortSignal; done: Deferred<string> }[] = [];
  const run = vi.fn((options: RefreshRun) => {
    const done = deferred<string>();
    options.signal.addEventListener('abort', () => done.reject(options.signal.reason), { once: true });
    calls.push({ ...options, done });
    return done.promise;
  });
  return { run, calls };
}

describe('createRefreshRunner', () => {
  it('aborts the refresh in flight when a new one starts, and reports it as aborted', async () => {
    const { run, calls } = scriptedRuns();
    const runner = createRefreshRunner({ run });

    const first = runner.refresh(false);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const second = runner.refresh(false);

    expect(calls[0].signal.aborted).toBe(true);
    await expect(first).resolves.toEqual({ status: 'aborted' });
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    calls[1].done.resolve('second');
    await expect(second).resolves.toEqual({ status: 'done', value: 'second' });
  });

  it('makes the new refresh replace files when the aborted one was replacing them', async () => {
    const { run, calls } = scriptedRuns();
    const runner = createRefreshRunner({ run });

    void runner.refresh(true);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    void runner.refresh(false);

    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].replaceExisting).toBe(true);
  });

  it('carries replaceExisting through a refresh that was itself aborted before it started', async () => {
    const { run, calls } = scriptedRuns();
    const runner = createRefreshRunner({ run });

    void runner.refresh(true);
    void runner.refresh(false);
    void runner.refresh(false);

    await vi.waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(1));
    expect(calls.at(-1)?.replaceExisting).toBe(true);
    expect(calls.at(-1)?.signal.aborted).toBe(false);
  });

  it('does not replace files once the replacing refresh has finished', async () => {
    const { run, calls } = scriptedRuns();
    const runner = createRefreshRunner({ run });

    const first = runner.refresh(true);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0].done.resolve('first');
    await first;
    void runner.refresh(false);

    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].replaceExisting).toBe(false);
  });

  it('starts the new refresh only after the aborted one has settled', async () => {
    let releaseFirst!: () => void;
    const calls: RefreshRun[] = [];
    const run = vi.fn((options: RefreshRun) => {
      calls.push(options);
      // The first run ignores the abort until a file write it started has finished.
      return calls.length === 1
        ? new Promise<string>((_, reject) => {
            releaseFirst = () => reject(options.signal.reason);
          })
        : Promise.resolve('second');
    });
    const runner = createRefreshRunner({ run });

    void runner.refresh(false);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const second = runner.refresh(false);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(calls).toHaveLength(1);

    releaseFirst();
    await expect(second).resolves.toEqual({ status: 'done', value: 'second' });
  });

  it('leaves only the second market\'s files and wallpaper when a second market switch interrupts the first', async () => {
    const dates = ['20260816', '20260815', '20260814'];
    const marketResponse = (market: string): HPImageArchiveResponse => ({
      images: dates.map((startdate) => ({
        startdate,
        fullstartdate: `${startdate}1200`,
        urlbase: `/th?id=OHR.${market}${startdate}_EN-US1`,
        copyright: `${market} place (© Someone)`,
        copyrightlink: 'https://www.bing.com/search?q=x',
        title: `${market} title`,
      })),
    });
    // The first market's downloads only finish when the test says so; the second's finish at once.
    const firstMarketGates = new Map(dates.map((date) => [date, deferred<ArrayBuffer>()]));
    const fetchImpl = vi.fn(async (url: string) => {
      const market = /mkt=([\w-]+)/.exec(url)?.[1];
      if (market) {
        return { ok: true, status: 200, json: async () => marketResponse(market), arrayBuffer: async () => new ArrayBuffer(0) };
      }
      const [, market2, startdate] = /OHR\.([a-z]{2}-[A-Z]{2})(\d{8})_/.exec(url) ?? [];
      const body = new TextEncoder().encode(market2).buffer as ArrayBuffer;
      const arrayBuffer =
        market2 === 'en-US' ? () => firstMarketGates.get(startdate)!.promise.then(() => body) : async () => body;
      return { ok: true, status: 200, json: async () => ({}), arrayBuffer };
    });

    // Keyed by file name; the stored de-DE images still have legacy names.
    const files = new Map<string, string>([['2026-08-16.jpg', 'de-DE'], ['2026-08-15.jpg', 'de-DE']]);
    let metadata: StoredImageMetadata[] = [
      { date: '2026-08-16', title: 'de-DE title', description: '', copyright: '', copyrightlink: '' },
      { date: '2026-08-15', title: 'de-DE title', description: '', copyright: '', copyrightlink: '' },
    ];
    let state: WallpaperState | null = { selectedDate: '2026-08-16' };
    const appliedMarkets: string[] = [];
    let market: Market = 'en-US';

    const runner = createRefreshRunner({
      run: ({ replaceExisting, signal }) =>
        runDailyUpdate({
          fetchImpl,
          market,
          replaceExisting,
          resolutionOverride: null,
          dataFolder: 'data',
          dailyAutoRefresh: true,
          keepAllWallpapers: false,
          signal,
          readMetadata: async () => metadata,
          writeMetadata: async (_folder, entries) => {
            metadata = entries;
          },
          saveImage: async (_folder, fileName, data) => {
            files.set(fileName, new TextDecoder().decode(data));
            return `data/${fileName}`;
          },
          setWallpaper: async (imagePath): Promise<ApplyOutcome> => {
            appliedMarkets.push(files.get(imagePath.slice('data/'.length))!);
            return { kind: 'applied' };
          },
          listImageFiles: async () => [...files.keys()],
          deleteImage: async (_folder, fileName) => {
            files.delete(fileName);
          },
          renameImage: async (_folder, from, to) => {
            files.set(to, files.get(from)!);
            files.delete(from);
          },
          readState: async () => state,
          writeState: async (_folder, next) => {
            state = next;
          },
        }),
    });

    const first = runner.refresh(true);
    await vi.waitFor(() => expect(fetchImpl.mock.calls.filter(([url]) => url.includes('OHR.en-US'))).toHaveLength(3));
    firstMarketGates.get('20260814')!.resolve(new ArrayBuffer(0));
    await vi.waitFor(() => expect(files.get('2026-08-14_en-US place.jpg')).toBe('en-US'));

    market = 'en-GB';
    const second = runner.refresh(false);
    for (const gate of firstMarketGates.values()) {
      gate.resolve(new ArrayBuffer(0));
    }

    await expect(first).resolves.toEqual({ status: 'aborted' });
    await expect(second).resolves.toMatchObject({ status: 'done' });
    expect(Object.fromEntries(files)).toEqual({
      '2026-08-16_en-GB place.jpg': 'en-GB',
      '2026-08-15_en-GB place.jpg': 'en-GB',
      '2026-08-14_en-GB place.jpg': 'en-GB',
    });
    expect(metadata.map((entry) => entry.title)).toEqual(['en-GB title', 'en-GB title', 'en-GB title']);
    expect(appliedMarkets).toEqual(['en-GB']);
    expect(state).toEqual({ selectedDate: '2026-08-16' });
  });

  it('starts the next refresh only after an aborted refresh has recorded the apply it already sent', async () => {
    const response: HPImageArchiveResponse = {
      images: [
        { startdate: '20260816', fullstartdate: '202608161200', urlbase: '/th?id=OHR.Only_EN-US1', copyright: 'x', copyrightlink: 'x', title: 'x' },
      ],
    };
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => response,
      arrayBuffer: async () => new ArrayBuffer(1),
    }));
    const firstApply = deferred<ApplyOutcome>();
    const events: string[] = [];
    let runs = 0;

    const runner = createRefreshRunner({
      run: ({ replaceExisting, signal }) => {
        const runNumber = ++runs;
        events.push(`run ${runNumber} started`);
        return runDailyUpdate({
          fetchImpl,
          market: 'en-US',
          replaceExisting,
          resolutionOverride: null,
          dataFolder: 'data',
          dailyAutoRefresh: true,
          keepAllWallpapers: false,
          signal,
          readMetadata: async () => [],
          writeMetadata: async () => undefined,
          saveImage: async (_folder, fileName) => `data/${fileName}`,
          setWallpaper: async () => (runNumber === 1 ? firstApply.promise : { kind: 'applied' }),
          listImageFiles: async () => [],
          deleteImage: async () => undefined,
          renameImage: async () => undefined,
          readState: async () => null,
          writeState: async () => {
            events.push(`run ${runNumber} wrote state`);
          },
        });
      },
    });

    const first = runner.refresh(false);
    await vi.waitFor(() => expect(events).toContain('run 1 started'));
    await new Promise((resolve) => setTimeout(resolve, 10));
    const second = runner.refresh(false);
    await new Promise((resolve) => setTimeout(resolve, 10));
    firstApply.resolve({ kind: 'applied' });

    await expect(first).resolves.toEqual({ status: 'aborted' });
    await expect(second).resolves.toMatchObject({ status: 'done' });
    expect(events).toEqual(['run 1 started', 'run 1 wrote state', 'run 2 started', 'run 2 wrote state']);
  });

  it('passes on a failure of a refresh that was not aborted', async () => {
    const runner = createRefreshRunner({ run: async () => Promise.reject(new Error('HTTP 500')) });

    await expect(runner.refresh(false)).rejects.toThrow('HTTP 500');
  });
});
