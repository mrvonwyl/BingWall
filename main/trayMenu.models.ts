import type { MenuItemConstructorOptions } from 'electron';
import type { UpdateStatus } from './updates.models.js';

export type TrayMenuActions = {
  open: () => void;
  refresh: () => void;
  openFolder: () => void;
  // Acts on the update status: on Windows, restarts to install a downloaded update; on macOS, opens the release page of a release available for download.
  installUpdate: () => void;
  quit: () => void;
};

export type TrayMenuInput = {
  updateStatus: UpdateStatus;
  actions: TrayMenuActions;
};

export type TrayMenuTemplate = MenuItemConstructorOptions[];
