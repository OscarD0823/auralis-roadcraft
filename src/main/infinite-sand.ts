import { objectBody } from './source-blocks'

export interface InfiniteSandSnapshot {
  version: 1
  originalController: string
  enabledController: string
}

// Uses the game's existing fake-sand controller (also used by the stock Voron).
// Never raises volumeMass: the native dropper runs while the dump is raised,
// with zero consumption. Disabling dynamic closing prevents refill callbacks
// near a quarry from closing the lid during continuous discharge.
function controllerRange(source: string) {
  const properties = objectBody(source, 'properties')
  const controller = objectBody(properties, 'prop_load_volume_controller')
  if (!properties || !controller) return undefined
  const start = source.indexOf(properties) + properties.indexOf(controller)
  return { start, end: start + controller.length, body: controller }
}

function number(source: string, field: string) {
  const raw = new RegExp(`^\\s*${field}\\s*=\\s*([-+]?\\d*\\.?\\d+(?:[eE][-+]?\\d+)?)\\s*$`, 'm').exec(source)?.[1]
  return raw === undefined ? undefined : Number(raw)
}

function boolean(source: string, field: string) {
  const raw = new RegExp(`^\\s*${field}\\s*=\\s*(true|false)\\s*$`, 'mi').exec(source)?.[1]
  return raw === undefined ? undefined : raw.toLowerCase() === 'true'
}

export function supportsInfiniteSand(source: string) {
  const properties = objectBody(source, 'properties')
  const volume = objectBody(properties, 'prop_load_volume')
  const controller = controllerRange(source)?.body
  const work = objectBody(objectBody(properties, 'prop_road_plan_worker'), 'loadVolumeSettings')
  const offset = number(work, 'offsetFromTruck')
  return Boolean(controller && (number(volume, 'volumeMass') ?? 0) > 0
    && /\bvolumeMesh\s*=\s*"[^"\r\n]+"/.test(volume)
    && /\bupliftConstraintName\s*=\s*"dump"/.test(controller)
    // Truck-view classes inherit the active checker; generated vehicle classes
    // usually omit that empty inherited component.
    && /\b__type\s*=\s*"truck_view"\s*$/.test(source)
    && /\bprop_terraforming_permission_checker\s*=\s*\{/.test(properties)
    && /\bprop_load_volume_permission_checker\s*=\s*\{/.test(properties)
    && offset !== undefined && Number.isFinite(offset) && offset > 0 && offset <= 50)
}

export function infiniteSandEnabled(source: string) {
  const controller = controllerRange(source)?.body ?? ''
  return boolean(controller, 'isFakeSandSpawn') === true
    && number(controller, 'fakeSandConsumption') === 0
    && boolean(controller, 'canBeDynamicallyOpened') === false
    && number(controller, 'sandRefillThreshold') === 180
}

function setScalar(body: string, field: string, value: string, newline: string) {
  const pattern = new RegExp(`(^|\\n)([ \\t]*${field}\\s*=\\s*)([^\\r\\n]+)`)
  if (pattern.test(body)) return body.replace(pattern, (_match, start: string, prefix: string) => start + prefix + value)
  const indent = /(?:^|\n)([ \t]+)\w+\s*=/.exec(body)?.[1] ?? '      '
  return newline + indent + field + ' = ' + value + body
}

export function createInfiniteSandSnapshot(source: string): InfiniteSandSnapshot {
  if (!supportsInfiniteSand(source) || infiniteSandEnabled(source)) {
    throw new Error('Este vehículo no admite activar arena infinita con su configuración actual.')
  }
  const originalController = controllerRange(source)!.body
  const newline = source.includes('\r\n') ? '\r\n' : '\n'
  let enabledController = originalController
  for (const [field, value] of Object.entries({
    isFakeSandSpawn: 'True', fakeSandConsumption: '0',
    canBeDynamicallyOpened: 'False', sandRefillThreshold: '180'
  })) enabledController = setScalar(enabledController, field, value, newline)

  // Preserve a native/custom drop point when present. For other dump trucks,
  // reuse their own road-planning rear offset rather than a guessed model size.
  if (!objectBody(originalController, 'sandDropperTracker')) {
    const properties = objectBody(source, 'properties')
    const work = objectBody(objectBody(properties, 'prop_road_plan_worker'), 'loadVolumeSettings')
    const offset = number(work, 'offsetFromTruck')!
    const indent = /(?:^|\n)([ \t]+)\w+\s*=/.exec(originalController)?.[1] ?? '      '
    const tracker = [
      'sandDropperTracker = {', '   owner = "<OWNER>"', '   locator = ""',
      '   posOffset = {', '      y = 1', `      z = ${-offset}`,
      '      __type = "Vector3d"', '   }', '   __type = "Tracker"', '}'
    ].map(line => indent + line).join(newline)
    enabledController = newline + tracker + enabledController
  }
  if (number(originalController, 'angleToOpenLid') === undefined) {
    enabledController = setScalar(enabledController, 'angleToOpenLid', '10', newline)
  }
  return { version: 1, originalController, enabledController }
}

export function setInfiniteSand(source: string, enabled: boolean, snapshot?: InfiniteSandSnapshot) {
  const range = controllerRange(source)
  if (!range || !snapshot || snapshot.version !== 1
    || typeof snapshot.originalController !== 'string' || typeof snapshot.enabledController !== 'string') {
    throw new Error('Falta el respaldo de arena infinita. Vuelve a analizar el contenido.')
  }
  const expected = enabled ? snapshot.originalController : snapshot.enabledController
  const replacement = enabled ? snapshot.enabledController : snapshot.originalController
  if (range.body === replacement) return source
  if (range.body !== expected) {
    throw new Error('El controlador de arena cambió fuera del editor. No se sobrescribió; recupera su respaldo o vuelve a buscar contenido.')
  }
  return source.slice(0, range.start) + replacement + source.slice(range.end)
}
