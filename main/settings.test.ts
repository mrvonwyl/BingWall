import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readSettings, readSettingsInOrder, refreshAfterSettingsChange, updateSettings, writeSettings } from './settings.js';
import { DEFAULT_SETTINGS } from './settings.models.js';

describe('readSettings', () => {
  it('returns the default settings when no settings file exists yet', async () => {
    const result = await readSettings('C:\\fake\\Pictures\\BingWallpapers');

    expect(result).toEqual({ dailyAutoRefresh: true, resolutionOverride: null, market: 'de-DE', startMinimized: true, searchEngine: 'google', keepAllWallpapers: false, autoUpdate: true });
  });
});

describe('writeSettings + readSettings', () => {
  let tempFolder: string;

  afterEach(async () => {
    if (tempFolder) {
      await fs.rm(tempFolder, { recursive: true, force: true });
    }
  });

  it('round-trips a written settings value', async () => {
    tempFolder = await fs.mkdtemp(path.join(os.tmpdir(), 'bingwall-settings-'));

    await writeSettings(tempFolder, { dailyAutoRefresh: false, resolutionOverride: '1920x1080', market: 'en-GB', startMinimized: false, searchEngine: 'duckduckgo', keepAllWallpapers: true, autoUpdate: false });
    const result = await readSettings(tempFolder);

    expect(result).toEqual({ dailyAutoRefresh: false, resolutionOverride: '1920x1080', market: 'en-GB', startMinimized: false, searchEngine: 'duckduckgo', keepAllWallpapers: true, autoUpdate: false });
  });

  it('starts minimized when an older settings file has no such field, keeping its other values', async () => {
    tempFolder = await fs.mkdtemp(path.join(os.tmpdir(), 'bingwall-settings-'));
    await fs.writeFile(
      path.join(tempFolder, 'settings.json'),
      JSON.stringify({ dailyAutoRefresh: false, resolutionOverride: 'UHD', market: 'en-US' }),
      'utf-8',
    );

    const result = await readSettings(tempFolder);

    expect(result).toEqual({ dailyAutoRefresh: false, resolutionOverride: 'UHD', market: 'en-US', startMinimized: true, searchEngine: 'google', keepAllWallpapers: false, autoUpdate: true });
  });

  it('keeps the ja-JP market', async () => {
    tempFolder = await fs.mkdtemp(path.join(os.tmpdir(), 'bingwall-settings-'));

    await writeSettings(tempFolder, { dailyAutoRefresh: true, resolutionOverride: null, market: 'ja-JP', startMinimized: true, searchEngine: 'google', keepAllWallpapers: false, autoUpdate: true });
    const result = await readSettings(tempFolder);

    expect(result.market).toBe('ja-JP');
  });

  it('replaces the dropped de-CH market with de-DE, keeping the other values', async () => {
    tempFolder = await fs.mkdtemp(path.join(os.tmpdir(), 'bingwall-settings-'));
    await fs.writeFile(
      path.join(tempFolder, 'settings.json'),
      JSON.stringify({ dailyAutoRefresh: false, resolutionOverride: 'UHD', market: 'de-CH', startMinimized: false, searchEngine: 'google' }),
      'utf-8',
    );

    const result = await readSettings(tempFolder);

    expect(result).toEqual({ dailyAutoRefresh: false, resolutionOverride: 'UHD', market: 'de-DE', startMinimized: false, searchEngine: 'google', keepAllWallpapers: false, autoUpdate: true });
  });
});

describe('readSettings search engine', () => {
  let tempFolder: string;

  afterEach(async () => {
    await fs.rm(tempFolder, { recursive: true, force: true });
  });

  it('falls back to Google for a search engine it does not know, keeping the other values', async () => {
    tempFolder = await fs.mkdtemp(path.join(os.tmpdir(), 'bingwall-settings-'));
    await fs.writeFile(
      path.join(tempFolder, 'settings.json'),
      JSON.stringify({ dailyAutoRefresh: false, resolutionOverride: 'UHD', market: 'en-US', startMinimized: false, searchEngine: 'altavista' }),
      'utf-8',
    );

    const result = await readSettings(tempFolder);

    expect(result).toEqual({ dailyAutoRefresh: false, resolutionOverride: 'UHD', market: 'en-US', startMinimized: false, searchEngine: 'google', keepAllWallpapers: false, autoUpdate: true });
  });
});

describe('updateSettings', () => {
  let tempFolder: string;

  afterEach(async () => {
    if (tempFolder) {
      await fs.rm(tempFolder, { recursive: true, force: true });
    }
  });

  it('runs concurrent updates one after another, so none undoes another', async () => {
    tempFolder = await fs.mkdtemp(path.join(os.tmpdir(), 'bingwall-settings-'));
    await writeSettings(tempFolder, { dailyAutoRefresh: true, resolutionOverride: null, market: 'de-DE', startMinimized: true, searchEngine: 'google', keepAllWallpapers: false, autoUpdate: true });

    const [market, autoRefresh] = await Promise.all([
      updateSettings(tempFolder, (current) => ({ ...current, market: 'en-GB' })),
      updateSettings(tempFolder, (current) => ({ ...current, dailyAutoRefresh: false })),
    ]);

    expect(market).toEqual({
      previous: { dailyAutoRefresh: true, resolutionOverride: null, market: 'de-DE', startMinimized: true, searchEngine: 'google', keepAllWallpapers: false, autoUpdate: true },
      next: { dailyAutoRefresh: true, resolutionOverride: null, market: 'en-GB', startMinimized: true, searchEngine: 'google', keepAllWallpapers: false, autoUpdate: true },
    });
    expect(autoRefresh?.next).toEqual({ dailyAutoRefresh: false, resolutionOverride: null, market: 'en-GB', startMinimized: true, searchEngine: 'google', keepAllWallpapers: false, autoUpdate: true });
    expect(await readSettings(tempFolder)).toEqual({ dailyAutoRefresh: false, resolutionOverride: null, market: 'en-GB', startMinimized: true, searchEngine: 'google', keepAllWallpapers: false, autoUpdate: true });
  });

  it('writes nothing when the update returns null', async () => {
    tempFolder = await fs.mkdtemp(path.join(os.tmpdir(), 'bingwall-settings-'));

    const result = await updateSettings(tempFolder, () => null);

    expect(result).toBeNull();
    await expect(fs.readdir(tempFolder)).resolves.toEqual([]);
  });

  it('keeps running later updates after one fails', async () => {
    tempFolder = await fs.mkdtemp(path.join(os.tmpdir(), 'bingwall-settings-'));

    const failing = updateSettings(tempFolder, () => {
      throw new Error('boom');
    });
    const later = updateSettings(tempFolder, (current) => ({ ...current, market: 'en-US' }));

    await expect(failing).rejects.toThrow('boom');
    await expect(later).resolves.toMatchObject({ next: { market: 'en-US' } });
  });

  it('reads the settings only after the updates queued before it', async () => {
    tempFolder = await fs.mkdtemp(path.join(os.tmpdir(), 'bingwall-settings-'));

    void updateSettings(tempFolder, (current) => ({ ...current, dailyAutoRefresh: false }));
    const result = await readSettingsInOrder(tempFolder);

    expect(result.dailyAutoRefresh).toBe(false);
  });
});

describe('readSettings automatic updates', () => {
  let tempFolder: string;

  afterEach(async () => {
    await fs.rm(tempFolder, { recursive: true, force: true });
  });

  it('is on when an older settings file has no such field', async () => {
    tempFolder = await fs.mkdtemp(path.join(os.tmpdir(), 'bingwall-settings-'));
    await fs.writeFile(path.join(tempFolder, 'settings.json'), JSON.stringify({ market: 'en-US' }), 'utf-8');

    const result = await readSettings(tempFolder);

    expect(result.autoUpdate).toBe(true);
  });

  it('is off when the settings file says so', async () => {
    tempFolder = await fs.mkdtemp(path.join(os.tmpdir(), 'bingwall-settings-'));
    await fs.writeFile(path.join(tempFolder, 'settings.json'), JSON.stringify({ autoUpdate: false }), 'utf-8');

    const result = await readSettings(tempFolder);

    expect(result.autoUpdate).toBe(false);
  });

  it('is on for a value that is not a boolean', async () => {
    tempFolder = await fs.mkdtemp(path.join(os.tmpdir(), 'bingwall-settings-'));
    await fs.writeFile(path.join(tempFolder, 'settings.json'), JSON.stringify({ autoUpdate: 'no' }), 'utf-8');

    const result = await readSettings(tempFolder);

    expect(result.autoUpdate).toBe(true);
  });
});

describe('readSettings keep all wallpapers', () => {
  let tempFolder: string;

  afterEach(async () => {
    await fs.rm(tempFolder, { recursive: true, force: true });
  });

  it('keeps all wallpapers when the settings file says so', async () => {
    tempFolder = await fs.mkdtemp(path.join(os.tmpdir(), 'bingwall-settings-'));
    await fs.writeFile(path.join(tempFolder, 'settings.json'), JSON.stringify({ keepAllWallpapers: true }), 'utf-8');

    const result = await readSettings(tempFolder);

    expect(result.keepAllWallpapers).toBe(true);
  });

  it('is off when an older settings file has no such field', async () => {
    tempFolder = await fs.mkdtemp(path.join(os.tmpdir(), 'bingwall-settings-'));
    await fs.writeFile(path.join(tempFolder, 'settings.json'), JSON.stringify({ market: 'en-US' }), 'utf-8');

    const result = await readSettings(tempFolder);

    expect(result.keepAllWallpapers).toBe(false);
  });

  it('is off for a value that is not a boolean, keeping the other values', async () => {
    tempFolder = await fs.mkdtemp(path.join(os.tmpdir(), 'bingwall-settings-'));
    await fs.writeFile(
      path.join(tempFolder, 'settings.json'),
      JSON.stringify({ dailyAutoRefresh: false, resolutionOverride: 'UHD', market: 'en-US', startMinimized: false, searchEngine: 'bing', keepAllWallpapers: 'yes' }),
      'utf-8',
    );

    const result = await readSettings(tempFolder);

    expect(result).toEqual({ dailyAutoRefresh: false, resolutionOverride: 'UHD', market: 'en-US', startMinimized: false, searchEngine: 'bing', keepAllWallpapers: false, autoUpdate: true });
  });
});

describe('refreshAfterSettingsChange', () => {
  const settings = (change: Partial<typeof DEFAULT_SETTINGS> = {}) => ({ ...DEFAULT_SETTINGS, ...change });

  it('starts an ordinary refresh when keep all wallpapers is switched off, so history is trimmed at once', () => {
    const update = { previous: settings({ keepAllWallpapers: true }), next: settings({ keepAllWallpapers: false }) };

    expect(refreshAfterSettingsChange(update)).toEqual({ replaceExisting: false });
  });

  it('starts no refresh when keep all wallpapers is switched on', () => {
    const update = { previous: settings({ keepAllWallpapers: false }), next: settings({ keepAllWallpapers: true }) };

    expect(refreshAfterSettingsChange(update)).toBeNull();
  });

  it('starts a market switch when the market changes', () => {
    const update = { previous: settings({ market: 'de-DE' }), next: settings({ market: 'en-US' }) };

    expect(refreshAfterSettingsChange(update)).toEqual({ replaceExisting: true });
  });

  it('starts one market switch when the market changes as keep all wallpapers is switched off', () => {
    const update = {
      previous: settings({ market: 'de-DE', keepAllWallpapers: true }),
      next: settings({ market: 'en-US', keepAllWallpapers: false }),
    };

    expect(refreshAfterSettingsChange(update)).toEqual({ replaceExisting: true });
  });

  it('starts no refresh for any other change', () => {
    const update = { previous: settings(), next: settings({ dailyAutoRefresh: false, startMinimized: false }) };

    expect(refreshAfterSettingsChange(update)).toBeNull();
  });
});
