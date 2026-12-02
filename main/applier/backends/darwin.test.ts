import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDarwinBackend } from './darwin.js';
import type { DarwinNative, DarwinSetResult } from './darwin.models.js';

// Screens are a list of current image paths; setDesktopImage records the call and updates the screen.
function fakeNative(screens: Array<string | null>, failures: Record<number, DarwinSetResult> = {}) {
  const calls: string[] = [];
  const native: DarwinNative = {
    screenCount: () => screens.length,
    desktopImagePath: (screen) => screens[screen] ?? null,
    setDesktopImage: (screen, imagePath) => {
      calls.push(`set ${screen} ${imagePath}`);
      const failure = failures[screen];
      if (failure) {
        return failure;
      }
      screens[screen] = imagePath;
      return { ok: true };
    },
  };
  return { native, calls };
}

describe('darwin backend', () => {
  it('sets the image on every screen', async () => {
    const { native, calls } = fakeNative(['/old.jpg', '/old.jpg', null]);

    const result = await createDarwinBackend(native).apply('/a.jpg');

    expect(result).toEqual({ kind: 'applied' });
    expect(calls).toEqual(['set 0 /a.jpg', 'set 1 /a.jpg', 'set 2 /a.jpg']);
  });

  it('leaves screens alone that already show the image', async () => {
    const { native, calls } = fakeNative(['/a.jpg', '/old.jpg']);

    const result = await createDarwinBackend(native).apply('/a.jpg');

    expect(result).toEqual({ kind: 'applied' });
    expect(calls).toEqual(['set 1 /a.jpg']);
  });

  it('sets the image again after another one was requested, even while macOS still reports the old one', async () => {
    // macOS reports a new image only about 100 ms after setting it: A then straight back to X.
    const screens = ['/x.jpg'];
    const { native, calls } = fakeNative(screens);
    const backend = createDarwinBackend(native);

    await backend.apply('/a.jpg');
    screens[0] = '/x.jpg';
    await backend.apply('/x.jpg');

    expect(calls).toEqual(['set 0 /a.jpg', 'set 0 /x.jpg']);
  });

  it('still sets the other screens but replies os-rejected with the NSError code when one fails', async () => {
    const { native, calls } = fakeNative(['/old.jpg', '/old.jpg'], { 0: { ok: false, code: 4, message: 'The file doesn’t exist.' } });

    const result = await createDarwinBackend(native).apply('/a.jpg');

    expect(result).toMatchObject({ kind: 'error', error: 'os-rejected', code: 4 });
    expect(result.kind === 'error' && result.message).toContain('The file doesn’t exist.');
    expect(calls).toEqual(['set 0 /a.jpg', 'set 1 /a.jpg']);
  });

  it('describes itself as a per-monitor, persistent backend that covers only the active Space', () => {
    const { native } = fakeNative([]);

    expect(createDarwinBackend(native).capabilities()).toEqual({
      backend: 'darwin-nsworkspace',
      perMonitor: true,
      coversAllWorkspaces: false,
      persistsWithoutApp: true,
    });
  });
});

// Opt-in: this changes the real desktop wallpaper of the active Space (and restores it afterwards).
// Run by hand with `BINGWALL_DARWIN_IT=1 npx vitest run main/applier/backends`.
const enabled = process.platform === 'darwin' && process.env.BINGWALL_DARWIN_IT === '1';

// A 16x9 solid-colour baseline JPEG.
const TINY_JPEG_BASE64 =
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAJABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDweiiiv3M/LD//2Q==';

describe.skipIf(!enabled)('darwin backend (BINGWALL_DARWIN_IT)', () => {
  let tempDir: string;
  let previous: Array<string | null>;

  beforeAll(async () => {
    const { darwinNative } = await import('./darwinNative.js');
    previous = Array.from({ length: darwinNative.screenCount() }, (_, screen) => darwinNative.desktopImagePath(screen));
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bingwall-darwin-it-'));
  });

  afterAll(async () => {
    const { darwinNative } = await import('./darwinNative.js');
    previous.forEach((imagePath, screen) => {
      if (imagePath) {
        darwinNative.setDesktopImage(screen, imagePath);
      }
    });
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('applies a JPG to every screen', async () => {
    const { darwinNative } = await import('./darwinNative.js');
    const imagePath = path.join(tempDir, 'bingwall-it.jpg');
    await fs.writeFile(imagePath, Buffer.from(TINY_JPEG_BASE64, 'base64'));

    const result = await createDarwinBackend(darwinNative).apply(imagePath);

    expect(result).toEqual({ kind: 'applied' });
    // The read-back catches up asynchronously (about 100 ms), so poll for it.
    for (let screen = 0; screen < darwinNative.screenCount(); screen++) {
      await expect.poll(() => darwinNative.desktopImagePath(screen), { timeout: 3000 }).toBe(imagePath);
    }
  });

  it('reports a missing file as os-rejected', async () => {
    const { darwinNative } = await import('./darwinNative.js');

    const result = await createDarwinBackend(darwinNative).apply(path.join(tempDir, 'missing.jpg'));

    expect(result).toMatchObject({ kind: 'error', error: 'os-rejected', code: 4 });
  });
});
