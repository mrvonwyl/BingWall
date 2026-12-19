import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { ApplyOutcome } from './applier/applier.models.js';
import { selectWallpaper } from './selectWallpaper.js';
import type { SelectWallpaperDeps } from './selectWallpaper.models.js';
import type { StoredImageMetadata } from './storage.models.js';

// A native absolute path, so the tests hold on Windows and macOS alike.
const fake = (...parts: string[]) => path.join(path.sep, 'fake', ...parts);

function entry(date: string): StoredImageMetadata {
  return { date, title: `Title ${date}`, description: 'desc', copyright: '© someone', copyrightlink: 'https://example.com' };
}

// Bing's 8-day window plus two archived dates, as kept with "Keep all wallpapers" on.
const ARCHIVE = [
  '2026-08-16', '2026-08-15', '2026-08-14', '2026-08-13', '2026-08-12', '2026-08-11', '2026-08-10', '2026-08-09',
  '2026-08-08', '2026-08-07',
];

// No settings dependency: a selection can't read or change any setting.
function buildDeps(outcome: ApplyOutcome, dates = ['2026-08-16', '2026-08-15']) {
  return {
    dataFolder: fake('Pictures', 'BingWallpapers'),
    readMetadata: vi.fn(async () => dates.map(entry)),
    setWallpaper: vi.fn(async (): Promise<ApplyOutcome> => outcome),
    writeState: vi.fn(async () => undefined),
  } satisfies SelectWallpaperDeps;
}

describe('selectWallpaper', () => {
  it('applies the wallpaper for the matching date, records it, and returns its metadata', async () => {
    const deps = buildDeps({ kind: 'applied' });

    const result = await selectWallpaper('2026-08-15', deps);

    expect(deps.setWallpaper).toHaveBeenCalledWith(fake('Pictures', 'BingWallpapers', '2026-08-15.jpg'));
    expect(deps.writeState).toHaveBeenCalledWith(fake('Pictures', 'BingWallpapers'), { selectedDate: '2026-08-15' });
    expect(result).toEqual({
      status: 'applied',
      metadata: entry('2026-08-15'),
      imagePath: fake('Pictures', 'BingWallpapers', '2026-08-15.jpg'),
    });
  });

  it.each([
    ['the newest', '2026-08-16'],
    ['an older', '2026-08-14'],
    ['an archived', '2026-08-07'],
  ])('records only the selected date when %s date is applied, leaving the daily auto-refresh marker alone', async (_which, date) => {
    const deps = buildDeps({ kind: 'applied' }, ARCHIVE);

    const result = await selectWallpaper(date, deps);

    expect(deps.writeState).toHaveBeenCalledTimes(1);
    expect(deps.writeState).toHaveBeenCalledWith(fake('Pictures', 'BingWallpapers'), { selectedDate: date });
    expect(result).toEqual({ status: 'applied', metadata: entry(date), imagePath: fake('Pictures', 'BingWallpapers', `${date}.jpg`) });
  });

  it('applies an entry with a recorded file name from that file', async () => {
    const named = { ...entry('2026-08-15'), fileName: '2026-08-15_Matterhorn, Switzerland.jpg' };
    const deps = buildDeps({ kind: 'applied' });
    deps.readMetadata.mockResolvedValue([entry('2026-08-16'), named]);

    const result = await selectWallpaper('2026-08-15', deps);

    const namedPath = fake('Pictures', 'BingWallpapers', '2026-08-15_Matterhorn, Switzerland.jpg');
    expect(deps.setWallpaper).toHaveBeenCalledWith(namedPath);
    expect(result).toMatchObject({ status: 'applied', metadata: named, imagePath: namedPath });
  });

  it('writes no state and reports superseded when a newer request replaced this one', async () => {
    const deps = buildDeps({ kind: 'superseded' });

    const result = await selectWallpaper('2026-08-15', deps);

    expect(deps.writeState).not.toHaveBeenCalled();
    expect(result).toEqual({ status: 'superseded' });
  });

  it('keeps the last applied selection and returns the typed error when the apply fails', async () => {
    const deps = buildDeps({ kind: 'error', error: 'os-rejected', code: 1813 });

    const result = await selectWallpaper('2026-08-15', deps);

    expect(deps.writeState).not.toHaveBeenCalled();
    expect(result).toEqual({ status: 'error', error: { kind: 'error', error: 'os-rejected', code: 1813 } });
  });

  it('returns null and does not touch the wallpaper when the date is not in history', async () => {
    const deps = buildDeps({ kind: 'applied' }, ['2026-08-16']);

    const result = await selectWallpaper('2026-01-01', deps);

    expect(result).toBeNull();
    expect(deps.setWallpaper).not.toHaveBeenCalled();
    expect(deps.writeState).not.toHaveBeenCalled();
  });
});
