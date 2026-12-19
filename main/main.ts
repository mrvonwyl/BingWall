import { app, BrowserWindow, Tray, Menu, dialog, ipcMain, nativeImage, powerMonitor, screen, shell, systemPreferences, utilityProcess } from 'electron';
import electronUpdater from 'electron-updater';
const { autoUpdater } = electronUpdater;
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ApplyFailedError, createApplierHost } from './applier/applierHost.js';
import { readBootstrapPointer, writeBootstrapPointer } from './bootstrap.js';
import { getCurrentWallpaper } from './currentWallpaper.js';
import type { CurrentWallpaperResult } from './currentWallpaper.models.js';
import { downloadWallpaper } from './download.js';
import { shouldOpenExternally } from './externalLinks.js';
import { getHistory } from './history.js';
import { createMacAppSwapper } from './macAppSwapper.js';
import { runDailyUpdate } from './pipeline.js';
import type { RunDailyUpdateResult } from './pipeline.models.js';
import { describePartialDownloadFailure, describeRefreshError } from './refreshError.js';
import { createRefreshRunner } from './refreshRunner.js';
import type { RefreshRun } from './refreshRunner.models.js';
import { readSettings, readSettingsInOrder, refreshAfterSettingsChange, updateSettings } from './settings.js';
import { DEFAULT_SETTINGS, type Settings } from './settings.models.js';
import { selectWallpaper } from './selectWallpaper.js';
import { loginItemSettings, readStartupSettings, shouldShowWindowAtStartup, wasOpenedAtLogin } from './startupVisibility.js';
import { readState, writeState } from './state.js';
import { deleteImage, getDefaultDataFolder, listImageFiles, readMetadata, relocateDataFolder, renameImage, saveImage, writeMetadata } from './storage.js';
import { buildTrayMenuTemplate } from './trayMenu.js';
import { createUpdates } from './updates.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..', '..');

// Wallpapers are applied by a long-lived utilityProcess, so main never makes a blocking OS call.
// Forked lazily on the first apply; Electron ends it with the app.
const applierHost = createApplierHost({
  forkApplier: () =>
    utilityProcess.fork(path.join(__dirname, 'applier', 'applierChild.js'), [], { serviceName: 'BingWall wallpaper applier' }),
  logError: (message, details) => console.error(message, details ?? ''),
});
// History selection and every refresh share this one host, ordered by arrival in main.
// The last requested path is what a Space switch re-applies on macOS: it is recorded before the
// selection's state is saved, so a re-apply in between can't bring back the previous image.
let lastWallpaperPath: string | null = null;
const setWallpaper = (imagePath: string) => {
  lastWallpaperPath = imagePath;
  return applierHost.apply(imagePath);
};

const BACKGROUND_REFRESH_INTERVAL_MS = 60 * 60 * 1000;
const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;
const isMac = process.platform === 'darwin';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let dataFolder = getDefaultDataFolder();

// The update status for both OSes: electron-updater on Windows, the latest GitHub release and the Mac app
// swapper on macOS.
const updates = createUpdates({
  platform: process.platform,
  currentVersion: app.getVersion(),
  isPackaged: app.isPackaged,
  // Replaced by the saved setting in startApp, before the first check.
  autoUpdate: DEFAULT_SETTINGS.autoUpdate,
  updater: autoUpdater,
  macAppSwapper: createMacAppSwapper({
    // The executable sits at BingWall.app/Contents/MacOS/BingWall.
    appBundlePath: path.resolve(process.execPath, '..', '..', '..'),
    stagingFolder: path.join(getAppDataFolder(), 'update'),
    helperScriptPath: path.join(projectRoot, 'main', 'swapMacApp.sh'),
    pid: process.pid,
    helperLogPath: path.join(getAppDataFolder(), 'update.log'),
  }),
  fetchImpl: fetch,
  openExternal: (url) => void shell.openExternal(url),
  prepareToQuit,
  quit: () => app.quit(),
  logError: (message, error) => console.error(message, error),
});

// Quitting, unlike closing the window, really closes it instead of hiding it to the tray. Restart to update
// goes through here too, so the installer can replace the app.
function prepareToQuit(): void {
  isQuitting = true;
}

function getDataFolder(): string {
  return dataFolder;
}

function getAppDataFolder(): string {
  return path.join(app.getPath('appData'), 'BingWall');
}

function createWindow(show: boolean): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 720,
    minWidth: 800,
    minHeight: 450,
    useContentSize: true,
    autoHideMenuBar: true,
    backgroundColor: '#000000',
    show,
    webPreferences: {
      preload: path.join(projectRoot, 'dist', 'preload', 'preload.cjs'),
    },
  });

  mainWindow.setAspectRatio(16 / 9);
  if (show) {
    showDockIcon();
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (shouldOpenExternally(url)) {
      void shell.openExternal(url);
    } else {
      console.warn(`Refused to open external link: ${url}`);
    }
    return { action: 'deny' };
  });

  mainWindow.on('close', (event) => {
    if (isQuitting) {
      return;
    }
    event.preventDefault();
    mainWindow?.hide();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    hideDockIcon();
  });

  // On macOS BingWall lives in the menu bar; the Dock icon (and Cmd-Tab entry) is only there while the window is.
  mainWindow.on('show', showDockIcon);
  mainWindow.on('hide', hideDockIcon);

  mainWindow.loadFile(path.join(projectRoot, 'renderer', 'index.html'));
}

// Brings the window back from the tray or the taskbar, recreating it if it was destroyed.
function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow(true);
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
  if (isMac) {
    // A menu-bar app isn't active when its menu is used, so bring it forward along with the window.
    app.focus({ steal: true });
  }
}

function showDockIcon(): void {
  if (isMac) {
    void app.dock.show();
  }
}

function hideDockIcon(): void {
  if (isMac) {
    app.dock.hide();
  }
}

function buildTrayMenu(): Menu {
  return Menu.buildFromTemplate(
    buildTrayMenuTemplate({
      updateStatus: updates.status(),
      actions: {
        open: showMainWindow,
        refresh: () => void safeRefreshWallpaper(),
        openFolder: () => void shell.openPath(getDataFolder()),
        installUpdate: () => updates.install(),
        quit: () => {
          prepareToQuit();
          app.quit();
        },
      },
    }),
  );
}

function createTray(): void {
  // macOS: a monochrome template image that follows the menu bar's light/dark look.
  const iconFile = isMac ? 'trayTemplate.png' : 'icon.png';
  const icon = nativeImage.createFromPath(path.join(projectRoot, 'build', iconFile));
  tray = new Tray(icon);
  tray.setToolTip('BingWall');

  if (isMac) {
    // Menu-bar convention: any click opens the menu, built fresh so it is current.
    const popUp = () => tray?.popUpContextMenu(buildTrayMenu());
    tray.on('click', popUp);
    tray.on('right-click', popUp);
    return;
  }

  tray.setContextMenu(buildTrayMenu());
  tray.on('click', showMainWindow);
  tray.on('right-click', () => {
    tray?.setContextMenu(buildTrayMenu());
  });
}

// Versioned by mtime so the renderer doesn't show a cached image after a date's file is replaced.
async function toImageUrl(imagePath: string): Promise<string> {
  const url = pathToFileURL(imagePath).toString();
  try {
    const { mtimeMs } = await fs.stat(imagePath);
    return `${url}?v=${Math.round(mtimeMs)}`;
  } catch {
    return url;
  }
}

async function toWallpaperPayload(result: CurrentWallpaperResult) {
  if (!result) {
    return null;
  }

  return { metadata: result.metadata, imageUrl: await toImageUrl(result.imagePath) };
}

// Mirrors RefreshResultPayload in preload.models.cts and renderer/index.models.ts.
type RefreshResult =
  | { ok: true; current: Awaited<ReturnType<typeof toWallpaperPayload>>; wallpaperChanged: boolean; warning?: string }
  | { ok: false; error: string }
  | { superseded: true };

async function refreshWallpaper({ replaceExisting, signal }: RefreshRun): Promise<RunDailyUpdateResult> {
  const settings = await readSettings(getDataFolder());

  // A market switch re-applies the selected wallpaper from its new file inside the pipeline.
  return runDailyUpdate({
    fetchImpl: fetch,
    signal,
    market: settings.market,
    replaceExisting,
    resolutionOverride: settings.resolutionOverride,
    dataFolder: getDataFolder(),
    dailyAutoRefresh: settings.dailyAutoRefresh,
    keepAllWallpapers: settings.keepAllWallpapers,
    readMetadata,
    writeMetadata,
    saveImage,
    setWallpaper,
    listImageFiles,
    deleteImage,
    renameImage,
    readState,
    writeState,
  });
}

// Every refresh (daily, manual, timer, resume/unlock, market switch) aborts the one in flight.
const refreshRunner = createRefreshRunner({ run: refreshWallpaper });

async function performRefresh(replaceExisting = false): Promise<RefreshResult> {
  let result: RefreshResult;

  try {
    const outcome = await refreshRunner.refresh(replaceExisting);
    if (outcome.status === 'aborted') {
      // A newer refresh replaced this one and pushes its own result; this one reports nothing.
      return { superseded: true };
    }
    const { failedDates, wallpaperChanged } = outcome.value;
    const current = await getCurrentWallpaper({ dataFolder: getDataFolder(), readMetadata, readState });
    result = { ok: true, current: await toWallpaperPayload(current), wallpaperChanged };
    if (failedDates.length > 0) {
      console.warn('BingWall: some images failed to download', failedDates);
      result.warning = describePartialDownloadFailure(failedDates);
    }
  } catch (error) {
    console.error('BingWall: refresh failed', error);
    result = { ok: false, error: describeRefreshError(error) };
  }
  await forgetRenamedWallpaperPath();

  mainWindow?.webContents.send('refresh-result', result);
  return result;
}

// A refresh may rename the selected wallpaper's file without applying it again. Once the recorded path's file
// is gone, a Space switch re-applies the selected entry from its new name instead. A path whose file exists
// is kept: it may belong to a selection whose apply is under way and whose state isn't saved yet.
async function forgetRenamedWallpaperPath(): Promise<void> {
  const recorded = lastWallpaperPath;
  if (recorded === null) {
    return;
  }
  try {
    await fs.access(recorded);
  } catch {
    // A newer apply may have recorded its own path meanwhile.
    if (lastWallpaperPath === recorded) {
      lastWallpaperPath = null;
    }
  }
}

async function safeRefreshWallpaper(): Promise<void> {
  await performRefresh();
}

ipcMain.handle('get-current-wallpaper', async () => {
  const result = await getCurrentWallpaper({ dataFolder: getDataFolder(), readMetadata, readState });
  return toWallpaperPayload(result);
});

ipcMain.handle('get-history', async () => {
  const items = await getHistory({ dataFolder: getDataFolder(), readMetadata });

  return Promise.all(items.map(async (item) => ({ metadata: item.metadata, imageUrl: await toImageUrl(item.imagePath) })));
});

ipcMain.handle('select-wallpaper', async (_event, date: string) => {
  const result = await selectWallpaper(date, {
    dataFolder: getDataFolder(),
    readMetadata,
    setWallpaper,
    writeState,
    updateSettings,
    logError: (message, error) => console.error(message, error),
  });

  switch (result?.status) {
    case undefined:
      return null;
    case 'applied':
      return { status: 'applied', current: await toWallpaperPayload(result), updatedSettings: result.updatedSettings };
    case 'superseded':
      return { status: 'superseded' };
    case 'error':
      return { status: 'error', error: result.error.error, message: describeRefreshError(new ApplyFailedError(result.error)) };
  }
});

ipcMain.handle('download-wallpaper', async (_event, date: string) => {
  const entries = await readMetadata(getDataFolder());
  const metadata = entries.find((entry) => entry.date === date);

  if (!metadata) {
    return null;
  }

  const result = await downloadWallpaper(metadata, {
    dataFolder: getDataFolder(),
    downloadsFolder: app.getPath('downloads'),
    copyFile: (source, destination) => fs.copyFile(source, destination),
  });

  return result.destinationPath;
});

ipcMain.handle('get-settings', async () => {
  return readSettingsInOrder(getDataFolder());
});

// Takes only the changed fields, so a stale renderer copy can't undo a change made elsewhere meanwhile.
ipcMain.handle('update-settings', async (_event, change: Partial<Settings>) => {
  const update = await updateSettings(getDataFolder(), (current) => ({ ...current, ...change }));
  const { previous, next } = update!;

  if (next.autoUpdate !== previous.autoUpdate) {
    updates.setAutoUpdate(next.autoUpdate);
  }

  const refresh = refreshAfterSettingsChange({ previous, next });
  if (refresh) {
    void performRefresh(refresh.replaceExisting);
  }

  return next;
});

// "Launch at startup" is the OS login item, not a saved setting, so it is read from the OS each time.
function launchOnLogin(): boolean {
  return app.getLoginItemSettings(loginItemSettings(true)).openAtLogin;
}

ipcMain.handle('get-launch-on-login', () => launchOnLogin());

ipcMain.handle('set-launch-on-login', (_event, enabled: boolean) => {
  app.setLoginItemSettings(loginItemSettings(enabled));
  return launchOnLogin();
});

ipcMain.handle('refresh-wallpaper', async () => {
  return performRefresh();
});

ipcMain.handle('get-system-locale', () => {
  return app.getSystemLocale();
});

ipcMain.handle('get-data-folder', () => {
  return getDataFolder();
});

ipcMain.handle('open-data-folder', async () => {
  await shell.openPath(getDataFolder());
});

ipcMain.handle('choose-data-folder', async () => {
  if (!mainWindow) {
    return null;
  }

  const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory', 'createDirectory'] });
  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }

  return result.filePaths[0];
});

ipcMain.handle('relocate-data-folder', async (_event, newFolder: string) => {
  await relocateDataFolder(getDataFolder(), newFolder);
  dataFolder = newFolder;
  await writeBootstrapPointer(getAppDataFolder(), { dataFolder });
  return dataFolder;
});

// Mirrors UpdateInfo in preload.models.cts and renderer/index.models.ts.
ipcMain.handle('get-update-info', () => ({ appVersion: app.getVersion(), status: updates.status() }));

// The settings pane's Check for updates: a manual check, so its failure is shown.
ipcMain.handle('check-for-updates', () => updates.check({ manual: true }));

ipcMain.handle('install-update', () => {
  updates.install();
});

// Pushed to the window as it changes, so the notice and the settings pane follow it without a reopen.
updates.onChange((status) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('update-status', status);
  }
});

async function startApp(): Promise<void> {
  // Created first, so the app stays reachable from the tray even if startup fails further down.
  createTray();

  const { pointer, firstStart } = await readBootstrapPointer(getAppDataFolder(), getDefaultDataFolder());
  dataFolder = pointer.dataFolder;
  await writeBootstrapPointer(getAppDataFolder(), { dataFolder });

  // Read after the pointer, so "Launch minimized" comes from a moved data folder too.
  const { startMinimized, autoUpdate } = await readStartupSettings(
    () => readSettings(getDataFolder()),
    (message, error) => console.error(message, error),
  );

  if (isMac) {
    // Hidden before the window exists; showing the window brings the Dock icon back.
    hideDockIcon();
  }
  const loginItemReportsLogin = isMac && app.getLoginItemSettings().wasOpenedAtLogin;
  createWindow(shouldShowWindowAtStartup({ startMinimized, openedAtLogin: wasOpenedAtLogin(process.argv, loginItemReportsLogin), firstStart }));
  void safeRefreshWallpaper();

  if (!app.isPackaged && process.env.BINGWALL_DEV_RELOAD === '1') {
    // Imported lazily: devReload pulls in chokidar, a devDependency that isn't shipped in the packaged app.
    const { watchForDevReload } = await import('./devReload.js');
    watchForDevReload(projectRoot, () => mainWindow);
  }

  setInterval(() => void safeRefreshWallpaper(), BACKGROUND_REFRESH_INTERVAL_MS);
  powerMonitor.on('resume', () => void safeRefreshWallpaper());
  powerMonitor.on('unlock-screen', () => void safeRefreshWallpaper());
  // macOS: emitted before the apps quit for a shutdown, restart or logout, so no swap starts that the
  // shutdown could kill midway.
  powerMonitor.on('shutdown', () => updates.systemWillShutDown());

  if (isMac) {
    watchSpacesAndDisplays();
  }
  updates.setAutoUpdate(autoUpdate);
  void updates.check({ manual: false });
  setInterval(() => void updates.check({ manual: false }), UPDATE_CHECK_INTERVAL_MS);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow(true);
    } else {
      mainWindow?.show();
    }
  });
}

// macOS sets the wallpaper of each screen's active Space only, so re-apply the current wallpaper whenever
// another Space or a new display comes into view. The applier skips screens that already show it.
function watchSpacesAndDisplays(): void {
  const reapply = () => void reapplyCurrentWallpaper();
  systemPreferences.subscribeWorkspaceNotification('NSWorkspaceActiveSpaceDidChangeNotification', reapply);
  screen.on('display-added', reapply);
}

async function reapplyCurrentWallpaper(): Promise<void> {
  try {
    const imagePath =
      lastWallpaperPath ?? (await getCurrentWallpaper({ dataFolder: getDataFolder(), readMetadata, readState }))?.imagePath;
    if (imagePath) {
      await setWallpaper(imagePath);
    }
  } catch (error) {
    console.error('BingWall: could not re-apply the wallpaper', error);
  }
}

// The app starts hidden in the tray, so a second launch would otherwise go unnoticed as a second tray icon.
if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    if (app.isReady()) {
      showMainWindow();
    }
  });
  void app.whenReady().then(startApp);
} else {
  app.quit();
}

app.on('before-quit', () => {
  isQuitting = true;
  // macOS: swaps in a downloaded update while Automatic updates is on.
  updates.appWillQuit();
});
