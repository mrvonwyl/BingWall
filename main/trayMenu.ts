import type { TrayMenuInput, TrayMenuTemplate } from './trayMenu.models.js';

// The tray (Windows) and menu-bar (macOS) menu, as a template for Menu.buildFromTemplate.
// Rebuilt each time it opens, so "Launch on login" and the update item are current.
export function buildTrayMenuTemplate({ launchOnLogin, availableUpdate, actions }: TrayMenuInput): TrayMenuTemplate {
  const updateItems: TrayMenuTemplate = availableUpdate
    ? [
        { label: `Download BingWall ${availableUpdate.version}…`, click: () => actions.downloadUpdate(availableUpdate.url) },
        { type: 'separator' },
      ]
    : [];

  return [
    { label: 'Open BingWall', click: () => actions.open() },
    { label: 'Refresh now', click: () => actions.refresh() },
    { label: 'Open wallpaper folder', click: () => actions.openFolder() },
    { type: 'separator' },
    {
      label: 'Launch on login',
      type: 'checkbox',
      checked: launchOnLogin,
      click: (menuItem) => actions.setLaunchOnLogin(menuItem.checked),
    },
    { type: 'separator' },
    ...updateItems,
    { label: 'Quit', click: () => actions.quit() },
  ];
}
