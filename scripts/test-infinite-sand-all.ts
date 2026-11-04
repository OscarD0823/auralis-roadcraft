import assert from 'node:assert/strict'
import { app } from 'electron'
import { createWriteStream, existsSync, mkdirSync, mkdtempSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { finished } from 'node:stream/promises'
import { ZipFile } from 'yazl'
import { RoadCraftService, PAK_TRUCK_PARAMETERS } from '../src/main/roadcraft'
import { infiniteSandEnabled } from '../src/main/infinite-sand'
import { readMatchingBinaryEntries, readMatchingTextEntries, replaceTextEntries } from '../src/main/zip-package'
import { objectBody } from '../src/main/source-blocks'
import { ROAD_ZONE_CLASS } from '../src/main/road-zones'

const fixture = (offset: number) => `properties = {
   prop_load_volume = {
      volumeMass = 20000
      volumeMesh = "_load_volume"
   }
   prop_load_volume_controller = {
      upliftConstraintName = "dump"
      refillSpeed = 0.25
      angleToOpenLid = 20
   }
   prop_terraforming_permission_checker = {
   }
   prop_load_volume_permission_checker = {
   }
   prop_road_plan_worker = {
      loadVolumeSettings = {
         offsetFromTruck = ${offset}
      }
   }
   unrelated_engine = {
      torque = 100
   }
}
__type = "truck_view"
`

async function main() {
  const root = resolve('out'); mkdirSync(root, { recursive: true })
  const temporary = mkdtempSync(join(root, 'sand-all-fixture-'))
  assert(temporary.startsWith(root + sep))
  mkdirSync(join(temporary, 'data'))
  app.setPath('userData', join(temporary, 'data')); app.setPath('sessionData', join(temporary, 'data'))
  await app.whenReady()
  const path = join(temporary, 'root/paks/client/default/default_other.pak')
  const names = ['auto_test_100_dump_new', 'auto_other_200_dump_old', 'auto_other_200_dump_res']
  const cls = (name: string) => `ssl/autogen_designer_wizard/trucks/${name}/${name}.cls`
  const id = (name: string) => `pak:${path}::${cls(name)}`
  const sources = new Map(names.map((name, index) => [name, fixture(6 + index)]))
  const excluded = new Map([['auto_base_test_100_dump_new', fixture(6)], ['auto_test_100_ai', fixture(6)], ['auto_crane_500_new', 'properties = { torque = 80 }']])
  const zones = 'properties = { prop_non_terraformable = {} }\n__type = "iactor"\n'
  const binary = Buffer.from([0, 255, 0, 127, 30])
  try {
    await mkdir(join(temporary, 'root/paks/client/default'), { recursive: true })
    const zip = new ZipFile(), output = createWriteStream(path)
    zip.outputStream.pipe(output)
    for (const [name, text] of [...sources, ...excluded]) zip.addBuffer(Buffer.from(text), cls(name))
    zip.addBuffer(Buffer.from(zones), ROAD_ZONE_CLASS); zip.addBuffer(binary, 'unrelated.bin'); zip.end(); await finished(output)
    await writeFile(path + '.cache', 'keep until successful write')
    const baseline = await readFile(path)
    let service = new RoadCraftService() as any
    const bind = () => {
      service.settings.installPath = temporary
      service.assertGameIsClosed = async () => {}
      service.scan = async () => {
        service.catalog.clear()
        for (const entry of await readMatchingTextEntries(path, n => names.some(name => cls(name) === n))) {
          const name = names.find(name => cls(name) === entry.entryName)!
          const parsed = service.createParameters(entry.content, PAK_TRUCK_PARAMETERS, id(name))
          service.catalog.set(id(name), { sourceType: 'pak', sourcePath: path, archiveEntryName: entry.entryName, specs: parsed.specMap,
            entry: { id: id(name), name, internalName: name, kind: 'truck', sourceType: 'pak', parameters: parsed.parameters } })
        }
      }
    }
    bind(); await service.scan()
    assert.deepEqual(await service.getInfiniteSandStatus(), { status: 'standard', compatibleCount: 3, enabledCount: 0, backupPath: undefined })
    assert.deepEqual(await readFile(path), baseline)
    assert.equal((await service.setInfiniteSandForAll('true')).ok, false)
    service.changingFiles = true; assert.equal((await service.setInfiniteSandForAll(true)).ok, false); service.changingFiles = false
    service.assertGameIsClosed = async () => { throw Error('Game running fixture') }
    assert.equal((await service.setInfiniteSandForAll(true)).ok, false)
    assert.deepEqual(await readFile(path), baseline); assert(existsSync(path + '.cache'))
    assert.deepEqual(service.settings.infiniteSandSnapshots, {})
    service.assertGameIsClosed = async () => {}
    const persist = service.persistSettings.bind(service)
    service.persistSettings = async () => { throw Error('Journal unavailable fixture') }
    assert.equal((await service.setInfiniteSandForAll(true)).ok, false)
    assert.deepEqual(await readFile(path), baseline); assert.deepEqual(service.settings.infiniteSandSnapshots, {})
    service.persistSettings = persist

    // Migrate an existing per-vehicle 0.10.4 activation, including its exact backup.
    const one = await service.save({ filePath: id(names[0]), values: { infiniteSand: true } })
    assert(one.ok, one.message)
    assert.equal((await service.getInfiniteSandStatus()).status, 'partial')
    service.settings = JSON.parse(await readFile(join(temporary, 'data/settings.json'), 'utf8'))
    const all = await service.setInfiniteSandForAll(true)
    assert(all.ok, all.message); assert.equal(all.affectedIds.length, 2)
    const state = await service.getInfiniteSandStatus()
    assert.equal(state.status, 'enabled'); assert.equal(state.enabledCount, 3)
    assert.deepEqual(await readFile(all.backupPath), baseline)
    const activeBytes = await readFile(path)
    assert((await service.setInfiniteSandForAll(true)).ok)
    assert.deepEqual(await readFile(path), activeBytes, 'Repeating enable must not rebuild a package')

    const texts = () => readMatchingTextEntries(path, n => names.some(name => cls(name) === n))
    const active = await texts()
    for (const entry of active) assert(infiniteSandEnabled(entry.content))
    const independent = active[0].content.replace('volumeMass = 20000', 'volumeMass = 24000').replace('torque = 100', 'torque = 120')
    await replaceTextEntries(path, new Map([[active[0].entryName, independent]]))
    const firstId = `pak:${path}::${active[0].entryName}`
    service.settings.originalValues[firstId].sandCapacity = 20
    const off = await service.setInfiniteSandForAll(false)
    assert(off.ok, off.message)
    assert.equal((await service.getInfiniteSandStatus()).status, 'standard')
    assert.deepEqual(service.settings.infiniteSandSnapshots, {})
    assert.deepEqual(service.settings.originalValues[firstId], { sandCapacity: 20 }, 'Mode restore must keep independent edit metadata')
    for (const name of names.slice(1)) assert.equal(service.settings.originalValues[id(name)], undefined)
    for (const entry of await texts()) {
      const name = names.find(name => cls(name) === entry.entryName)!
      assert.equal(objectBody(entry.content, 'prop_load_volume_controller'), objectBody(sources.get(name)!, 'prop_load_volume_controller'))
      if (entry.entryName === active[0].entryName) { assert.match(entry.content, /volumeMass = 24000/); assert.match(entry.content, /torque = 120/) }
    }
    const remaining = await readMatchingBinaryEntries(path, n => n === ROAD_ZONE_CLASS || n === 'unrelated.bin' || [...excluded.keys()].some(name => cls(name) === n))
    for (const [name, source] of excluded) assert.equal(remaining.find(e => e.entryName === cls(name))!.content.toString(), source)
    assert.equal(remaining.find(e => e.entryName === ROAD_ZONE_CLASS)!.content.toString(), zones)
    assert.deepEqual(remaining.find(e => e.entryName === 'unrelated.bin')!.content, binary)

    assert((await service.setInfiniteSandForAll(true)).ok)
    const enabled = (await texts())[0]
    await replaceTextEntries(path, new Map([[enabled.entryName, enabled.content.replace('refillSpeed = 0.25', 'refillSpeed = 0.8')]]))
    assert.equal((await service.getInfiniteSandStatus()).status, 'conflict')
    const conflictBytes = await readFile(path)
    assert.equal((await service.setInfiniteSandForAll(false)).ok, false)
    assert.deepEqual(await readFile(path), conflictBytes, 'Conflict in one truck must block the whole batch')
    await replaceTextEntries(path, new Map([[enabled.entryName, enabled.content]]))
    const savedSnapshot = service.settings.infiniteSandSnapshots[id(names[1])]
    delete service.settings.infiniteSandSnapshots[id(names[1])]
    assert.equal((await service.getInfiniteSandStatus()).status, 'conflict')
    assert.equal((await service.setInfiniteSandForAll(false)).ok, false)
    service.settings.infiniteSandSnapshots[id(names[1])] = savedSnapshot

    // Simulate interruption after the controller journal but before edit metadata.
    service.settings.originalValues = {}; service.settings.editedAt = {}; await service.persistSettings()
    const persisted = JSON.parse(await readFile(join(temporary, 'data/settings.json'), 'utf8'))
    service = new RoadCraftService() as any; service.settings = persisted; bind()
    assert.equal((await service.getInfiniteSandStatus()).status, 'enabled')
    assert((await service.setInfiniteSandForAll(false)).ok)
    assert.equal((await service.getInfiniteSandStatus()).enabledCount, 0)
    console.log('Global infinite sand: single fleet operation, legacy activation migration, partial/all states, idempotence, game-open lock, journal failure, exact controller restore, independent edits, base/AI exclusion, map zones and binary preservation, whole-batch conflict rejection and restart recovery verified on synthetic ZIPs.')
  } finally { await rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
}
void main().then(() => app.exit(0)).catch(error => { console.error(error); app.exit(1) })
