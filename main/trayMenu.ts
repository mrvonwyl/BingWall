import type { TrayMenuInput, TrayMenuTemplate } from './trayMenu.models.js';
import type { UpdateStatus } from './updates.models.js';

// The tray (Windows) and menu-bar (macOS) menu, as a template for Menu.buildFromTemplate.
// Rebuilt each time it opens, so the update item is current.
export function buildTrayMenuTemplate({ updateStatus, actions }: TrayMenuInput): TrayMenuTemplate {
  const updateLabel = updateItemLabel(updateStatus);
  const updateItems: TrayMenuTemplate = updateLabel
    ? [{ label: updateLabel, click: () => actions.installUpdate() }, { type: 'separator' }]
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

// Only an update the user can act on gets an item, the same on both OSes: restart into a downloaded one,
// download and then restart into an available one, or (macOS fallback) download a newer release from its page.
function updateItemLabel(updateStatus: UpdateStatus): string | null {
  switch (updateStatus.state) {
    case 'ready-to-install':
      return `Restart to update to BingWall ${updateStatus.version}`;
    case 'update-available':
      return `Update to BingWall ${updateStatus.version}`;
    case 'download-available':
      return `Download BingWall ${updateStatus.version}…`;
    default:
      return null;
  }
}
