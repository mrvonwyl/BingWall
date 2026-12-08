import type { TrayMenuInput, TrayMenuTemplate } from './trayMenu.models.js';

// The tray (Windows) and menu-bar (macOS) menu, as a template for Menu.buildFromTemplate.
// Rebuilt each time it opens, so the update item is current.
export function buildTrayMenuTemplate({ updateStatus, actions }: TrayMenuInput): TrayMenuTemplate {
  const updateItems: TrayMenuTemplate =
    updateStatus.state === 'download-available'
      ? [{ label: `Download BingWall ${updateStatus.version}…`, click: () => actions.installUpdate() }, { type: 'separator' }]
      : [];

  return [
    { label: 'Open BingWall', click: () => actions.open() },
    { label: 'Refresh now', click: () => actions.refresh() },
    { label: 'Open wallpaper folder', click: () => actions.openFolder() },
    { type: 'separator' },
    ...updateItems,
    { label: 'Quit', click: () => actions.quit() },
  ];
}
