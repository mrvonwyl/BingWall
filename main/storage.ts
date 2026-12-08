import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MAX_RETAINED_ENTRIES, type StoredImageMetadata } from './storage.models.js';

export function getDefaultDataFolder(): string {
  return path.join(os.homedir(), 'Pictures', 'BingWallpapers');
}

export async function relocateDataFolder(oldFolder: string, newFolder: string): Promise<void> {
  await fs.mkdir(newFolder, { recursive: true });

  let entries: string[];
  try {
    entries = await fs.readdir(oldFolder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return;
    }
    throw error;
  }

  for (const entry of entries) {
    const from = path.join(oldFolder, entry);
    const to = path.join(newFolder, entry);
    try {
      await fs.rename(from, to);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EXDEV') {
        throw error;
      }
      await fs.cp(from, to, { recursive: true });
      await fs.rm(from, { recursive: true });
    }
  }

  await fs.rmdir(oldFolder);
}

// Caps the list at the newest MAX_RETAINED_ENTRIES. `keepDate`'s entry (the selected wallpaper) is exempt
// from the cap and keeps its date-ordered place.
export function upsertMetadata(
  existing: StoredImageMetadata[],
  entry: StoredImageMetadata,
  keepDate?: string,
): StoredImageMetadata[] {
  const withoutDuplicate = existing.filter((e) => e.date !== entry.date);
  return [entry, ...withoutDuplicate].filter((e, index) => index < MAX_RETAINED_ENTRIES || e.date === keepDate);
}

export async function readMetadata(folder: string): Promise<StoredImageMetadata[]> {
  try {
    const raw = await fs.readFile(path.join(folder, 'metadata.json'), 'utf-8');
    return JSON.parse(raw) as StoredImageMetadata[];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || error instanceof SyntaxError) {
      return [];
    }
    throw error;
  }
}

export async function writeMetadata(folder: string, entries: StoredImageMetadata[]): Promise<void> {
  await fs.mkdir(folder, { recursive: true });
  const target = path.join(folder, 'metadata.json');
  const tempFile = `${target}.${process.pid}.tmp`;
  await fs.writeFile(tempFile, JSON.stringify(entries, null, 2), 'utf-8');
  await fs.rename(tempFile, target);
}

// Writes the image as `fileName` in the data folder; the name comes from `buildImageFileName`.
export async function saveImage(folder: string, fileName: string, data: ArrayBuffer): Promise<string> {
  await fs.mkdir(folder, { recursive: true });
  const imagePath = path.join(folder, fileName);
  // Written beside the target and renamed into place, so a half-written image never shows up in history.
  // The name is unique per call because downloads of the same date can overlap across refreshes.
  const tempFile = `${imagePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(tempFile, Buffer.from(data));
    await renameRetryingWhileLocked(tempFile, imagePath);
  } catch (error) {
    await fs.rm(tempFile, { force: true });
    throw error;
  }
  return imagePath;
}

// Explorer or antivirus may briefly hold the live wallpaper open, which makes replacing it fail on Windows.
const LOCKED_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const RENAME_ATTEMPTS = 4;
const RENAME_BACKOFF_MS = 50;

// Whether a file operation failed only because another process holds the file for now.
export function isLockedError(error: unknown): boolean {
  return LOCKED_CODES.has((error as NodeJS.ErrnoException | undefined)?.code ?? '');
}

async function renameRetryingWhileLocked(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await fs.rename(from, to);
      return;
    } catch (error) {
      if (attempt >= RENAME_ATTEMPTS || !isLockedError(error)) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, RENAME_BACKOFF_MS * attempt));
    }
  }
}

const UNSAFE_FILENAME_CHARS = /[<>:"/\\|?*\x00-\x1F]/g;
// In UTF-8 bytes, which also bounds the UTF-16 length Windows counts against its 260-character path limit.
// macOS allows 255 bytes per file name, which this leaves room for along with the date and a temp suffix.
const MAX_LOCATION_BYTES = 100;

// The name an entry's image is saved under: `YYYY-MM-DD_<location>.jpg`, or `YYYY-MM-DD.jpg` without a
// location. Download names its copy the same way, so the two always match.
export function buildImageFileName(entry: Pick<StoredImageMetadata, 'date' | 'description'>): string {
  const location = capLocation(entry.description.replace(UNSAFE_FILENAME_CHARS, ' ').replace(/\s+/g, ' ').trim())
    // Windows drops trailing dots and spaces from a file name, so the name on disk would differ.
    .replace(/[. ]+$/, '');
  return location ? `${entry.date}_${location}.jpg` : `${entry.date}.jpg`;
}

// Cuts at a word boundary where one falls in the second half of what fits, otherwise mid-word, never inside
// a character.
function capLocation(location: string): string {
  if (Buffer.byteLength(location) <= MAX_LOCATION_BYTES) {
    return location;
  }
  let fitting = '';
  for (const char of location) {
    if (Buffer.byteLength(fitting + char) > MAX_LOCATION_BYTES) {
      break;
    }
    fitting += char;
  }
  if (location[fitting.length] === ' ') {
    return fitting;
  }
  const lastSpace = fitting.lastIndexOf(' ');
  return lastSpace >= fitting.length / 2 ? fitting.slice(0, lastSpace) : fitting;
}

// The one place that decides which file in the data folder holds an entry's image.
export function storedImageFileName(entry: Pick<StoredImageMetadata, 'date' | 'fileName'>): string {
  return entry.fileName ?? `${entry.date}.jpg`;
}

export function resolveImagePath(folder: string, entry: Pick<StoredImageMetadata, 'date' | 'fileName'>): string {
  return path.join(folder, storedImageFileName(entry));
}

export async function listImageFiles(folder: string): Promise<string[]> {
  try {
    const files = await fs.readdir(folder);
    return files.filter((file) => file.endsWith('.jpg'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

export async function deleteImage(folder: string, fileName: string): Promise<void> {
  await fs.unlink(path.join(folder, fileName));
}

// Retries while the file is briefly locked, like `saveImage`; rejects with the last error otherwise.
export async function renameImage(folder: string, fromFileName: string, toFileName: string): Promise<void> {
  await renameRetryingWhileLocked(path.join(folder, fromFileName), path.join(folder, toFileName));
}
