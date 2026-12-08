import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { buildDownloadFilename, downloadWallpaper } from './download.js';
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

describe('buildDownloadFilename', () => {
  it('combines date and location into a .jpg filename', () => {
    const valletta = entry({ date: '2026-12-02', title: 'Morgendämmerung über Valletta', description: 'Die Altstadt von Valletta, Malta' });

    expect(buildDownloadFilename(valletta)).toBe('2026-12-02_Die Altstadt von Valletta, Malta.jpg');
  });

  it('strips filesystem-unsafe characters from the location', () => {
    expect(buildDownloadFilename(entry({ description: 'Foo: Bar/Baz*Qux?' }))).toBe('2026-08-16_Foo Bar Baz Qux.jpg');
  });
});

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
});
