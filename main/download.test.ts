import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { downloadWallpaper } from './download.js';
import type { StoredImageMetadata } from './storage.models.js';

// A native absolute path, so the tests hold on Windows and macOS alike.
const fake = (...parts: string[]) => path.join(path.sep, 'fake', ...parts);

function entry(overrides: Partial<StoredImageMetadata> = {}): StoredImageMetadata {
  return {
    date: '2026-08-16',
    title: 'A Snowy Mountain',
    description: 'Matterhorn, Switzerland',
    copyright: '© someone',
    copyrightlink: 'https://example.com',
    ...overrides,
  };
}

describe('downloadWallpaper', () => {
  it('copies a legacy entry\'s YYYY-MM-DD.jpg into the downloads folder under the sanitized filename', async () => {
    const copyFile = vi.fn(async () => undefined);

    const result = await downloadWallpaper(entry(), {
      dataFolder: fake('Pictures', 'BingWallpapers'),
      downloadsFolder: fake('Downloads'),
      copyFile,
    });

    expect(result).toEqual({ destinationPath: fake('Downloads', '2026-08-16_Matterhorn, Switzerland.jpg') });
    expect(copyFile).toHaveBeenCalledWith(
      fake('Pictures', 'BingWallpapers', '2026-08-16.jpg'),
      fake('Downloads', '2026-08-16_Matterhorn, Switzerland.jpg'),
    );
  });

  it('copies an entry with a recorded file name from that file', async () => {
    const copyFile = vi.fn(async () => undefined);

    await downloadWallpaper(entry({ fileName: '2026-08-16_Stored name.jpg' }), {
      dataFolder: fake('Pictures', 'BingWallpapers'),
      downloadsFolder: fake('Downloads'),
      copyFile,
    });

    expect(copyFile).toHaveBeenCalledWith(
      fake('Pictures', 'BingWallpapers', '2026-08-16_Stored name.jpg'),
      fake('Downloads', '2026-08-16_Matterhorn, Switzerland.jpg'),
    );
  });

  it('names the copy like the stored file, without the trailing dot Windows drops', async () => {
    const copyFile = vi.fn(async () => undefined);
    const fuji = entry({ description: 'Mount Fuji, Japan.', fileName: '2026-08-16_Mount Fuji, Japan.jpg' });

    const result = await downloadWallpaper(fuji, {
      dataFolder: fake('Pictures', 'BingWallpapers'),
      downloadsFolder: fake('Downloads'),
      copyFile,
    });

    expect(copyFile).toHaveBeenCalledWith(
      fake('Pictures', 'BingWallpapers', '2026-08-16_Mount Fuji, Japan.jpg'),
      fake('Downloads', '2026-08-16_Mount Fuji, Japan.jpg'),
    );
    expect(result).toEqual({ destinationPath: fake('Downloads', '2026-08-16_Mount Fuji, Japan.jpg') });
  });

  it('names the copy of an image without a location by its date', async () => {
    const copyFile = vi.fn(async () => undefined);

    const result = await downloadWallpaper(entry({ description: '', fileName: '2026-08-16.jpg' }), {
      dataFolder: fake('Pictures', 'BingWallpapers'),
      downloadsFolder: fake('Downloads'),
      copyFile,
    });

    expect(result).toEqual({ destinationPath: fake('Downloads', '2026-08-16.jpg') });
  });
});
