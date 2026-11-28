import type { SavedVehicle, SavedVehicleAction, WorldPosition } from '../shared'
import { decodeSaveContainer, encodeSaveContainer } from './save-game'

type RecordValue = Record<string, unknown>

function record(value: unknown): RecordValue {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {}
}

function vector(value: unknown): WorldPosition | undefined {
  const { x, y, z } = record(value)
  if (typeof x === 'number' && typeof y === 'number' && typeof z === 'number' && [x, y, z].every(Number.isFinite)) return { x, y, z }
}

export function isSavedMapId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-z][a-z0-9_]{1,127}$/.test(id)
}

export function activeSavedVehicle(document: RecordValue, mapId: string) {
  const maps = record(record(document.SslValue).trucks)
  if (!Object.hasOwn(maps, mapId)) throw new Error('No hay vehículos guardados en este mapa.')
  const uid = record(maps[mapId]).currenTruckUid
  return typeof uid === 'string' ? uid : undefined
}

function readActors(content: Buffer, writing = false) {
  if (content.length < 53 || content.toString('ascii', 0, 4) !== 'SSF1' || content.readUInt32LE(12) > 128 * 1024 * 1024) {
    throw new Error('El archivo del mapa no tiene un formato de RoadCraft compatible.')
  }
  const container = decodeSaveContainer(content, 'el mapa guardado')
  const { raw } = container
  let actors: { lengthOffset: number; start: number; end: number } | undefined
  for (let offset = 0; offset < raw.length;) {
    if (offset + 12 > raw.length || raw.toString('ascii', offset, offset + 4) !== 'SMBH') {
      throw new Error('Se encontró un bloque de mapa desconocido.')
    }
    const nameLength = raw.readUInt32LE(offset + 4)
    const start = offset + 12 + nameLength
    const end = start + raw.readUInt32LE(offset + 8)
    if (nameLength < 2 || end > raw.length || raw[start - 1] !== 0) throw new Error('Un bloque del mapa está incompleto.')
    if (raw.toString('ascii', offset + 12, start - 1) === 'ACTORS') {
      if (actors) throw new Error('El mapa contiene más de un bloque de vehículos.')
      actors = { lengthOffset: offset + 8, start, end }
    }
    offset = end
  }
  if (!actors) throw new Error('El mapa todavía no tiene vehículos guardados.')
  const bytes = raw.subarray(actors.start, actors.end)
  const source = bytes.toString('utf8')
  if (!Buffer.from(source).equals(bytes)) throw new Error('El texto del mapa tiene una codificación desconocida.')
  const document: RecordValue = record(JSON.parse(source, (_key, value: unknown) => {
    if (writing && typeof value === 'number' && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))) {
      throw new Error('El mapa contiene números que Studio no puede conservar con precisión.')
    }
    return value
  }))
  if (!Array.isArray(document.SslSubtype) || !document.SslSubtype.includes('SavablePropDesc')) {
    throw new Error('El tipo de objetos guardados en este mapa es desconocido.')
  }
  return { container, actors, document }
}

function mapVehicles(document: RecordValue, activeUid: string | undefined) {
  const vehicles = new Map<string, { vehicle: SavedVehicle; geometry: RecordValue; local: WorldPosition; rotation: WorldPosition }>()
  const constrainedActors = new Set<string>()
  for (const group of Object.values(record(document.SslValue))) {
    for (const [uid, actor] of Object.entries(record(group))) {
      if (!Array.isArray(actor)) continue
      const parts = new Map(actor.map(value => {
        const part = record(value)
        return [part.$type, part]
      }))
      const geometry = parts.get('TruckGeomSavablePropDesc')
      const type = parts.get('TruckStorablePropDesc')?.uid
      const cargo = parts.get('CargoConstraintSavablePropDesc')?.actorUidsToConstraint
      if (Array.isArray(cargo)) {
        for (const actorUid of cargo) if (typeof actorUid === 'string') constrainedActors.add(actorUid)
      }
      if (!geometry || geometry.version !== 1 || typeof type !== 'string' || /gantry_crane|(?:^|_)ai(?:_|$)/i.test(type)
        || parts.get('SavableUidPropDesc')?.uid !== uid || parts.get('TruckDeployInfoPropDesc')?.isDeployed !== true
        || parts.get('DiscoverableSavablePropDesc')?.isDiscovered !== true || !parts.has('TruckPhysSystemSavablePropDesc')
        || parts.get('RouteFollowingSavablePropDesc')?.isOnRoute === true
        || (parts.has('CargoConstraintSavablePropDesc') && (!Array.isArray(cargo) || cargo.length > 0))) continue
      const position = vector(geometry.position)
      const local = vector(geometry.localPosition)
      const rotation = vector(geometry.rotation)
      if (!position || !local || !rotation) continue
      if (vehicles.has(uid)) throw new Error('El mapa contiene vehículos con identificadores duplicados.')
      // The saved Euler angles are degrees. Pitch and roll determine the up vector's vertical component.
      const up = Math.cos(rotation.x * Math.PI / 180) * Math.cos(rotation.z * Math.PI / 180)
      const vehicle = { uid, name: type, position, active: uid === activeUid, rolled: up < 0.5 - 1e-6 }
      vehicles.set(uid, { vehicle, geometry, local, rotation })
    }
  }
  for (const uid of constrainedActors) vehicles.delete(uid)
  return vehicles
}

export function readMapVehicles(content: Buffer, activeUid?: string): SavedVehicle[] {
  const { document } = readActors(content)
  return [...mapVehicles(document, activeUid).values()]
    .map(entry => entry.vehicle)
    .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name) || a.uid.localeCompare(b.uid))
}

export function moveMapVehicle(content: Buffer, uid: string, action: SavedVehicleAction) {
  const { container, actors, document } = readActors(content, true)
  const entry = mapVehicles(document, undefined).get(uid)
  if (!entry) throw new Error('Este vehículo ya no está disponible para moverlo en el mapa guardado.')
  const { position: original, rolled } = entry.vehicle
  let position: WorldPosition
  let rotation = entry.rotation
  if (action?.kind === 'right' && rolled) {
    position = { ...original, y: original.y + 0.5 }
    rotation = { x: 0, y: rotation.y, z: 0 }
  } else if (action?.kind === 'teleport') {
    const destination = vector(action.position)
    if (!destination || Math.abs(destination.x) > 10_000 || Math.abs(destination.z) > 10_000 || Math.abs(destination.y) > 2_000) {
      throw new Error('Indica coordenadas X, Y y Z válidas para este mapa.')
    }
    position = destination
  } else {
    throw new Error('La acción solicitada no está disponible para este vehículo.')
  }
  const localPosition = {
    x: entry.local.x + position.x - original.x,
    y: entry.local.y + position.y - original.y,
    z: entry.local.z + position.z - original.z
  }
  if (localPosition.x < 0 || localPosition.z < 0 || localPosition.x > 10_000 || localPosition.z > 10_000) {
    throw new Error('Las coordenadas quedan fuera del área compatible del mapa.')
  }
  entry.geometry.position = { ...record(entry.geometry.position), ...position }
  entry.geometry.localPosition = { ...record(entry.geometry.localPosition), ...localPosition }
  if (action.kind === 'right') entry.geometry.rotation = { ...record(entry.geometry.rotation), ...rotation }

  const edited = Buffer.from(JSON.stringify(document), 'utf8')
  const prefix = Buffer.from(container.raw.subarray(0, actors.start))
  prefix.writeUInt32LE(edited.length, actors.lengthOffset)
  const raw = Buffer.concat([prefix, edited, container.raw.subarray(actors.end)])
  const encoded = encodeSaveContainer(container, raw, 1024 * 1024)
  const actual = readMapVehicles(encoded).find(vehicle => vehicle.uid === uid)
  if (!actual || actual.position.x !== position.x || actual.position.y !== position.y || actual.position.z !== position.z
    || (action.kind === 'right' && actual.rolled)) throw new Error('La posición escrita en la copia no coincide con la solicitada.')
  return encoded
}
