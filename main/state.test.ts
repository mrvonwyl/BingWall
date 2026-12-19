import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readState, writeState } from './state.js';

describe('readState', () => {
  it('returns null when no state file exists yet', async () => {
    const result = await readState('C:\\fake\\Pictures\\BingWallpapers');

    expect(result).toBeNull();
  });
});

describe('writeState + readState', () => {
  let tempFolder: string;

  afterEach(async () => {
    if (tempFolder) {
      await fs.rm(tempFolder, { recursive: true, force: true });
    }
  });

  it('round-trips a written state value', async () => {
    tempFolder = await fs.mkdtemp(path.join(os.tmpdir(), 'bingwall-state-'));

    await writeState(tempFolder, { selectedDate: '2026-08-15' });
    const result = await readState(tempFolder);

    expect(result).toEqual({ selectedDate: '2026-08-15' });
  });

  it('keeps the last handled daily date when a selection is written, and the selected date when the marker is', async () => {
    tempFolder = await fs.mkdtemp(path.join(os.tmpdir(), 'bingwall-state-'));

    await writeState(tempFolder, { lastHandledDailyDate: '2026-08-16' });
    await writeState(tempFolder, { selectedDate: '2026-08-14' });
    expect(await readState(tempFolder)).toEqual({ selectedDate: '2026-08-14', lastHandledDailyDate: '2026-08-16' });

    await writeState(tempFolder, { lastHandledDailyDate: '2026-08-17' });
    expect(await readState(tempFolder)).toEqual({ selectedDate: '2026-08-14', lastHandledDailyDate: '2026-08-17' });
  });

  it('keeps both values when a selection and the marker are written at the same time', async () => {
    tempFolder = await fs.mkdtemp(path.join(os.tmpdir(), 'bingwall-state-'));

    await Promise.all([
      writeState(tempFolder, { selectedDate: '2026-08-14' }),
      writeState(tempFolder, { lastHandledDailyDate: '2026-08-16' }),
    ]);

    expect(await readState(tempFolder)).toEqual({ selectedDate: '2026-08-14', lastHandledDailyDate: '2026-08-16' });
  });
});
