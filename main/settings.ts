import fs from 'node:fs/promises';
import path from 'node:path';
import { MARKETS } from './bing.models.js';
import {
  DEFAULT_SETTINGS,
  SEARCH_ENGINES,
  type Settings,
  type SettingsRefresh,
  type SettingsUpdate,
  type SettingsUpdater,
} from './settings.models.js';

// Settings are changed from more than one place (the settings pane, an explicit selection turning daily
// auto-refresh off). Each read-modify-write runs only after the previous one finished, so none undoes another.
let settingsQueue: Promise<unknown> = Promise.resolve();

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = settingsQueue.then(task);
  settingsQueue = run.catch(() => undefined);
  return run;
}

// Resolves with the settings before and after the update, or null when the updater left them as they are.
export function updateSettings(folder: string, update: SettingsUpdater): Promise<SettingsUpdate | null> {
  return enqueue(async () => {
    const previous = await readSettings(folder);
    const next = update(previous);
    if (!next) {
      return null;
    }
    await writeSettings(folder, next);
    return { previous, next };
  });
}

// The settings once every update queued before this read has been written.
export function readSettingsInOrder(folder: string): Promise<Settings> {
  return enqueue(() => readSettings(folder));
}

export async function readSettings(folder: string): Promise<Settings> {
  try {
    const raw = await fs.readFile(path.join(folder, 'settings.json'), 'utf-8');
    const settings = { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<Settings>) };
    // A market Bing doesn't serve, such as the dropped de-CH, falls back to the default market;
    // an unknown search engine falls back to the default engine; a non-boolean keep-all or automatic updates
    // falls back to its default.
    return {
      ...settings,
      market: MARKETS.includes(settings.market) ? settings.market : DEFAULT_SETTINGS.market,
      searchEngine: SEARCH_ENGINES.includes(settings.searchEngine) ? settings.searchEngine : DEFAULT_SETTINGS.searchEngine,
      keepAllWallpapers:
        typeof settings.keepAllWallpapers === 'boolean' ? settings.keepAllWallpapers : DEFAULT_SETTINGS.keepAllWallpapers,
      autoUpdate: typeof settings.autoUpdate === 'boolean' ? settings.autoUpdate : DEFAULT_SETTINGS.autoUpdate,
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof SyntaxError) {
      return DEFAULT_SETTINGS;
    }
    throw error;
  }
}

export async function writeSettings(folder: string, settings: Settings): Promise<void> {
  await fs.mkdir(folder, { recursive: true });
  const target = path.join(folder, 'settings.json');
  const tempFile = `${target}.${process.pid}.tmp`;
  await fs.writeFile(tempFile, JSON.stringify(settings, null, 2), 'utf-8');
  await fs.rename(tempFile, target);
}

// The refresh a saved settings change calls for, or null for none. A new market replaces the stored images
// with its own (a market switch). Switching "Keep all wallpapers" off needs an ordinary refresh, which trims
// history to the newest 8 and prunes the rest; a market switch trims too, so one refresh covers both.
export function refreshAfterSettingsChange({ previous, next }: SettingsUpdate): SettingsRefresh | null {
  if (next.market !== previous.market) {
    return { replaceExisting: true };
  }
  if (previous.keepAllWallpapers && !next.keepAllWallpapers) {
    return { replaceExisting: false };
  }
  return null;
}
