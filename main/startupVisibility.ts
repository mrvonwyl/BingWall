import { DEFAULT_SETTINGS, type Settings } from './settings.models.js';
import type { LoginItemSettings, StartupVisibilityInput } from './startupVisibility.models.js';

// Passed by the login item on Windows, so a login start can be told apart from a manual one.
// macOS login items get no arguments; there Electron's wasOpenedAtLogin tells instead.
export const LOGIN_START_ARG = '--hidden';

export function wasOpenedAtLogin(argv: readonly string[], loginItemReportsLogin = false): boolean {
  return loginItemReportsLogin || argv.includes(LOGIN_START_ARG);
}

// Used both to register the login item and to query it: on Windows, openAtLogin only reports true
// when queried with the same args the item was registered with.
export function loginItemSettings(openAtLogin: boolean): LoginItemSettings {
  return { openAtLogin, args: [LOGIN_START_ARG] };
}

// A settings file that can't be read must not keep the app from starting with its tray and window.
export async function readStartupSettings(
  read: () => Promise<Settings>,
  logError: (message: string, error: unknown) => void,
): Promise<Settings> {
  try {
    return await read();
  } catch (error) {
    logError('BingWall: could not read settings at startup, using defaults', error);
    return DEFAULT_SETTINGS;
  }
}

// A login start always stays hidden in the tray. A manual start shows the window on the very first start,
// so a new user sees the app once, and after that only with "Launch minimized" off.
export function shouldShowWindowAtStartup({ startMinimized, openedAtLogin, firstStart }: StartupVisibilityInput): boolean {
  return !openedAtLogin && (firstStart || !startMinimized);
}
