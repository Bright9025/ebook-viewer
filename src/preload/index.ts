import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Api } from '../shared/api'
import type {
  Annotation,
  AnnotationColor,
  AnnotationStyle,
  AppSettings,
  Book,
  ExportMode,
  HotkeyStatus,
  InitData,
  ProgressPayload,
  ReadingProgress,
  StealthContextPayload,
  StealthInitPayload,
  ThemeMode,
  UnderlayCapture,
  UpdatePrompt,
  UpdateStatus
} from '../shared/types'

function on<T>(channel: string) {
  return (callback: (value: T) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, value: T) => callback(value)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
  }
}

const api: Api = {
  library: {
    list: () => ipcRenderer.invoke('library:list') as Promise<InitData>,
    pick: () => ipcRenderer.invoke('library:pick') as Promise<string[]>,
    add: (request) => ipcRenderer.invoke('library:add', request) as Promise<Book>,
    remove: (id) => ipcRenderer.invoke('library:remove', id) as Promise<void>,
    read: (id) => ipcRenderer.invoke('book:read', id) as Promise<Uint8Array>,
    readPath: (path) => ipcRenderer.invoke('book:read-path', path) as Promise<Uint8Array>,
    touch: (id) => ipcRenderer.invoke('library:touch', id) as Promise<void>,
    export: (id, targetPath, mode?: ExportMode) =>
      ipcRenderer.invoke('library:export', id, targetPath, mode) as Promise<string | null>,
    exportMany: (ids: string[], mode?: ExportMode, targetFolder?: string) =>
      ipcRenderer.invoke('library:export-many', ids, mode, targetFolder) as Promise<string[]>,
    reorder: (ids: string[]) => ipcRenderer.invoke('library:reorder', ids) as Promise<import('../shared/types').Book[]>,
    createGroup: (name: string) =>
      ipcRenderer.invoke('library:create-group', name) as Promise<import('../shared/types').BookGroup>,
    renameGroup: (id: string, name: string) =>
      ipcRenderer.invoke('library:rename-group', id, name) as Promise<import('../shared/types').BookGroup>,
    removeGroup: (id: string) => ipcRenderer.invoke('library:remove-group', id) as Promise<void>,
    setBookGroups: (ids: string[], groupIds: string[]) =>
      ipcRenderer.invoke('library:set-book-groups', ids, groupIds) as Promise<import('../shared/types').Book[]>,
    setBookMembership: (ids: string[], groupId: string, included: boolean) =>
      ipcRenderer.invoke('library:set-book-membership', ids, groupId, included) as Promise<import('../shared/types').Book[]>
  },
  settings: {
    set: (patch: Partial<AppSettings>) => ipcRenderer.invoke('settings:set', patch) as Promise<AppSettings>,
    reset: () => ipcRenderer.invoke('settings:reset') as Promise<AppSettings>
  },
  fonts: {
    import: (sourcePath?: string) => ipcRenderer.invoke('fonts:import', sourcePath) as Promise<import('../shared/types').CustomFont | null>,
    remove: (fileName: string) => ipcRenderer.invoke('fonts:remove', fileName) as Promise<void>
  },
  updates: {
    check: () => ipcRenderer.invoke('updates:check') as Promise<UpdateStatus>,
    download: () => ipcRenderer.invoke('updates:download') as Promise<UpdateStatus>,
    dismiss: () => ipcRenderer.send('updates:dismiss'),
    install: () => ipcRenderer.send('updates:install')
  },
  progress: {
    set: (progress: ProgressPayload) => ipcRenderer.invoke('progress:set', progress) as Promise<void>
  },
  bookmarks: {
    list: (bookId) => ipcRenderer.invoke('bookmarks:list', bookId),
    add: (input) => ipcRenderer.invoke('bookmarks:add', input),
    remove: (id) => ipcRenderer.invoke('bookmarks:remove', id)
  },
  annotations: {
    list: (bookId) => ipcRenderer.invoke('annotations:list', bookId) as Promise<Annotation[]>,
    add: (input) => ipcRenderer.invoke('annotations:add', input) as Promise<Annotation>,
    update: (id, patch: { note?: string; color?: AnnotationColor; style?: AnnotationStyle }) =>
      ipcRenderer.invoke('annotations:update', id, patch) as Promise<Annotation>,
    remove: (id) => ipcRenderer.invoke('annotations:remove', id) as Promise<void>
  },
  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    toggleMaximize: () => ipcRenderer.send('window:toggle-maximize'),
    isMaximized: () => ipcRenderer.invoke('window:is-maximized') as Promise<boolean>,
    close: () => ipcRenderer.send('window:close'),
    setFullScreen: (value) => ipcRenderer.send('window:set-fullscreen', value),
    setBackground: (color) => ipcRenderer.send('window:set-background', color),
    onMaximized: on<boolean>('window:maximized')
  },
  stealth: {
    open: (context: StealthContextPayload) => ipcRenderer.invoke('stealth:open', context) as Promise<boolean>,
    hide: () => ipcRenderer.send('stealth:hide'),
    close: () => ipcRenderer.send('stealth:close'),
    setSize: (width, height) => ipcRenderer.send('stealth:set-size', { width, height }),
    context: () => ipcRenderer.invoke('stealth:context') as Promise<StealthContextPayload | null>,
    ready: () => ipcRenderer.send('stealth:ready'),
    sendProgress: (progress) => ipcRenderer.send('stealth:progress', progress),
    onInit: on<StealthInitPayload>('stealth:init'),
    onUnderlay: on<UnderlayCapture>('stealth:underlay')
  },
  app: {
    version: () => ipcRenderer.invoke('app:version') as Promise<string>,
    showMain: () => ipcRenderer.send('app:show-main'),
    quit: () => ipcRenderer.send('app:quit'),
    captureScreen: () => ipcRenderer.invoke('app:capture-screen') as Promise<string>,
    copyText: (text) => ipcRenderer.send('app:copy-text', text)
  },
  events: {
    onRemoteProgress: on<ProgressPayload>('events:remote-progress'),
    onSettingsChanged: on<AppSettings>('events:settings-changed'),
    onHotkeys: on<HotkeyStatus>('events:hotkeys'),
    onStealthVisibility: on<boolean>('events:stealth-visibility'),
    onUpdateStatus: on<UpdateStatus>('events:update-status'),
    onUpdatePrompt: on<UpdatePrompt>('events:update-prompt')
  },
  pathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
  setNativeTheme: (mode: ThemeMode) => ipcRenderer.send('app:theme-source', mode),
  getReadingProgress: (bookId: string) => ipcRenderer.invoke('progress:get', bookId) as Promise<ReadingProgress | null>
}

contextBridge.exposeInMainWorld('api', api)
