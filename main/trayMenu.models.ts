import type { MenuItemConstructorOptions } from 'electron';

// A release newer than the running app, offered as a download where the app can't update itself (macOS).
export type AvailableUpdate = { version: string; url: string };

export type TrayMenuActions = {
  open: () => void;
  refresh: () => void;
  openFolder: () => void;
  setLaunchOnLogin: (enabled: boolean) => void;
  downloadUpdate: (url: string) => void;
  quit: () => void;
};

export type TrayMenuInput = {
  launchOnLogin: boolean;
  availableUpdate: AvailableUpdate | null;
  actions: TrayMenuActions;
};

export type TrayMenuTemplate = MenuItemConstructorOptions[];
