import { app, nativeTheme, protocol, session } from 'electron'
import { existsSync, promises as fs, mkdirSync } from 'node:fs'
import { dirname, join, normalize, sep, basename } from 'node:path'
import { registerIpc } from './ipc'
import { initStore, getStore } from './store'
import { fontMimeType } from './fonts'
import { setupAutoUpdater } from './updater'
import { registerHotkeys, unregisterHotkeys } from './shortcuts'
import { createTray, destroyTray } from './tray'
import {
  applyThemeBackground,
  createMainWindow,
  getMainWindow,
  isQuitting,
  sendToMain,
  setQuitting,
  showMain
} from './windows'

// Keep Chromium's profile in LocalAppData (it is disposable and must not sit in
// the install directory where an update replaces files). The book store lives
// beside the executable; the NSIS updater backs it up and restores it around
// every install, so updates keep the user's books and progress.
const localAppData = process.env.LOCALAPPDATA || app.getPath('appData')
const chromiumDataDir = app.isPackaged
  ? join(localAppData, 'Ebook Viewer', 'chromium')
  : join(app.getAppPath(), '.data')
const storeDataDir =
  process.env.EBOOK_USER_DATA ||
  (app.isPackaged ? join(dirname(process.execPath), 'data') : chromiumDataDir)

if (process.env.EBOOK_USER_DATA || chromiumDataDir) {
  try {
    mkdirSync(process.env.EBOOK_USER_DATA || chromiumDataDir, { recursive: true })
    app.setPath('userData', process.env.EBOOK_USER_DATA || chromiumDataDir)
  } catch (error) {
    console.warn('[app] failed to set chromium data dir', error)
  }
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  },
  {
    scheme: 'app-font',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
])

// Note: some restricted Windows sessions cannot initialize Chromium's sandbox.
// The dev/preview scripts pass --no-sandbox for that case.

app.setAppUserModelId('com.ebookviewer.app')

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => showMain())
  void bootstrap()
}

async function bootstrap(): Promise<void> {
  await app.whenReady()

  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'geolocation')
  })
  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => permission === 'geolocation')

  await migrateLegacyStore()
  initStore(storeDataDir)
  await getStore().load()
  const themeMode = getStore().settings.theme
  nativeTheme.themeSource = themeMode === 'auto' ? 'system' : themeMode

  registerAppProtocol()
  registerIpc()
  createMainWindow()
  setupAutoUpdater(storeDataDir, getStore().settings.autoUpdate)
  createTray()
  const hotkeys = registerHotkeys()
  setTimeout(() => {
    if (getMainWindow() && !getMainWindow()?.isDestroyed()) {
      sendToMain('events:hotkeys', hotkeys)
    }
  }, 1200)

  nativeTheme.on('updated', () => {
    if (getStore().settings.theme === 'system') applyThemeBackground()
  })

  app.on('activate', () => showMain())
}

async function migrateLegacyStore(): Promise<void> {
  if (process.env.EBOOK_USER_DATA || !app.isPackaged) return
  // The current installed app keeps its store in LocalAppData. Copy that store
  // once into the install directory; later app starts compare mtimes so a
  // newer install-directory store is never overwritten by the old backup.
  // Split-file stores in the install directory are authoritative and skip this.
  if (existsSync(join(storeDataDir, 'books.json'))) return
  const source = join(localAppData, 'Ebook Viewer')
  if (source === storeDataDir) return
  const sourceLegacy = join(source, 'data.json')
  const sourceSplit = join(source, 'books.json')
  if (!existsSync(sourceLegacy) && !existsSync(sourceSplit)) return
  const targetData = join(storeDataDir, 'data.json')
  let shouldCopy = !existsSync(targetData)
  if (!shouldCopy && existsSync(sourceLegacy)) {
    try {
      const [sourceInfo, targetInfo] = await Promise.all([fs.stat(sourceLegacy), fs.stat(targetData)])
      shouldCopy = sourceInfo.mtimeMs > targetInfo.mtimeMs
    } catch {
      shouldCopy = true
    }
  }
  if (!shouldCopy) return
  try {
    await fs.mkdir(storeDataDir, { recursive: true })
    for (const file of [
      'data.json',
      'books.json',
      'settings.json',
      'progress.json',
      'annotations.json',
      'bookmarks.json',
      'update-state.json'
    ]) {
      const from = join(source, file)
      if (existsSync(from)) await fs.copyFile(from, join(storeDataDir, file))
    }
    for (const directory of ['books', 'fonts', 'exports']) {
      const from = join(source, directory)
      if (!existsSync(from)) continue
      await fs.cp(from, join(storeDataDir, directory), { recursive: true, force: true })
    }
    console.info('[app] migrated store from LocalAppData to install directory')
  } catch (error) {
    console.warn('[app] failed to migrate store from LocalAppData', error)
  }
}

function registerAppProtocol(): void {
  const rendererDir = join(__dirname, '../renderer')
  protocol.handle('app', async (request) => {
    try {
      const url = new URL(request.url)
      let pathname = decodeURIComponent(url.pathname)
      if (!pathname || pathname === '/') pathname = '/index.html'
      const filePath = normalize(join(rendererDir, pathname))
      if (filePath !== rendererDir && !filePath.startsWith(rendererDir + sep)) {
        return new Response('Forbidden', { status: 403 })
      }
      const data = await fs.readFile(filePath)
      return new Response(data, {
        headers: {
          'content-type': mimeType(filePath),
          'cache-control': 'no-cache'
        }
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })

  protocol.handle('app-font', async (request) => {
    try {
      const name = basename(decodeURIComponent(new URL(request.url).pathname))
      if (!/^[a-z0-9-]+\.(ttf|otf|woff|woff2)$/i.test(name)) {
        return new Response('Forbidden', { status: 403 })
      }
      const data = await fs.readFile(join(getStore().dir, 'fonts', name))
      return new Response(new Uint8Array(data), {
        headers: {
          'content-type': fontMimeType(name),
          'cache-control': 'no-cache'
        }
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}

function mimeType(filePath: string): string {
  const lower = filePath.toLowerCase()
  if (lower.endsWith('.html')) return 'text/html; charset=utf-8'
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'text/javascript; charset=utf-8'
  if (lower.endsWith('.css')) return 'text/css; charset=utf-8'
  if (lower.endsWith('.json')) return 'application/json; charset=utf-8'
  if (lower.endsWith('.svg')) return 'image/svg+xml'
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.woff2')) return 'font/woff2'
  if (lower.endsWith('.woff')) return 'font/woff'
  if (lower.endsWith('.ttf')) return 'font/ttf'
  if (lower.endsWith('.ico')) return 'image/x-icon'
  return 'application/octet-stream'
}

app.on('before-quit', () => {
  setQuitting(true)
  unregisterHotkeys()
  destroyTray()
  if (isQuitting()) {
    void getStore().flush()
  }
})

app.on('window-all-closed', () => {
  // Keep the reader alive in the tray, like a desktop reading app.
})
