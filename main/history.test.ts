import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { getHistory, pruneOrphanedImages } from './history.js';
import type { StoredImageMetadata } from './storage.models.js';

// A native absolute path, so the tests hold on Windows and macOS alike.
const fake = (...parts: string[]) => path.join(path.sep, 'fake', ...parts);

function entry(date: string): StoredImageMetadata {
  return { date, title: `Title ${date}`, description: 'desc', copyright: '© someone', copyrightlink: 'https://example.com' };
}

describe('getHistory', () => {
  it('returns each retained entry with its image path, newest date first', async () => {
    const readMetadata = vi.fn(async () => [entry('2026-08-16'), entry('2026-08-15')]);

    const result = await getHistory({ dataFolder: fake('Pictures', 'BingWallpapers'), readMetadata });

    expect(result).toEqual([
      { metadata: entry('2026-08-16'), imagePath: fake('Pictures', 'BingWallpapers', '2026-08-16.jpg') },
      { metadata: entry('2026-08-15'), imagePath: fake('Pictures', 'BingWallpapers', '2026-08-15.jpg') },
    ]);
  });

  it('resolves an entry with a recorded file name to that file, and one without to YYYY-MM-DD.jpg', async () => {
    const named = { ...entry('2026-08-16'), fileName: '2026-08-16_Matterhorn, Switzerland.jpg' };
    const readMetadata = vi.fn(async () => [named, entry('2026-08-15')]);

    const result = await getHistory({ dataFolder: fake('Pictures', 'BingWallpapers'), readMetadata });

    expect(result.map((item) => item.imagePath)).toEqual([
      fake('Pictures', 'BingWallpapers', '2026-08-16_Matterhorn, Switzerland.jpg'),
      fake('Pictures', 'BingWallpapers', '2026-08-15.jpg'),
    ]);
  });

  it('sorts by date descending regardless of the order stored on disk', async () => {
    const readMetadata = vi.fn(async () => [entry('2026-08-14'), entry('2026-08-16'), entry('2026-08-15')]);

    const result = await getHistory({ dataFolder: fake('Pictures', 'BingWallpapers'), readMetadata });

    expect(result.map((item) => item.metadata.date)).toEqual(['2026-08-16', '2026-08-15', '2026-08-14']);
  });
});

describe('pruneOrphanedImages', () => {
  it('deletes image files that no retained entry references by file name', async () => {
    const deleteImage = vi.fn(async () => undefined);
    const deps = {
      dataFolder: fake('Pictures', 'BingWallpapers'),
      entries: [entry('2026-08-16'), { ...entry('2026-08-15'), fileName: '2026-08-15_Matterhorn.jpg' }],
      listImageFiles: vi.fn(async () => ['2026-08-16.jpg', '2026-08-15_Matterhorn.jpg', '2026-08-15.jpg', '2026-08-01.jpg']),
      deleteImage,
    };

    const orphaned = await pruneOrphanedImages(deps);

    expect(orphaned).toEqual(['2026-08-15.jpg', '2026-08-01.jpg']);
    expect(deleteImage).toHaveBeenCalledWith(deps.dataFolder, '2026-08-15.jpg');
    expect(deleteImage).toHaveBeenCalledWith(deps.dataFolder, '2026-08-01.jpg');
    expect(deleteImage).toHaveBeenCalledTimes(2);
  });

  it('deletes nothing when every image on disk is still retained', async () => {
    const deleteImage = vi.fn(async () => undefined);
    const deps = {
      dataFolder: fake('Pictures', 'BingWallpapers'),
      entries: [entry('2026-08-16')],
      listImageFiles: vi.fn(async () => ['2026-08-16.jpg']),
      deleteImage,
    };

    const orphaned = await pruneOrphanedImages(deps);

    expect(orphaned).toEqual([]);
    expect(deleteImage).not.toHaveBeenCalled();
  });

  it('never deletes a file it is told to keep, e.g. the applied wallpaper', async () => {
    const deleteImage = vi.fn(async () => undefined);
    const deps = {
      dataFolder: fake('Pictures', 'BingWallpapers'),
      entries: [entry('2026-08-16')],
      keepFileNames: ['2026-08-01.jpg'],
      listImageFiles: vi.fn(async () => ['2026-08-16.jpg', '2026-08-01.jpg']),
      deleteImage,
    };

    const orphaned = await pruneOrphanedImages(deps);

    expect(orphaned).toEqual([]);
    expect(deleteImage).not.toHaveBeenCalled();
  });
});
