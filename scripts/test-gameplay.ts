import assert from 'node:assert/strict'
import { applyGameplayModes, currentGameplayModes, originalQuarryRadius, standardGameplayModes } from '../src/main/gameplay-modes'
import { decodeSaveContainer, encodeSaveContainer } from '../src/main/save-game'
import { moveMapVehicle, readMapVehicles } from '../src/main/saved-vehicles'

const original = {
  difficulty: `quarrySettings = [
   {
      difficulty = "VERY_EASY"
      value = 2000
   },
   {
      difficulty = "NORMAL"
      percentOfBaseValue = True
      percent = 100
   }
]
recoverySettings = [
   {
      difficulty = "NORMAL"
      recoveryToMobEnable = True
      recoveryToMobCost = 1
      recoveryToFobCost = 3
   },
   {
      difficulty = "HARD"
      recoveryToMobCost = 5
      recoveryToFobCost = 1000
      recoveryToFobType = "MONEY"
   }
]
__type = "HardModeSettings"
`,
  orientation: 'fallingDelay = 4\r\ntruckFallenThreshold = 60\r\n__type = "prop_base"\r\n'
}
const modes = { quarryRadius: 5000, freeRecoveryTokens: true, engineWhileRolled: true }
assert.equal(originalQuarryRadius(original.difficulty), 2000)
const edited = applyGameplayModes(original, modes)
assert.match(edited.difficulty, /VERY_EASY"\s+value = 5000/)
assert.match(edited.difficulty, /percent = 100/)
assert.equal(edited.difficulty.match(/recoveryToMobCost = 0/g)?.length, 2)
assert.match(edited.difficulty, /recoveryToFobCost = 0/)
assert.match(edited.difficulty, /recoveryToFobCost = 1000/)
assert.match(edited.orientation, /^fallingDelay = 604800\r\ntruckFallenThreshold = 60/)
const snapshot = { original, before: standardGameplayModes, after: modes }
assert.deepEqual(currentGameplayModes(original, snapshot), standardGameplayModes)
assert.deepEqual(currentGameplayModes(edited, snapshot), modes)
assert.throws(() => currentGameplayModes({ ...edited, orientation: edited.orientation.replace('60', '50') }, snapshot), /fuera de Studio/)
assert.throws(() => applyGameplayModes(original, { ...modes, quarryRadius: 500.5 }), /radio/)
assert.deepEqual(applyGameplayModes(original, standardGameplayModes), original)

function chunk(name: string, data: Buffer) {
  const header = Buffer.alloc(12)
  header.write('SMBH')
  header.writeUInt32LE(Buffer.byteLength(name) + 1, 4)
  header.writeUInt32LE(data.length, 8)
  return Buffer.concat([header, Buffer.from(name + '\0'), data])
}

const uid = 'test_deployed_truck'
const geometry = {
  $type: 'TruckGeomSavablePropDesc', version: 1,
  position: { x: -100, y: 20, z: 70 },
  localPosition: { x: 924, y: 20, z: 1094 },
  rotation: { x: 8, y: -78, z: 164 },
  retained: 'yes'
}
const truck = [
  { $type: 'SavableUidPropDesc', uid },
  { $type: 'TruckStorablePropDesc', uid: 'test_truck' },
  { $type: 'TruckDeployInfoPropDesc', isDeployed: true },
  { $type: 'DiscoverableSavablePropDesc', isDiscovered: true },
  { $type: 'TruckPhysSystemSavablePropDesc', physSystemData: { positions: [{ x: 0, y: 1, z: 3 }] } },
  geometry
]
const actors = { SslSubtype: ['dict', 'array', 'SavablePropDesc'], SslValue: { '0010': { [uid]: truck, tree: [{ $type: 'Unrelated', keep: 2 }] } } }
const before = chunk('game_version', Buffer.from('example version'))
const after = chunk('unrelated_chunk', Buffer.from([255, 0, 128, 6]))
const header = Buffer.alloc(53)
header.write('SSF1')
header[52] = 3
const raw = Buffer.concat([before, chunk('ACTORS', Buffer.from(JSON.stringify(actors))), after])
const map = encodeSaveContainer({ header, trailingData: Buffer.from([0, 2]) }, raw, 256)
assert.deepEqual(readMapVehicles(map, uid), [{ uid, name: 'test_truck', position: geometry.position, active: true, rolled: true }])
const upright = moveMapVehicle(map, uid, { kind: 'right' })
assert.equal(readMapVehicles(upright)[0].rolled, false)
assert.equal(readMapVehicles(upright)[0].position.y, 20.5)
const destination = { x: 100, y: 21, z: 150 }
const moved = moveMapVehicle(upright, uid, { kind: 'teleport', position: destination })
assert.deepEqual(readMapVehicles(moved)[0].position, destination)
const container = decodeSaveContainer(moved, 'test map')
assert.deepEqual(container.raw.subarray(0, before.length), before)
assert.deepEqual(container.raw.subarray(-after.length), after)
assert.deepEqual(container.trailingData, Buffer.from([0, 2]))
const updated = JSON.parse(container.raw.subarray(before.length + 12 + 'ACTORS\0'.length, -after.length).toString())
assert.deepEqual(updated.SslValue['0010'][uid].at(-1), {
  ...geometry,
  position: destination,
  localPosition: { x: 1124, y: 21, z: 1174 },
  rotation: { x: 0, y: -78, z: 0 }
})
assert.deepEqual(updated.SslValue['0010'].tree, actors.SslValue['0010'].tree)
assert.throws(() => moveMapVehicle(upright, uid, { kind: 'right' }), /acción/)
assert.throws(() => moveMapVehicle(map, uid, { kind: 'teleport', position: { ...destination, y: Infinity } }), /coordenadas/)
assert.throws(() => moveMapVehicle(map, uid, { kind: 'teleport', position: { ...destination, x: -1100 } }), /fuera/)
assert.throws(() => moveMapVehicle(map, 'another_vehicle', { kind: 'right' }), /vehículo/)

const constrained = structuredClone(actors)
Object.assign(constrained.SslValue['0010'], {
  transporter: [{ $type: 'CargoConstraintSavablePropDesc', actorUidsToConstraint: [uid] }]
})
const withCargo = encodeSaveContainer({ header, trailingData: Buffer.alloc(0) }, chunk('ACTORS', Buffer.from(JSON.stringify(constrained))))
assert.deepEqual(readMapVehicles(withCargo), [])

console.log('Opciones de partida y vehículos guardados: configuración, restauración, posiciones y respaldo del formato verificados.')
