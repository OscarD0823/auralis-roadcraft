<template>
  <section class="save-list-panel positions">
    <h3>{{ t('savedVehiclePositions') }}</h3>
    <p>{{ t('savedVehiclePositionsHelp') }}</p>
    <p v-if="!maps.length">{{ t('savedVehicleNoMaps') }}</p>
    <template v-else>
      <div class="positions__toolbar">
        <label>
          {{ t('map') }}
          <select v-model="mapId" :disabled="busy" data-position-map>
            <option v-for="map in maps" :key="map" :value="map">{{ label(map) }}</option>
          </select>
        </label>
        <label v-if="selected && !loading" class="positions__vehicle">
          {{ t('savedVehicleSelect') }}
          <select v-model="uid" :disabled="busy" data-position-vehicle>
            <option v-for="vehicle in state?.vehicles" :key="vehicle.uid" :value="vehicle.uid">
              {{ label(vehicle.name) }}{{ vehicle.active ? ` · ${t('savedVehicleActive')}` : '' }} ({{ vehicle.position.x.toFixed(1) }}, {{ vehicle.position.z.toFixed(1) }})
            </option>
          </select>
        </label>
        <button type="button" class="button button--secondary" :disabled="loading || busy" @click="refresh">{{ t('roadCheck') }}</button>
      </div>
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-if="loading" role="status">{{ t('loadingSaveGame') }}</p>
      <p v-else-if="state && !state.vehicles.length">{{ t('savedVehicleNone') }}</p>
      <form v-if="selected && !loading" @submit.prevent="move('teleport')">
        <p v-if="selected.rolled" role="status">{{ t('savedVehicleRolled') }}</p>
        <p>{{ t('savedVehicleTeleportHelp') }}</p>
        <div class="positions__coordinates">
          <label v-for="axis in axes" :key="axis">
            {{ axis === 'y' ? t('savedVehicleY') : axis.toUpperCase() }}
            <input v-model.number="destination[axis]" :data-position-axis="axis" type="number" step="any" required :disabled="busy">
          </label>
        </div>
        <div class="positions__buttons">
          <button type="button" class="button button--secondary" :disabled="busy || !selected.rolled" data-position-right @click="move('right')">
            {{ t('savedVehicleRight') }}
          </button>
          <button class="button button--primary" type="submit" :disabled="busy || !changed" data-position-teleport>{{ t('savedVehicleTeleport') }}</button>
        </div>
      </form>
      <p v-if="backupPath" role="status">{{ t('savedVehicleMoved') }}</p>
      <details v-if="backupPath"><summary>{{ t('savedVehicleBackup') }}</summary><code>{{ backupPath }}</code></details>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { SavedMapVehicles, SavedVehicleAction, SaveGameData, WorldPosition } from '../../shared'

const props = defineProps<{ save: SaveGameData; t: (key: string) => string; label: (value: string) => string }>()
const axes = ['x', 'y', 'z'] as const
const maps = computed(() => props.save.savedVehicleMapIds ?? [])
const mapId = ref(maps.value.includes(props.save.lastPlayedMapId ?? '') ? props.save.lastPlayedMapId! : maps.value[0] ?? '')
const uid = ref('')
const state = ref<SavedMapVehicles>()
const loading = ref(false)
const busy = ref(false)
const error = ref('')
const backupPath = ref('')
const selected = computed(() => state.value?.vehicles.find(vehicle => vehicle.uid === uid.value))
const destination = ref<Record<keyof WorldPosition, number | ''>>({ x: '', y: '', z: '' })
const changed = computed(() => {
  const position = selected.value?.position
  return position && axes.every(axis => typeof destination.value[axis] === 'number')
    && axes.some(axis => destination.value[axis] !== Number(position[axis].toFixed(2)))
})

watch(selected, vehicle => {
  if (!vehicle) return
  const { x, y, z } = vehicle.position
  destination.value = { x: Number(x.toFixed(2)), y: Number(y.toFixed(2)), z: Number(z.toFixed(2)) }
})

let readId = 0
async function refresh() {
  if (!mapId.value) return
  const request = ++readId
  loading.value = true
  error.value = ''
  try {
    const result = await window.roadcraft.readSavedVehicles(props.save.filePath, mapId.value)
    if (request !== readId) return
    state.value = result
    if (!result.vehicles.some(vehicle => vehicle.uid === uid.value)) uid.value = result.vehicles[0]?.uid ?? ''
  } catch (cause) {
    if (request !== readId) return
    state.value = undefined
    error.value = cause instanceof Error ? cause.message : String(cause)
  } finally { if (request === readId) loading.value = false }
}

async function move(kind: SavedVehicleAction['kind']) {
  if (!selected.value || !state.value || busy.value || loading.value) return
  const { x, y, z } = destination.value
  if (kind === 'teleport' && (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number')) return
  const action: SavedVehicleAction = kind === 'right' ? { kind } : { kind, position: { x: Number(x), y: Number(y), z: Number(z) } }
  error.value = ''
  backupPath.value = ''
  busy.value = true
  try {
    const result = await window.roadcraft.moveSavedVehicle({ filePath: props.save.filePath, mapId: mapId.value, uid: uid.value, revision: state.value.revision, action })
    if (!result.ok) { error.value = result.message ?? props.t('gameplayWriteError'); return }
    backupPath.value = result.backupPath ?? ''
    await refresh()
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
  } finally { busy.value = false }
}

watch(mapId, () => { backupPath.value = ''; void refresh() }, { immediate: true })
</script>

<style scoped>
.positions h3 { margin: 0 0 10px; }
.positions p { margin: 0 0 12px; line-height: 1.45; }
.positions__toolbar, .positions__coordinates, .positions__buttons { display: flex; flex-wrap: wrap; align-items: end; gap: 12px; margin-bottom: 16px; }
.positions label { display: flex; flex-direction: column; gap: 6px; max-width: 100%; }
.positions__vehicle { flex: 1 1 240px; min-width: 0; }
.positions select, .positions input { min-height: 36px; border: 1px solid var(--border); border-radius: 8px; padding: 0 10px; background: #142732; color: #e2edf1; }
.positions input { width: 110px; }
.positions [role="alert"] { color: #ffe5b5; }
.positions code { display: block; overflow-wrap: anywhere; }
</style>
