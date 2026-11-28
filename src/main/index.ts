import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { projectLinkUrl } from '../project-links'
import { ManualUpdates } from '../manual-updates'
import squirrelStartup from 'electron-squirrel-startup'
import { join, resolve } from 'node:path'
import { mkdirSync } from 'node:fs'
import type { GameplayModes, SavedVehicleChange, SaveGameChanges, SavePayload } from '../shared'
import { RoadCraftService } from './roadcraft'

const currentDir = __dirname
let mainWindow: BrowserWindow | undefined
if (process.env.ROADCRAFT_DATA_ROOT) {
  const dataRoot = resolve(process.env.ROADCRAFT_DATA_ROOT)
  mkdirSync(dataRoot, { recursive: true }); app.setPath('userData', dataRoot)
}

// Preserve the existing profile while the visible product name changes.
if(!process.env.ROADCRAFT_DATA_ROOT)app.setPath('userData', join(app.getPath('appData'), 'RoadCraft Studio'))

if (squirrelStartup) {
  app.quit()
} else if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.setAppUserModelId('com.squirrel.RoadCraftStudio.RoadCraftStudio')

  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    }
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  void app.whenReady()
    .then(async () => {
      const service = new RoadCraftService()
      await service.init()
      registerHandlers(service)
      mainWindow = await createWindow()

      app.on('activate', async () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          mainWindow = await createWindow()
        }
      })
    })
    .catch((error) => {
      console.error('RoadCraft Studio could not start:', error)
      app.quit()
    })
}

function registerHandlers(service: RoadCraftService) {
  const updates = new ManualUpdates('roadcraft', app.getVersion())
  ipcMain.handle('roadcraft:check-updates', () => updates.check())
  ipcMain.handle('roadcraft:open-update-download', () => shell.openExternal(updates.downloadUrl()))
  ipcMain.handle('roadcraft:open-update-release', () => shell.openExternal(updates.releaseUrl()))
  ipcMain.handle('roadcraft:road-zone-status', () => service.getRoadZoneStatus())
  ipcMain.handle('roadcraft:free-roads', (_event, enabled: boolean) => service.setFreeRoads(enabled))
  ipcMain.handle('roadcraft:infinite-sand-status', () => service.getInfiniteSandStatus())
  ipcMain.handle('roadcraft:infinite-sand-all', (_event, enabled: boolean) => service.setInfiniteSandForAll(enabled))
  ipcMain.handle('roadcraft:gameplay-status', () => service.getGameplayStatus())
  ipcMain.handle('roadcraft:gameplay-modes', (_event, modes: GameplayModes) => service.setGameplayModes(modes))
  ipcMain.handle('roadcraft:open-project-link', (_event, link: unknown) => shell.openExternal(projectLinkUrl(link)))
  ipcMain.handle('roadcraft:get-preview', (_event, id: string, companyMaterial?: string) => service.getPreview(id, companyMaterial))
  ipcMain.handle('roadcraft:get-company-paint', (_event, material: string) => service.getCompanyPaint(material))
  ipcMain.handle('roadcraft:get-settings', () => service.getSettings())
  ipcMain.handle('roadcraft:scan', () => service.scan())
  ipcMain.handle('roadcraft:choose-install', () => service.chooseInstall())
  ipcMain.handle('roadcraft:save', (_event, payload: SavePayload) => service.save(payload))
  ipcMain.handle('roadcraft:restore', (_event, filePath: string, applyToVariants?: boolean) => service.restore(filePath, applyToVariants))
  ipcMain.handle('roadcraft:choose-image', (_event, filePath: string) => service.chooseImage(filePath))
  ipcMain.handle('roadcraft:open-file', (_event, filePath: string) => service.openFile(filePath))
  ipcMain.handle('roadcraft:open-source-folder', () => service.openSourceFolder())
  ipcMain.handle('roadcraft:launch-mod-editor', () => service.launchModEditor())
  ipcMain.handle('roadcraft:set-locale', (_event, locale: string) => service.setLocale(locale))
  ipcMain.handle('roadcraft:find-save-games', () => service.findSaveGames())
  ipcMain.handle('roadcraft:choose-save-game', () => service.chooseSaveGame())
  ipcMain.handle('roadcraft:read-save-game', (_event, filePath: string) => service.readSaveGame(filePath))
  ipcMain.handle('roadcraft:write-save-game', (_event, changes: SaveGameChanges) => service.writeSaveGame(changes))
  ipcMain.handle('roadcraft:read-saved-vehicles', (_event, filePath: string, mapId: string) => service.readSavedVehicles(filePath, mapId))
  ipcMain.handle('roadcraft:move-saved-vehicle', (_event, change: SavedVehicleChange) => service.moveSavedVehicle(change))
}

async function createWindow() {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 600,
    minHeight: 520,
    show: false,
    backgroundColor: '#0b1220',
    title: 'Auralis RoadCraft Studio',
    icon: join(currentDir, 'app-icon.ico'),
    webPreferences: {
      preload: join(currentDir, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  window.setMenuBarVisibility(false)
  // Register before loading: the first paint can precede loadFile resolving.
  window.once('ready-to-show', () => window.show())

  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    await window.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL)
  } else {
    await window.loadFile(join(currentDir, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`))
  }

  return window
}
