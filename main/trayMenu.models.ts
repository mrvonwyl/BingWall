import type { MenuItemConstructorOptions } from 'electron';
import type { AvailableUpdate } from './releaseCheck.models.js';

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
