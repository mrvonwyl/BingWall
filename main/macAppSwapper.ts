import { execFile, spawn } from 'node:child_process';
import { closeSync, constants, copyFileSync, createWriteStream, openSync } from 'node:fs';
import fs from 'node:fs/promises';
import https from 'node:https';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import type { MacAppSwapper, MacAppSwapperDeps, MacRelease, SwapOptions } from './macAppSwapper.models.js';

const execFileAsync = promisify(execFile);
const APP_NAME = 'BingWall.app';
const MAX_REDIRECTS = 5;
const DOWNLOAD_IDLE_TIMEOUT_MS = 60_000;

// macOS: the file work of a self-update. Not unit-tested: check it by hand on a real Mac (see the spec).
export function createMacAppSwapper(deps: MacAppSwapperDeps): MacAppSwapper {
  const { appBundlePath, stagingFolder, helperScriptPath, pid, helperLogPath } = deps;
  const stagedApp = path.join(stagingFolder, APP_NAME);
  // The helper runs from the staging folder, not from inside the app it moves aside and removes.
  const stagedHelper = path.join(stagingFolder, path.basename(helperScriptPath));

  async function canReplaceApp(): Promise<boolean> {
    // A mounted disk image is read-only, and a translocated app runs from a random read-only path: replacing
    // either would not update the app the user opens.
    if (path.extname(appBundlePath) !== '.app' || appBundlePath.startsWith('/Volumes/') || appBundlePath.includes('/AppTranslocation/')) {
      return false;
    }
    try {
      // Moving the app aside and the new one in only needs its folder to be writable.
      await fs.access(path.dirname(appBundlePath), constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }

  async function stage({ version, zipUrl }: MacRelease): Promise<void> {
    await removeStaging();
    await fs.mkdir(stagingFolder, { recursive: true });
    try {
      const zipPath = path.join(stagingFolder, `BingWall-${version}.zip`);
      // Node's HTTP client sets no quarantine flag, so the new app opens without a Gatekeeper warning.
      await download(zipUrl, zipPath);
      // ditto keeps the bundle's symlinks, permissions and signature intact, as Finder's unzip does.
      await execFileAsync('/usr/bin/ditto', ['-x', '-k', zipPath, stagingFolder]);
      await fs.rm(zipPath);
      const { stdout } = await execFileAsync('/usr/bin/plutil', [
        '-extract',
        'CFBundleShortVersionString',
        'raw',
        '-o',
        '-',
        path.join(stagedApp, 'Contents', 'Info.plist'),
      ]);
      const stagedVersion = stdout.trim();
      if (stagedVersion !== version) {
        throw new Error(`the downloaded app is version ${stagedVersion}, not ${version}`);
      }
    } catch (error) {
      await removeStaging();
      throw error;
    }
  }

  function swapOnExit({ relaunch }: SwapOptions): Promise<void> {
    return new Promise((resolve, reject) => {
      let log: number | undefined;
      try {
        copyFileSync(helperScriptPath, stagedHelper);
        log = openSync(helperLogPath, 'w');
        const helper = spawn('/bin/sh', [stagedHelper, String(pid), appBundlePath, stagedApp, relaunch ? '1' : '0'], {
          // Its own session, so it outlives BingWall.
          detached: true,
          stdio: ['ignore', log, log],
        });
        helper.once('spawn', resolve);
        helper.once('error', reject);
        helper.unref();
      } catch (error) {
        reject(error);
      } finally {
        if (log !== undefined) {
          closeSync(log);
        }
      }
    });
  }

  function removeStaging(): Promise<void> {
    return fs.rm(stagingFolder, { recursive: true, force: true });
  }

  return { canReplaceApp, stage, swapOnExit };
}

// Downloads `url` to `destination`, following GitHub's redirects to its download host.
function download(url: string, destination: string, redirects = 0): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { headers: { 'User-Agent': 'BingWall' } }, (response) => {
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume();
        if (redirects >= MAX_REDIRECTS) {
          reject(new Error(`too many redirects downloading ${url}`));
          return;
        }
        resolve(download(new URL(response.headers.location, url).toString(), destination, redirects + 1));
        return;
      }
      if (status !== 200) {
        response.resume();
        reject(new Error(`HTTP ${status} downloading ${url}`));
        return;
      }
      pipeline(response, createWriteStream(destination)).then(resolve, reject);
    });
    request.on('error', reject);
    request.setTimeout(DOWNLOAD_IDLE_TIMEOUT_MS, () => request.destroy(new Error(`download of ${url} timed out`)));
  });
}
