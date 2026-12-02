import type { MenuItemConstructorOptions } from 'electron';
import type { AvailableUpdate } from './releaseCheck.models.js';

export type TrayMenuActions = {
  open: () => void;
  refresh: () => void;
  openFolder: () => void;
  downloadUpdate: (url: string) => void;
  quit: () => void;
};

export type TrayMenuInput = {
  availableUpdate: AvailableUpdate | null;
  actions: TrayMenuActions;
};

export type TrayMenuTemplate = MenuItemConstructorOptions[];
