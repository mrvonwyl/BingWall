import { describe, expect, it, vi } from 'vitest';
import { buildTrayMenuTemplate } from './trayMenu.js';
import type { TrayMenuActions, TrayMenuInput } from './trayMenu.models.js';

function actions(): TrayMenuActions {
  return {
    open: vi.fn(),
    refresh: vi.fn(),
    openFolder: vi.fn(),
    setLaunchOnLogin: vi.fn(),
    downloadUpdate: vi.fn(),
    quit: vi.fn(),
  };
}

function input(overrides: Partial<TrayMenuInput> = {}): TrayMenuInput {
  return { launchOnLogin: false, availableUpdate: null, actions: actions(), ...overrides };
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

  it('lists the existing items after it, with no update item when none is known', () => {
    expect(labels(buildTrayMenuTemplate(input()))).toEqual([
      'Open BingWall',
      'Refresh now',
      'Open wallpaper folder',
      '---',
      'Launch on login',
      '---',
      'Quit',
    ]);
  });

  it('shows "Launch on login" as a checkbox with its current state, and passes the new state on', () => {
    const menu = input({ launchOnLogin: true });

    const item = buildTrayMenuTemplate(menu).find((entry) => entry.label === 'Launch on login')!;
    item.click?.({ checked: false } as never, undefined, {} as never);

    expect(item).toMatchObject({ type: 'checkbox', checked: true });
    expect(menu.actions.setLaunchOnLogin).toHaveBeenCalledWith(false);
  });

  it('offers a known update before Quit, opening its release page', () => {
    const menu = input({ availableUpdate: { version: '1.2.0', url: 'https://github.com/mrvonwyl/BingWall/releases/tag/v1.2.0' } });

    const template = buildTrayMenuTemplate(menu);
    const item = template.find((entry) => entry.label === 'Download BingWall 1.2.0…')!;
    item.click?.({} as never, undefined, {} as never);

    expect(labels(template).slice(-3)).toEqual(['Download BingWall 1.2.0…', '---', 'Quit']);
    expect(menu.actions.downloadUpdate).toHaveBeenCalledWith('https://github.com/mrvonwyl/BingWall/releases/tag/v1.2.0');
  });
});
