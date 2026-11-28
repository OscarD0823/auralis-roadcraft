import type { GameplayModes } from '../shared'
import { arrayObjects } from './source-blocks'

export const HARD_MODE_SETTINGS = 'ssl/autogen_designer_wizard/hard_mode/auto_hard_mode_settings.sso'
export const TRUCK_ORIENTATION = 'ssl/game/truck/recovery/prop_truck_orientation.prop'

const rolloverDelaySeconds = 7 * 24 * 60 * 60
export const standardGameplayModes: GameplayModes = {
  quarryRadius: null,
  freeRecoveryTokens: false,
  engineWhileRolled: false
}

export interface GameplaySources {
  difficulty: string
  orientation: string
}

export interface GameplaySnapshot {
  original: GameplaySources
  before: GameplayModes
  after: GameplayModes
}

function incompatible(): never {
  throw new Error('La configuración de canteras, recuperación o vuelcos de esta instalación tiene un formato incompatible.')
}

function numericField(source: string, field: string) {
  const fields = [...source.matchAll(new RegExp(`^([ \\t]*${field}[ \\t]*=[ \\t]*)(\\d+(?:\\.\\d+)?)(?=[ \\t]*;?[ \\t]*\\r?$)`, 'gm'))]
  if (fields.length > 1 || fields.length !== (source.match(new RegExp(`\\b${field}\\s*=`, 'g')) ?? []).length) incompatible()
  return fields[0]
}

function updateNumber(source: string, field: string, value: number) {
  const match = numericField(source, field)
  return match ? source.slice(0, match.index) + match[1] + value + source.slice(match.index + match[0].length) : source
}

function quarryOption(source: string) {
  const entries = arrayObjects(source, 'quarrySettings').filter(entry => /\bdifficulty\s*=\s*"VERY_EASY"/.test(entry))
  if (entries.length !== 1 || /\bpercentOfBaseValue\s*=\s*True/i.test(entries[0])) incompatible()
  return entries[0]
}

export function originalQuarryRadius(source: string) {
  const value = Number(numericField(quarryOption(source), 'value')?.[2])
  if (!Number.isSafeInteger(value) || value <= 0 || value > 10_000) incompatible()
  return value
}

function freeRecovery(source: string, enabled: boolean) {
  const entries = arrayObjects(source, 'recoverySettings')
  if (!entries.length || !entries.some(entry => /\bdifficulty\s*=\s*"NORMAL"/.test(entry))) incompatible()
  const difficulties = new Set<string>()
  for (const entry of entries) {
    const difficulty = /\bdifficulty\s*=\s*"([A-Z_]+)"/.exec(entry)?.[1]
    const fobType = /\brecoveryToFobType\s*=\s*"(RECOVRY_TOKEN|MONEY)"/.exec(entry)?.[1]
    if (!difficulty || difficulties.has(difficulty) || (!fobType && /\brecoveryToFobType\s*=/.test(entry))) incompatible()
    difficulties.add(difficulty)
    let replacement = updateNumber(entry, 'recoveryToMobCost', 0)
    if (fobType !== 'MONEY') replacement = updateNumber(replacement, 'recoveryToFobCost', 0)
    if (enabled) source = source.replace(entry, () => replacement)
  }
  return source
}

export function applyGameplayModes(source: GameplaySources, modes: GameplayModes): GameplaySources {
  if (!modes || typeof modes.freeRecoveryTokens !== 'boolean' || typeof modes.engineWhileRolled !== 'boolean') {
    throw new Error('Los modos solicitados no son válidos.')
  }
  if (!/\b__type\s*=\s*"HardModeSettings"\s*;?\s*$/.test(source.difficulty)
    || !/\b__type\s*=\s*"prop_base"\s*;?\s*$/.test(source.orientation)
    || !numericField(source.orientation, 'truckFallenThreshold')
    || !numericField(source.orientation, 'fallingDelay')) incompatible()

  const originalRadius = originalQuarryRadius(source.difficulty)
  const radius = modes.quarryRadius
  if (radius !== null && (!Number.isSafeInteger(radius) || radius <= originalRadius || radius > 10_000)) {
    throw new Error(`El radio debe superar los ${originalRadius} m originales y ser de hasta 10 000 m.`)
  }

  let difficulty = freeRecovery(source.difficulty, modes.freeRecoveryTokens)
  if (radius !== null) {
    const entry = quarryOption(difficulty)
    difficulty = difficulty.replace(entry, () => updateNumber(entry, 'value', radius))
  }
  return {
    difficulty,
    // The delay is used by the engine controller. The tilt threshold is also used by recovery and field service.
    orientation: modes.engineWhileRolled ? updateNumber(source.orientation, 'fallingDelay', rolloverDelaySeconds) : source.orientation
  }
}

export function sameGameplaySources(a: GameplaySources, b: GameplaySources) {
  return a.difficulty === b.difficulty && a.orientation === b.orientation
}

export function currentGameplayModes(sources: GameplaySources, snapshot?: GameplaySnapshot): GameplayModes {
  if (snapshot) {
    for (const modes of [snapshot.after, snapshot.before, standardGameplayModes]) {
      if (sameGameplaySources(sources, applyGameplayModes(snapshot.original, modes))) return modes
    }
    throw new Error('Los ajustes cambiaron fuera de Studio. Actualiza la instalación o recupera la copia correspondiente.')
  }
  applyGameplayModes(sources, standardGameplayModes)
  return standardGameplayModes
}
