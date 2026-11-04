import assert from 'node:assert/strict'
import { app } from 'electron'
import { createWriteStream, existsSync, mkdirSync, mkdtempSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { finished } from 'node:stream/promises'
import { ZipFile } from 'yazl'
import { RoadCraftService, PAK_TRUCK_PARAMETERS } from '../src/main/roadcraft'
import { createInfiniteSandSnapshot, infiniteSandEnabled, setInfiniteSand, supportsInfiniteSand } from '../src/main/infinite-sand'
import { readMatchingTextEntries, replaceTextEntries } from '../src/main/zip-package'
import { objectBody } from '../src/main/source-blocks'

const fixture = (native = false, offset = 6) => `properties = {
   prop_load_volume = {
      volumeMass = 20000
      volumeMesh = "_load_volume"
   }
   prop_load_volume_controller = {
      refillSpeed = 0.25
      upliftConstraintName = "dump"
      angleToOpenLid = 20
      dumpBodyName = "_load_volume"
      customValue = "keep { this } exactly"
${native ? `      isFakeSandSpawn = True
      sandDropperTracker = {
         locator = "BoneBody_cdt"
         posOffset = {
            z = -2.8
            __type = "Vector3d"
         }
         __type = "Tracker"
      }
` : ''}   }
   prop_truck_active_checker = {
   }
   prop_terraforming_permission_checker = {
   }
   prop_load_volume_permission_checker = {
   }
   prop_road_plan_worker = {
      loadVolumeSettings = {
         offsetFromTruck = ${offset}
         radius = 0.65
      }
   }
}
__type = "truck_view"
`

async function main() {
  for (const native of [false, true]) for (const newline of ['\n', '\r\n']) {
    const source = fixture(native).replaceAll('\n', newline)
    assert(supportsInfiniteSand(source)); assert(!infiniteSandEnabled(source))
    const snapshot = createInfiniteSandSnapshot(source)
    const enabled = setInfiniteSand(source, true, snapshot)
    assert(infiniteSandEnabled(enabled))
    assert.equal(objectBody(enabled, 'prop_load_volume'), objectBody(source, 'prop_load_volume'), 'Load mass/geometry must stay unchanged')
    assert.equal((enabled.match(/fakeSandConsumption\s*=/g) ?? []).length, 1)
    assert.match(enabled, /canBeDynamicallyOpened\s*=\s*False/)
    if (native) assert.equal(objectBody(enabled, 'sandDropperTracker'), objectBody(source, 'sandDropperTracker'))
    else assert.match(objectBody(enabled, 'sandDropperTracker'), /z\s*=\s*-6/)
    assert.equal(setInfiniteSand(enabled, false, snapshot), source, 'Exact controller must be recoverable')
    assert.equal(setInfiniteSand(source, false, snapshot), source, 'Interrupted deactivation can be retried')
    assert.throws(() => setInfiniteSand(enabled.replace('refillSpeed = 0.25', 'refillSpeed = 0.7'), false, snapshot), /fuera del editor/)
  }
  assert(!supportsInfiniteSand(fixture().replace('upliftConstraintName = "dump"', 'upliftConstraintName = "unknown"')))
  assert(!supportsInfiniteSand(fixture(false, -1)))
  assert(!supportsInfiniteSand('properties = { prop_fuel = { volumeMass = 20000 } }'))

  const root = resolve('out'); mkdirSync(root, { recursive: true })
  const temporary = mkdtempSync(join(root, 'infinite-sand-fixture-'))
  assert(temporary.startsWith(root + sep))
  mkdirSync(join(temporary, 'data'))
  app.setPath('userData', join(temporary, 'data')); app.setPath('sessionData', join(temporary, 'data'))
  await app.whenReady()
  const packagePath = join(temporary, 'root/paks/client/default/default_other.pak')
  const old = 'auto_fixture_100_dump_old', restored = 'auto_fixture_100_dump_res'
  const cls = (name: string) => `ssl/autogen_designer_wizard/trucks/${name}/${name}.cls`
  const originals = new Map([[old, fixture()], [restored, fixture(true, 7)]])
  try {
    await mkdir(join(temporary, 'root/paks/client/default'), { recursive: true })
    const zip = new ZipFile(), output = createWriteStream(packagePath)
    zip.outputStream.pipe(output)
    for (const [id, source] of originals) zip.addBuffer(Buffer.from(source), cls(id))
    zip.addBuffer(Buffer.from('untouched'), 'unrelated.txt'); zip.end(); await finished(output)
    await writeFile(packagePath + '.cache', 'fixture cache')
    const originalPackage = await readFile(packagePath)
    const service = new RoadCraftService() as any
    service.settings.installPath = temporary
    service.assertGameIsClosed = async () => {} // Only this isolated synthetic installation.
    const refresh = async () => {
      service.catalog.clear()
      const entries = await readMatchingTextEntries(packagePath, () => true)
      assert.equal(entries.find(e => e.entryName === 'unrelated.txt')!.content, 'untouched')
      for (const id of originals.keys()) {
        const text = entries.find(e => e.entryName === cls(id))!.content
        const parsed = service.createParameters(text, PAK_TRUCK_PARAMETERS, id)
        service.catalog.set(id, { sourceType: 'pak', sourcePath: packagePath, archiveEntryName: cls(id), specs: parsed.specMap,
          entry: { id, name: id, internalName: id, kind: 'truck', sourceType: 'pak', parameters: parsed.parameters } })
      }
    }
    service.scan = refresh; await refresh()
    const source = async (id: string) => (await readMatchingTextEntries(packagePath, n => n === cls(id)))[0].content
    const parameter = (id: string) => service.catalog.get(id).entry.parameters.find((p: any) => p.id === 'infiniteSand')
    assert.equal(parameter(old).value, false)
    for (const bad of ['true', 1, null]) {
      assert.equal((await service.save({ filePath: old, values: { infiniteSand: bad } })).ok, false)
      assert.deepEqual(await readFile(packagePath), originalPackage)
    }
    service.assertGameIsClosed = async () => { throw new Error('Game open fixture') }
    assert.equal((await service.save({ filePath: old, values: { infiniteSand: true } })).ok, false)
    assert.deepEqual(await readFile(packagePath), originalPackage)
    assert(existsSync(packagePath + '.cache'))
    service.assertGameIsClosed = async () => {}
    const result = await service.save({ filePath: old, values: { infiniteSand: true, sandCapacity: 24 }, applyToVariants: true })
    assert(result.ok, result.message); assert.equal(result.affectedIds.length, 2)
    for (const id of originals.keys()) {
      assert.equal(parameter(id).value, true); assert.equal(parameter(id).original, false)
      assert.match(await source(id), /volumeMass\s*=\s*24000/)
    }
    assert(!existsSync(packagePath + '.cache'))
    assert.deepEqual(await readFile(service.settings.packageBackups[packagePath].backupPath), originalPackage)

    // A restart and even an interruption before ordinary original-values metadata
    // is persisted must retain a usable exact controller snapshot.
    service.settings = JSON.parse(await readFile(join(temporary, 'data/settings.json'), 'utf8'))
    await refresh()
    const off = await service.save({ filePath: old, values: { infiniteSand: false }, applyToVariants: true })
    assert(off.ok, off.message)
    for (const id of originals.keys()) {
      assert.equal(objectBody(await source(id), 'prop_load_volume_controller'), objectBody(originals.get(id)!, 'prop_load_volume_controller'))
      assert.match(await source(id), /volumeMass\s*=\s*24000/, 'Disabling must preserve independent capacity edits')
    }
    assert((await service.restore(old, true)).ok)
    for (const [id, text] of originals) assert.equal(await source(id), text)

    assert((await service.save({ filePath: old, values: { infiniteSand: true } })).ok)
    delete service.settings.originalValues[old]
    await refresh(); assert.equal(parameter(old).original, false)
    assert((await service.restore(old)).ok)
    assert.equal(await source(old), originals.get(old))

    assert((await service.save({ filePath: old, values: { infiniteSand: true } })).ok)
    const altered = (await source(old)).replace('refillSpeed = 0.25', 'refillSpeed = 0.7')
    await replaceTextEntries(packagePath, new Map([[cls(old), altered]])); await refresh()
    const conflictPackage = await readFile(packagePath)
    assert.equal((await service.save({ filePath: old, values: { infiniteSand: false } })).ok, false)
    assert.deepEqual(await readFile(packagePath), conflictPackage, 'External controller edits must not be overwritten')
    console.log('Infinite sand: native dropper, zero consumption, no dynamic closing, native tracker, LF/CRLF, per-variant snapshots, package backup, cache invalidation, restart/interrupt recovery and conflict refusal verified. No live game files changed.')
  } finally {
    await rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}
void main().then(() => app.exit(0)).catch(error => { console.error(error); app.exit(1) })
