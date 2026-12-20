import { createHash } from 'node:crypto'
import { deflateSync, inflateSync } from 'node:zlib'
import type { SaveGameChanges, SaveGameData, SaveMapState, SaveTruckState } from '../shared'
import { readCompanyCustomization } from './company-paint'

const HEADER_LENGTH = 53
const RESOURCE_FIELDS = {
  logs: { index: 4, max: 999_999, label: 'troncos' },
  steelBeams: { index: 5, max: 999_999, label: 'vigas' },
  concreteSlabs: { index: 6, max: 9_999, label: 'losas' },
  steelPipes: { index: 7, max: 999_999, label: 'tuberías' }
} as const
const RESOURCE_NAMES = Object.keys(RESOURCE_FIELDS) as Array<keyof typeof RESOURCE_FIELDS>

type JsonRecord = Record<string, unknown>

interface SaveContainer {
  header: Buffer
  trailingData: Buffer
}

export interface DecodedCompleteSave extends SaveContainer {
  document: JsonRecord
}

export interface SaveFileIdentity {
  filePath: string
  slotName: string
  profileId: string
  modifiedAt: number
}

export function decodeSaveContainer(content: Buffer, label: string): SaveContainer & { raw: Buffer } {
  if (content.length < HEADER_LENGTH + 8) {
    throw new Error(`El archivo ${label} está incompleto.`)
  }

  const totalCompressedSize = content.readUInt32LE(4)
  const totalUncompressedSize = content.readUInt32LE(12)
  const payloadEnd = HEADER_LENGTH + totalCompressedSize
  if (totalCompressedSize < 8 || payloadEnd > content.length) {
    throw new Error(`El tamaño del contenido comprimido de ${label} no es válido.`)
  }

  const payload = content.subarray(HEADER_LENGTH, payloadEnd)
  const expectedHash = content.subarray(20, 52).toString('ascii').toLowerCase()
  const actualHash = createHash('md5').update(payload).digest('hex')
  if (!/^[a-f0-9]{32}$/.test(expectedHash) || expectedHash !== actualHash) {
    throw new Error(`La firma de ${label} no coincide. El archivo puede estar dañado o abierto por el juego.`)
  }

  const chunks: Buffer[] = []
  let offset = 0
  let uncompressedLength = 0
  while (offset < payload.length) {
    if (offset + 8 > payload.length) throw new Error(`${label} contiene un bloque incompleto.`)
    const expectedBlockSize = payload.readUInt32LE(offset)
    const compressedBlockSize = payload.readUInt32LE(offset + 4)
    const compressedStart = offset + 8
    const compressedEnd = compressedStart + compressedBlockSize
    if (compressedBlockSize < 6 || compressedEnd > payload.length || expectedBlockSize > totalUncompressedSize - uncompressedLength) {
      throw new Error(`${label} contiene un bloque comprimido no válido.`)
    }

    let block: Buffer
    try {
      block = inflateSync(payload.subarray(compressedStart, compressedEnd), { maxOutputLength: Math.max(1, expectedBlockSize) })
    } catch {
      throw new Error(`No se pudo descomprimir ${label}. Comprueba que elegiste una partida de RoadCraft.`)
    }
    if (block.length !== expectedBlockSize) {
      throw new Error(`El tamaño descomprimido de un bloque de ${label} no coincide.`)
    }
    chunks.push(block)
    uncompressedLength += block.length
    offset = compressedEnd
  }

  if (uncompressedLength !== totalUncompressedSize) {
    throw new Error(`El tamaño descomprimido de ${label} no coincide con su cabecera.`)
  }

  return {
    header: Buffer.from(content.subarray(0, HEADER_LENGTH)),
    raw: Buffer.concat(chunks, uncompressedLength),
    trailingData: Buffer.from(content.subarray(payloadEnd))
  }
}

export function decodeCompleteSave(content: Buffer): DecodedCompleteSave {
  const { header, raw, trailingData } = decodeSaveContainer(content, 'CompleteSave')
  let document: unknown
  try {
    document = JSON.parse(raw.toString('utf8'))
  } catch {
    throw new Error('El contenido de CompleteSave no contiene datos JSON válidos.')
  }
  if (!isRecord(document) || !isRecord(document.SslValue)) {
    throw new Error('CompleteSave no contiene la sección SslValue esperada por RoadCraft.')
  }

  return { header, document, trailingData }
}

export function encodeCompleteSave(decoded: DecodedCompleteSave, document: JsonRecord): Buffer {
  if (!isRecord(document.SslValue)) throw new Error('No se puede guardar una partida sin SslValue.')
  return encodeSaveContainer(decoded, Buffer.from(JSON.stringify(document), 'utf8'))
}

export function encodeSaveContainer(decoded: SaveContainer, raw: Buffer, blockSize = raw.length): Buffer {
  const blocks: Buffer[] = []
  for (let start = 0; start < raw.length; start += blockSize) {
    const block = raw.subarray(start, start + blockSize)
    const compressed = deflateSync(block)
    const sizes = Buffer.allocUnsafe(8)
    sizes.writeUInt32LE(block.length, 0)
    sizes.writeUInt32LE(compressed.length, 4)
    blocks.push(sizes, compressed)
  }
  const payload = Buffer.concat(blocks)

  const header = Buffer.from(decoded.header)
  if (header.length !== HEADER_LENGTH) throw new Error('La cabecera original de la partida no es válida.')
  header.writeUInt32LE(payload.length, 4)
  header.writeUInt32LE(raw.length, 12)
  header.write(createHash('md5').update(payload).digest('hex'), 20, 32, 'ascii')
  return Buffer.concat([header, payload, decoded.trailingData])
}

export function createSaveGameData(decoded: DecodedCompleteSave, identity: SaveFileIdentity): SaveGameData {
  const root = decoded.document.SslValue as JsonRecord
  const { locked, unlocked, unlockedByMap } = readTruckUnlocks(root)
  const truckIds = new Set([...locked, ...unlocked])
  const trucks: SaveTruckState[] = [...truckIds]
    .sort((a, b) => a.localeCompare(b))
    .map(id => ({ id, unlocked: unlocked.has(id) }))

  const unlockedLevels = new Set(stringArray(root.unlockedLevels))
  const completedLevels = new Set(stringArray(root.completedLevels))
  const progress = numericRecord(root.levelsProgress)
  const recoveryCoins = numericRecord(root.recoveryCoins)
  const resourcesByMap = asRecord(root.fobsResources)
  const mapIds = new Set([
    ...Object.keys(unlockedByMap),
    ...unlockedLevels,
    ...completedLevels,
    ...Object.keys(progress),
    ...Object.keys(recoveryCoins),
    ...Object.keys(resourcesByMap)
  ])
  const maps: SaveMapState[] = [...mapIds]
    .sort((a, b) => a.localeCompare(b))
    .map(id => {
      const resourceEntry = asRecord(resourcesByMap[id])
      const resources = asArray(resourceEntry.resources)
      return {
        id,
        unlocked: unlockedLevels.has(id),
        completed: completedLevels.has(id),
        progress: integerOr(progress[id], 0),
        recoveryCoins: integerOr(recoveryCoins[id], 0),
        resources: {
          logs: integerOr(resources[RESOURCE_FIELDS.logs.index], 0),
          steelBeams: integerOr(resources[RESOURCE_FIELDS.steelBeams.index], 0),
          concreteSlabs: integerOr(resources[RESOURCE_FIELDS.concreteSlabs.index], 0),
          steelPipes: integerOr(resources[RESOURCE_FIELDS.steelPipes.index], 0)
        }
      }
    })

  return {
    ...identity,
    money: integerOr(root.money, 0),
    xp: integerOr(root.xp, 0),
    companyName: typeof root.companyName === 'string' ? root.companyName : '',
    companyCustomization: readCompanyCustomization(root),
    trucks,
    maps,
    savedVehicleMapIds: Object.keys(asRecord(root.trucks)).sort(),
    lastPlayedMapId: typeof root.lastLoadedLevel === 'string' ? root.lastLoadedLevel : undefined
  }
}

export function applySaveGameChanges(decoded: DecodedCompleteSave, changes: SaveGameChanges): JsonRecord {
  const root = decoded.document.SslValue as JsonRecord
  if (changes.money !== integerOr(root.money, 0)) {
    root.money = safeInteger(changes.money, 0, 2_000_000_000, 'dinero')
  }
  if (changes.xp !== integerOr(root.xp, 0)) {
    root.xp = safeInteger(changes.xp, 0, 2_000_000_000, 'experiencia')
  }
  const companyName = typeof root.companyName === 'string' ? root.companyName : ''
  if (changes.companyName !== companyName) {
    if (typeof changes.companyName !== 'string' || changes.companyName.length > 64) {
      throw new Error('El nombre de la empresa puede tener como máximo 64 caracteres.')
    }
    root.companyName = changes.companyName
  }

  applyTruckChanges(root, changes)

  const requestedMaps = new Map(changes.maps.map(map => [map.id, map]))
  const unlockedLevels = new Set(stringArray(root.unlockedLevels))
  const completedLevels = new Set(stringArray(root.completedLevels))
  for (const [id, map] of requestedMaps) {
    if (typeof id !== 'string' || !id || id.length > 256) continue
    if (Boolean(map.unlocked) !== unlockedLevels.has(id)) {
      if (map.unlocked) unlockedLevels.add(id)
      else unlockedLevels.delete(id)
      root.unlockedLevels = [...unlockedLevels]
    }
    if (Boolean(map.completed) !== completedLevels.has(id)) {
      if (map.completed) completedLevels.add(id)
      else completedLevels.delete(id)
      root.completedLevels = [...completedLevels]
    }

    const progress = asRecord(root.levelsProgress)
    if (map.progress !== integerOr(progress[id], 0)) {
      root.levelsProgress = { ...progress, [id]: safeInteger(map.progress, 0, 100, `progreso de ${id}`) }
    }
    const recoveryCoins = asRecord(root.recoveryCoins)
    if (map.recoveryCoins !== integerOr(recoveryCoins[id], 0)) {
      root.recoveryCoins = { ...recoveryCoins, [id]: safeInteger(map.recoveryCoins, -1, 9_999, `fichas de recuperación de ${id}`) }
    }
    const resourcesByMap = asRecord(root.fobsResources)
    const resourceEntry = asRecord(resourcesByMap[id])
    const storedResources = asArray(resourceEntry.resources)
    let resources: unknown[] | undefined
    for (const name of RESOURCE_NAMES) {
      const { index, max, label } = RESOURCE_FIELDS[name]
      const value = map.resources[name]
      if (value === integerOr(storedResources[index], 0)) continue
      resources ??= [...storedResources]
      while (resources.length < 8) resources.push(0)
      resources[index] = safeInteger(value, 0, max, `${label} de ${id}`)
    }
    if (resources) root.fobsResources = { ...resourcesByMap, [id]: { ...resourceEntry, resources } }
  }
  return decoded.document
}

function readTruckUnlocks(root: JsonRecord) {
  const locked = new Set(stringArray(root.lockedTrucks))
  const unlockedByMap = asRecord(root.unlockedTrucks)
  const unlocked = new Set([...Object.values(unlockedByMap).flatMap(stringArray), ...stringArray(root.newUnlockedTrucks)])
  for (const id of locked) unlocked.delete(id)
  return { locked, unlocked, unlockedByMap }
}

function applyTruckChanges(root: JsonRecord, changes: SaveGameChanges) {
  const { locked, unlocked, unlockedByMap } = readTruckUnlocks(root)
  const requestedTruckStates = new Map<string, boolean>()
  for (const truck of changes.trucks) {
    if (typeof truck.id !== 'string' || !truck.id || truck.id.length > 256) continue
    requestedTruckStates.set(truck.id, Boolean(truck.unlocked))
  }
  const toUnlock = new Set<string>()
  const toLock = new Set<string>()
  for (const [id, enabled] of requestedTruckStates) {
    if (enabled && !unlocked.has(id)) toUnlock.add(id)
    if (!enabled && !locked.has(id)) toLock.add(id)
  }
  if (!toUnlock.size && !toLock.size) return

  root.lockedTrucks = editTruckList(root.lockedTrucks, toUnlock, toLock)
  const mapLists = Object.entries(unlockedByMap)
  if (!mapLists.length && toUnlock.size) {
    for (const { id } of changes.maps) {
      if (typeof id === 'string' && id && id.length <= 256) mapLists.push([id, []])
    }
  }
  if (mapLists.length) {
    root.unlockedTrucks = Object.fromEntries(mapLists.map(([id, list]) => [
      id, Array.isArray(list) ? editTruckList(list, toLock, toUnlock) : list
    ]))
  }
  if (Array.isArray(root.newUnlockedTrucks)) {
    root.newUnlockedTrucks = editTruckList(root.newUnlockedTrucks, toLock, toUnlock)
  }
}

function editTruckList(value: unknown, remove: Set<string>, add: Set<string>) {
  const remaining = asArray(value).filter(id => typeof id !== 'string' || !remove.has(id))
  const present = new Set(remaining)
  for (const id of add) {
    if (!present.has(id)) remaining.push(id)
  }
  return remaining
}

function safeInteger(value: number, minimum: number, maximum: number, label: string) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error(`El valor de ${label} debe estar entre ${minimum} y ${maximum}.`)
  }
  return value
}

function integerOr(value: unknown, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : fallback
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asRecord(value: unknown): JsonRecord {
  return isRecord(value) ? value : {}
}

function stringArray(value: unknown): string[] {
  return asArray(value).filter((item): item is string => typeof item === 'string')
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function numericRecord(value: unknown): Record<string, number> {
  const record = asRecord(value)
  return Object.fromEntries(Object.entries(record).flatMap(([key, item]) =>
    typeof item === 'number' && Number.isFinite(item) ? [[key, item]] : []
  ))
}
