import type { StorageAction } from '../../shared/storage.ts';
import type { UiLocale } from '../../shared/ui-preferences.ts';
import { contextBridge, ipcRenderer } from 'electron';

declare const __OPENTV_TEST_BUILD__: boolean;

export type DesktopPlatform = 'darwin' | 'win32' | 'linux';

export type DesktopMenuAction =
  | 'new-project'
  | 'link-folder'
  | 'open-settings'
  | 'reload-app';

export interface DesktopAppInfo {
  isDesktop: true;
  platform: DesktopPlatform;
  arch: string;
  appVersion: string;
  electronVersion: string;
  chromeVersion: string;
  nodeVersion: string;
  isPackaged: boolean;
  projectsDir: string;
}

export interface OpenTVDesktopBridge {
  readonly isDesktop: true;
  readonly platform: DesktopPlatform;
  readonly insetLeft: number;
  canvasDrafts: import('../../shared/canvas-drafts.ts').DesktopDrafts;
  storage: StorageAction;
  selectFolder: () => Promise<string | null>;
  getAppInfo: () => Promise<DesktopAppInfo>;
  checkForUpdates: () => Promise<void>;
  exportDiagnostics: (client?: unknown) => Promise<void>;
  openLogsDir: () => Promise<void>;
  rendererError: (reason: unknown, fault: unknown) => Promise<void>;
  subscribeUpdateChecking: (callback: (checking: boolean) => void) => () => void;
  switchApiEnvironment?: (environment: 'prod' | 'test') => Promise<void>;
  setLocale: (locale: UiLocale) => Promise<void>;
  setTheme: (theme: 'light' | 'dark', themeSource?: 'light' | 'dark' | 'system') => Promise<void>;
  openExternal: (url: string) => Promise<{ ok: boolean; error?: string }>;
  windowMinimize: () => Promise<void>;
  windowToggleMaximize: () => Promise<void>;
  windowClose: () => Promise<void>;
  subscribeMenuActions: (callback: (action: DesktopMenuAction) => void) => () => void;
}

const rawPlatform = typeof process !== 'undefined' ? process.platform : 'linux';
const platform: DesktopPlatform =
  rawPlatform === 'darwin' || rawPlatform === 'win32' ? rawPlatform : 'linux';

ipcRenderer.on('opentv:service-offline', () => {
  window.dispatchEvent(new Event('opentv:service-offline'));
});
ipcRenderer.on('opentv:service-recovered', () => {
  window.dispatchEvent(new Event('opentv:service-recovered'));
});

// Replay the current state if Settings opens after a menu check has started.
let checking = false;
const updateListeners = new Set<(checking: boolean) => void>();
ipcRenderer.on('opentv:update-checking', (_event, value: boolean) => {
  checking = value;
  for (const listener of updateListeners) listener(checking);
});

const bridge: OpenTVDesktopBridge = {
  isDesktop: true,
  ...(__OPENTV_TEST_BUILD__ ? {
    switchApiEnvironment: (environment: 'prod' | 'test') => ipcRenderer.invoke('opentv:switch-api-environment', environment),
  } : {}),
  platform,
  insetLeft: platform === 'darwin' ? 76 : 0,
  canvasDrafts: request => ipcRenderer.invoke('opentv:canvas-drafts', request),
  storage: (command, group) => ipcRenderer.invoke('opentv:storage', command, group),
  selectFolder: () => ipcRenderer.invoke('opentv:select-folder'),
  getAppInfo: () => ipcRenderer.invoke('opentv:get-app-info'),
  exportDiagnostics: client => ipcRenderer.invoke('opentv:export-diagnostics', client),
  openLogsDir: () => ipcRenderer.invoke('opentv:open-logs-dir'),
  rendererError: (reason, fault) => ipcRenderer.invoke('opentv:renderer-error', reason, fault),
  checkForUpdates: () => ipcRenderer.invoke('opentv:check-for-updates'),
  subscribeUpdateChecking(callback) {
    updateListeners.add(callback);
    callback(checking);
    return () => { updateListeners.delete(callback); };
  },
  setLocale: locale => ipcRenderer.invoke('opentv:set-locale', locale),
  setTheme: (theme, themeSource) => ipcRenderer.invoke('opentv:set-theme', theme, themeSource),
  openExternal: url => ipcRenderer.invoke('opentv:open-external', url),
  windowMinimize: () => ipcRenderer.invoke('opentv:window-minimize'),
  windowToggleMaximize: () => ipcRenderer.invoke('opentv:window-toggle-maximize'),
  windowClose: () => ipcRenderer.invoke('opentv:window-close'),
  subscribeMenuActions: callback => {
    const handler = (_event: unknown, action: DesktopMenuAction) => {
      callback(action);
    };
    ipcRenderer.on('opentv:menu-action', handler);
    return () => {
      ipcRenderer.removeListener('opentv:menu-action', handler);
    };
  },
};

contextBridge.exposeInMainWorld('__OPENTV_DESKTOP__', bridge);
contextBridge.exposeInMainWorld('opentvDesktop', { selectFolder: bridge.selectFolder });
