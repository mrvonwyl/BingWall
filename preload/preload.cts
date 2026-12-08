import { contextBridge, ipcRenderer } from 'electron';
import type { BingWallAPI } from './preload.models.cjs';

const api: BingWallAPI = {
  getCurrentWallpaper: () => ipcRenderer.invoke('get-current-wallpaper'),
  getHistory: () => ipcRenderer.invoke('get-history'),
  selectWallpaper: (date) => ipcRenderer.invoke('select-wallpaper', date),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  updateSettings: (change) => ipcRenderer.invoke('update-settings', change),
  getLaunchOnLogin: () => ipcRenderer.invoke('get-launch-on-login'),
  setLaunchOnLogin: (enabled) => ipcRenderer.invoke('set-launch-on-login', enabled),
  refresh: () => ipcRenderer.invoke('refresh-wallpaper'),
  onRefreshResult: (callback) => {
    ipcRenderer.on('refresh-result', (_event, result) => callback(result));
  },
  getSystemLocale: () => ipcRenderer.invoke('get-system-locale'),
  getDataFolder: () => ipcRenderer.invoke('get-data-folder'),
  openDataFolder: () => ipcRenderer.invoke('open-data-folder'),
  chooseDataFolder: () => ipcRenderer.invoke('choose-data-folder'),
  relocateDataFolder: (newFolder) => ipcRenderer.invoke('relocate-data-folder', newFolder),
  downloadWallpaper: (date) => ipcRenderer.invoke('download-wallpaper', date),
  getUpdateInfo: () => ipcRenderer.invoke('get-update-info'),
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  onUpdateStatus: (callback) => {
    ipcRenderer.on('update-status', (_event, status) => callback(status));
  },
  installUpdate: () => ipcRenderer.invoke('install-update'),
  platform: process.platform,
};

contextBridge.exposeInMainWorld('bingwall', api);
