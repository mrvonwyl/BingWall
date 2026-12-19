import fs from 'node:fs/promises';
import path from 'node:path';
import type { WallpaperState, WallpaperStateUpdate } from './state.models.js';

export async function readState(folder: string): Promise<WallpaperState | null> {
  try {
    const raw = await fs.readFile(path.join(folder, 'state.json'), 'utf-8');
    return JSON.parse(raw) as WallpaperState;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof SyntaxError) {
      return null;
    }
    throw error;
  }
}

// The state is written from more than one place (a selection, a refresh). Each read-modify-write runs only
// after the previous one finished, so none undoes another.
let stateQueue: Promise<unknown> = Promise.resolve();

// Merges `update` into the saved state.
export function writeState(folder: string, update: WallpaperStateUpdate): Promise<void> {
  const run = stateQueue.then(async () => {
    const next = { ...(await readState(folder)), ...update };
    await fs.mkdir(folder, { recursive: true });
    const target = path.join(folder, 'state.json');
    const tempFile = `${target}.${process.pid}.tmp`;
    await fs.writeFile(tempFile, JSON.stringify(next, null, 2), 'utf-8');
    await fs.rename(tempFile, target);
  });
  stateQueue = run.catch(() => undefined);
  return run;
}
