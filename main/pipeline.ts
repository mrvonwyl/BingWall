import { ApplyFailedError } from './applier/applierHost.js';
import { buildImageUrl, downloadImage, fetchBingImages, toStoredMetadata } from './bing.js';
import { pruneOrphanedImages } from './history.js';
import { buildImageFileName, isLockedError, resolveImagePath, storedImageFileName } from './storage.js';
import { MAX_RETAINED_ENTRIES } from './storage.models.js';
import type { StoredImageMetadata } from './bing.models.js';
import type { ApplyOutcome } from './applier/applier.models.js';
import type { ImageJob, RunDailyUpdateDeps, RunDailyUpdateResult, TargetChoice } from './pipeline.models.js';

// Once `deps.signal` aborts, the refresh writes no more files or metadata, makes no new apply, and rejects
// with the signal's reason as soon as no file write is under way and an apply already sent (with its state
// write) has settled.
export async function runDailyUpdate(deps: RunDailyUpdateDeps): Promise<RunDailyUpdateResult> {
  const { signal } = deps;
  const images = await fetchBingImages(deps.fetchImpl, deps.market, signal);
  signal?.throwIfAborted();
  const newestMetadata = toStoredMetadata(images[0], deps.market);
  const resolution = deps.resolutionOverride ?? 'UHD';

  const stored = await deps.readMetadata(deps.dataFolder);
  signal?.throwIfAborted();
  // A stored date whose title differs from Bing's holds another image, e.g. one stored under Bing's UTC date
  // before images were dated by their market's day, so it is downloaded again.
  const storedByDate = new Map(stored.map((entry) => [entry.date, entry]));

  // Every download starts at once; each image lands on disk independently.
  const jobs: ImageJob[] = images.map((entry) => {
    const metadata = toStoredMetadata(entry, deps.market);
    const storedEntry = storedByDate.get(metadata.date);
    if (storedEntry?.title === metadata.title && !deps.replaceExisting) {
      return { metadata, downloaded: false, replacedStored: false, landed: Promise.resolve(resolveImagePath(deps.dataFolder, storedEntry)) };
    }
    const fileName = buildImageFileName(metadata);
    const landed = untilAborted(downloadImage(deps.fetchImpl, buildImageUrl(entry, resolution), signal), signal).then(
      (data) => {
        signal?.throwIfAborted();
        return deps.saveImage(deps.dataFolder, fileName, data);
      },
    );
    const replacedStored = storedEntry !== undefined && storedEntry.title !== metadata.title;
    return { metadata: { ...metadata, fileName }, downloaded: true, replacedStored, landed };
  });

  // Handles every download's outcome from the start, so none counts as unhandled while the target is chosen.
  const landing = Promise.allSettled(jobs.map((job) => job.landed));

  let choice: TargetChoice;
  try {
    choice = await pickTarget(jobs, deps);
  } catch (error) {
    // No file write may still be under way once the run settles.
    await landing;
    throw error;
  }
  // The apply goes out as soon as the target is on disk, while the other downloads carry on.
  const { target } = choice;
  const applying = applyWhenLanded(choice, deps);
  // Awaited below; this only stops an early state-write failure from counting as unhandled meanwhile.
  applying.catch(() => undefined);

  const settled = await landing;
  // Not cut short by an abort: an apply already sent must finish, and record its state if applied, before
  // this run settles, so nothing is written once the next refresh has started.
  const applied = await applying;
  signal?.throwIfAborted();

  // A failed date drops out of history, so its image is pruned like any other orphan.
  const failedDates = new Set<string>();
  jobs.forEach((job, index) => {
    if (settled[index].status === 'rejected') {
      failedDates.add(job.metadata.date);
    }
  });
  // Every download has landed, so this listing holds for the rest of the run.
  const imageFiles = await deps.listImageFiles(deps.dataFolder);
  const retain = (selectedDate: string | undefined) =>
    retainedMetadata(stored, jobs, failedDates, imageFiles, selectedDate, deps.keepAllWallpapers);

  // Read once this run's apply has settled, so a wallpaper it just applied counts as the selected one.
  let selectedDate = (await deps.readState(deps.dataFolder))?.selectedDate;
  // Renamed before pruning, so a renamed file is never mistaken for an orphan.
  const renamed = await renameToCurrentFileNames(retain(selectedDate), imageFiles, deps);
  let retained = withFileNames(retain(selectedDate), renamed);
  await deps.writeMetadata(deps.dataFolder, retained);
  // An explicit selection can land while the metadata is written; its entry and image must stay too.
  const latestSelectedDate = (await deps.readState(deps.dataFolder))?.selectedDate;
  if (latestSelectedDate !== selectedDate) {
    selectedDate = latestSelectedDate;
    retained = withFileNames(retain(selectedDate), renamed);
    await deps.writeMetadata(deps.dataFolder, retained);
  }

  await pruneOrphanedImages({
    dataFolder: deps.dataFolder,
    entries: retained,
    keepFileNames: selectedDate ? [appliedFileName(retained, selectedDate)] : [],
    listImageFiles: async () => imageFiles.map((file) => renamed.get(file) ?? file),
    deleteImage: deps.deleteImage,
  });

  if (target) {
    const targetResult = settled[jobs.indexOf(target)];
    if (targetResult.status === 'rejected') {
      throw targetResult.reason;
    }
  }
  if (applied?.outcome.kind === 'error') {
    throw new ApplyFailedError(applied.outcome);
  }

  const newest = settled[0];
  // Otherwise the newest entry's recorded file, which this run may have renamed.
  const newestEntry = retained.find((entry) => entry.date === newestMetadata.date) ?? newestMetadata;
  return {
    imagePath: newest.status === 'fulfilled' && jobs[0].downloaded ? newest.value : resolveImagePath(deps.dataFolder, newestEntry),
    metadata: newestMetadata,
    wallpaperChanged: applied?.outcome.kind === 'applied',
    failedDates: [...failedDates],
  };
}

// The daily image is the newest one Bing returns. A daily image newer than the last handled daily date (or any,
// with none recorded) is new: with daily auto-refresh on it is the target, and it counts as handled once
// applied; with the setting off it counts as handled straight away, so turning the setting on later applies
// nothing until the next new daily image. A daily image already handled is never applied again by this rule, so
// a wallpaper picked since stays.
//
// Whatever the setting, a selected date whose stored image turned out to be a different one is re-applied, so
// the desktop shows what the selection now holds. A market switch re-applies the selected date's new image, or
// the newest if that date isn't among the new market's images, and marks the new market's daily image handled:
// the switch already chose what to show.
async function pickTarget(jobs: ImageJob[], deps: RunDailyUpdateDeps): Promise<TargetChoice> {
  const state = await deps.readState(deps.dataFolder);
  const daily = jobs[0];
  const selected = jobs.find((job) => job.metadata.date === state?.selectedDate);
  if (deps.replaceExisting) {
    await markDailyHandled(daily, deps);
    return { target: selected ?? daily };
  }
  const lastHandled = state?.lastHandledDailyDate;
  const isNewDaily = lastHandled === undefined || daily.metadata.date > lastHandled;
  if (isNewDaily && deps.dailyAutoRefresh) {
    return { target: daily, marksDailyHandled: { replacing: lastHandled } };
  }
  if (isNewDaily) {
    await markDailyHandled(daily, deps);
  }
  return { target: selected?.replacedStored ? selected : undefined };
}

async function markDailyHandled(daily: ImageJob, deps: RunDailyUpdateDeps): Promise<void> {
  deps.signal?.throwIfAborted();
  await deps.writeState(deps.dataFolder, { lastHandledDailyDate: daily.metadata.date });
}

// The stored history with this run's downloads upserted by date, capped at the newest MAX_RETAINED_ENTRIES
// unless every wallpaper is kept. The cap applies whether or not anything was downloaded, so the first refresh
// after keep-all is switched off trims the archive. A failed date drops out of history. The selected wallpaper
// is the exception to both: it stays beyond the cap, in its date-ordered place, so history and the
// current-wallpaper lookup keep showing what is on the desktop, and it survives its own failed download while
// its image is still on disk. With every wallpaper kept, any stored date survives its failed download that way,
// so a flaky network never costs an archived image.
function retainedMetadata(
  stored: StoredImageMetadata[],
  jobs: ImageJob[],
  failedDates: Set<string>,
  imageFiles: string[],
  selectedDate: string | undefined,
  keepAll: boolean,
): StoredImageMetadata[] {
  const keepsFailed = (entry: StoredImageMetadata) =>
    (keepAll || entry.date === selectedDate) && imageFiles.includes(storedImageFileName(entry));
  const byDate = new Map<string, StoredImageMetadata>();
  for (const entry of stored) {
    if (!failedDates.has(entry.date) || keepsFailed(entry)) {
      byDate.set(entry.date, entry);
    }
  }
  for (const job of jobs) {
    if (job.downloaded && !failedDates.has(job.metadata.date)) {
      byDate.set(job.metadata.date, job.metadata);
    }
  }
  const newestFirst = [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
  if (keepAll) {
    return newestFirst;
  }
  return newestFirst.filter((entry, index) => index < MAX_RETAINED_ENTRIES || entry.date === selectedDate);
}

// Renames every entry's image whose file name isn't the one the current naming scheme gives, e.g. a legacy
// `YYYY-MM-DD.jpg`. Returns the new file name by old file name. An entry with neither file on disk is skipped,
// and a file another process holds keeps its old name until a later refresh.
async function renameToCurrentFileNames(
  entries: StoredImageMetadata[],
  imageFiles: string[],
  deps: RunDailyUpdateDeps,
): Promise<Map<string, string>> {
  const renamed = new Map<string, string>();
  for (const entry of entries) {
    const from = storedImageFileName(entry);
    const to = buildImageFileName(entry);
    if (from === to) {
      continue;
    }
    if (!imageFiles.includes(from)) {
      // Renamed by a run that stopped before it could record the new name.
      if (imageFiles.includes(to)) {
        renamed.set(from, to);
      }
      continue;
    }
    try {
      await deps.renameImage(deps.dataFolder, from, to);
    } catch (error) {
      // Locked: a later refresh tries again. Gone: deleted since it was listed, so there's nothing to rename.
      if (isLockedError(error) || (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') {
        continue;
      }
      throw error;
    }
    renamed.set(from, to);
  }
  return renamed;
}

function withFileNames(entries: StoredImageMetadata[], renamed: Map<string, string>): StoredImageMetadata[] {
  return entries.map((entry) => {
    const fileName = renamed.get(storedImageFileName(entry));
    return fileName ? { ...entry, fileName } : entry;
  });
}

// The selected wallpaper's file, which the desktop may still show even when its entry has left history.
function appliedFileName(retained: StoredImageMetadata[], selectedDate: string): string {
  return storedImageFileName(retained.find((entry) => entry.date === selectedDate) ?? { date: selectedDate });
}

// Settles like `promise`, or rejects with the signal's reason as soon as it aborts, whichever comes first.
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) {
    return promise;
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

// Never rejects for a download failure: that is reported through the job's own `landed` promise.
async function applyWhenLanded(choice: TargetChoice, deps: RunDailyUpdateDeps): Promise<{ outcome: ApplyOutcome } | null> {
  const { target } = choice;
  if (!target) {
    return null;
  }
  let imagePath: string;
  try {
    imagePath = await target.landed;
  } catch {
    return null;
  }
  if (deps.signal?.aborted) {
    return null;
  }

  const outcome = await deps.setWallpaper(imagePath);
  const date = target.metadata.date;
  // Only an applied wallpaper is remembered, so the saved selection always matches the desktop.
  if (outcome.kind === 'applied') {
    const marker = (await stillMarksDailyHandled(choice, deps)) ? { lastHandledDailyDate: date } : {};
    await deps.writeState(deps.dataFolder, { selectedDate: date, ...marker });
  } else if (outcome.kind === 'superseded' && (await stillMarksDailyHandled(choice, deps))) {
    // A newer apply, usually a pick, replaced the daily image's: that choice stands, so the daily image is
    // handled and a later refresh doesn't override the pick with it.
    await deps.writeState(deps.dataFolder, { lastHandledDailyDate: date });
  }
  return { outcome };
}

// Whether the applied or superseded target becomes the last handled daily date. Not once the marker has moved
// since the target was chosen: a newer refresh, such as a market switch, wrote it and its date stands.
async function stillMarksDailyHandled(choice: TargetChoice, deps: RunDailyUpdateDeps): Promise<boolean> {
  if (!choice.marksDailyHandled) {
    return false;
  }
  const state = await deps.readState(deps.dataFolder);
  return state?.lastHandledDailyDate === choice.marksDailyHandled.replacing;
}
