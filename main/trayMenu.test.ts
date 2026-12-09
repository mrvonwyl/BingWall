import { describe, expect, it, vi } from 'vitest';
import { buildTrayMenuTemplate } from './trayMenu.js';
import type { TrayMenuActions, TrayMenuInput } from './trayMenu.models.js';
import type { UpdateStatus } from './updates.models.js';

function actions(): TrayMenuActions {
  return {
    open: vi.fn(),
    refresh: vi.fn(),
    openFolder: vi.fn(),
    installUpdate: vi.fn(),
    quit: vi.fn(),
  };
}

function input(overrides: Partial<TrayMenuInput> = {}): TrayMenuInput {
  return { updateStatus: { state: 'idle' }, actions: actions(), ...overrides };
}

const labels = (template: ReturnType<typeof buildTrayMenuTemplate>) =>
  template.map((item) => (item.type === 'separator' ? '---' : item.label));

describe('buildTrayMenuTemplate', () => {
  it('starts with "Open BingWall", which opens the window', () => {
    const menu = input();

    const template = buildTrayMenuTemplate(menu);
    template[0].click?.({} as never, undefined, {} as never);

    expect(template[0].label).toBe('Open BingWall');
    expect(menu.actions.open).toHaveBeenCalledTimes(1);
  });

  it.each<[string, UpdateStatus]>([
    ['idle', { state: 'idle' }],
    ['checking', { state: 'checking' }],
    ['up-to-date', { state: 'up-to-date' }],
    ['downloading', { state: 'downloading', version: '1.2.0' }],
    ['check-failed', { state: 'check-failed', reason: 'offline', manual: true }],
    ['unavailable', { state: 'unavailable' }],
  ])('lists the existing items after it, with no update item when the update status is %s', (_case, updateStatus) => {
    expect(labels(buildTrayMenuTemplate(input({ updateStatus })))).toEqual([
      'Open BingWall',
      'Refresh now',
      'Open wallpaper folder',
      '---',
      'Quit',
    ]);
  });

  it('offers a release available for download (the Mac fallback) before Quit, installing it (opening its release page) on click', () => {
    const menu = input({
      updateStatus: { state: 'download-available', version: '1.2.0', url: 'https://github.com/mrvonwyl/BingWall/releases/tag/v1.2.0' },
    });

    const template = buildTrayMenuTemplate(menu);
    const item = template.find((entry) => entry.label === 'Download BingWall 1.2.0…')!;
    item.click?.({} as never, undefined, {} as never);

    expect(labels(template).slice(-3)).toEqual(['Download BingWall 1.2.0…', '---', 'Quit']);
    expect(menu.actions.installUpdate).toHaveBeenCalledTimes(1);
  });

  it('offers an update that is not downloaded yet before Quit, on macOS as on Windows, installing it on click', () => {
    const menu = input({ updateStatus: { state: 'update-available', version: '1.2.0' } });

    const template = buildTrayMenuTemplate(menu);
    const item = template.find((entry) => entry.label === 'Update to BingWall 1.2.0')!;
    item.click?.({} as never, undefined, {} as never);

    expect(labels(template).slice(-3)).toEqual(['Update to BingWall 1.2.0', '---', 'Quit']);
    expect(menu.actions.installUpdate).toHaveBeenCalledTimes(1);
    expect(menu.actions.quit).not.toHaveBeenCalled();
  });

  it('offers a downloaded update before Quit, on macOS as on Windows, restarting to install it on click', () => {
    const menu = input({ updateStatus: { state: 'ready-to-install', version: '1.2.0' } });

    const template = buildTrayMenuTemplate(menu);
    const item = template.find((entry) => entry.label === 'Restart to update to BingWall 1.2.0')!;
    item.click?.({} as never, undefined, {} as never);

    expect(labels(template).slice(-3)).toEqual(['Restart to update to BingWall 1.2.0', '---', 'Quit']);
    expect(menu.actions.installUpdate).toHaveBeenCalledTimes(1);
    expect(menu.actions.quit).not.toHaveBeenCalled();
  });
});
