<template>
  <dialog ref="panel" class="gameplay-dialog" :aria-label="t('gameplayTitle')" @cancel.prevent="close">
    <form @submit.prevent="apply">
      <header>
        <h2>{{ t('gameplayTitle') }}</h2>
        <button type="button" class="icon-button" :disabled="busy" :aria-label="t('roadClose')" @click="close">×</button>
      </header>
      <div class="gameplay-dialog__body">
        <p>{{ t('gameplayHelp') }}</p>
        <p v-if="error || state?.message" class="gameplay-error" role="alert">{{ error || state?.message }}</p>
        <p v-if="loading" role="status">{{ t('roadStatus_loading') }}</p>
        <fieldset v-else-if="draft" :disabled="busy">
          <label class="gameplay-option">
            <span><strong>{{ t('quarryRadius') }}</strong><small>{{ t('quarryRadiusHelp') }}</small></span>
            <span class="gameplay-radius">
              <input v-model.number="radius" type="number" :min="(state?.originalQuarryRadius ?? 0) + 1" max="10000" step="1"
                :placeholder="String(state?.originalQuarryRadius ?? '')" :aria-label="t('quarryRadius')" data-gameplay-radius> m
            </span>
          </label>
          <label class="gameplay-option">
            <span><strong>{{ t('freeRecoveryTokens') }}</strong><small>{{ t('freeRecoveryTokensHelp') }}</small></span>
            <input v-model="draft.freeRecoveryTokens" type="checkbox" data-gameplay-recovery>
          </label>
          <label class="gameplay-option">
            <span><strong>{{ t('engineWhileRolled') }}</strong><small>{{ t('engineWhileRolledHelp') }}</small></span>
            <input v-model="draft.engineWhileRolled" type="checkbox" data-gameplay-engine>
          </label>
        </fieldset>
        <p v-if="saved" role="status">{{ t('gameplaySaved') }}</p>
        <details v-if="state?.backupPath"><summary>{{ t('roadBackup') }}</summary><code>{{ state.backupPath }}</code></details>
        <button type="button" class="button button--secondary" :disabled="busy" @click="close(); emit('positions')">
          {{ t('savedVehiclePositions') }}
        </button>
      </div>
      <footer>
        <button type="submit" class="button button--primary" :disabled="busy || loading || !dirty" data-gameplay-apply>{{ busy ? t('saving') : t('save') }}</button>
        <button type="button" class="button button--secondary" :disabled="busy || loading || !draft" @click="resetDraft">{{ t('gameplayDefaults') }}</button>
      </footer>
    </form>
  </dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { GameplayModes, GameplayStatus } from '../../shared'

const props = defineProps<{ open: boolean; t: (key: string) => string }>()
const emit = defineEmits<{ 'update:open': [open: boolean]; busy: [value: boolean]; positions: [] }>()
const panel = ref<HTMLDialogElement>()
const state = ref<GameplayStatus>()
const draft = ref<GameplayModes>()
const radius = ref<number | ''>('')
const loading = ref(false)
const busy = ref(false)
const saved = ref(false)
const error = ref('')
const dirty = computed(() => !!draft.value && (
  (radius.value === '' ? null : radius.value) !== state.value?.modes?.quarryRadius
  || draft.value.freeRecoveryTokens !== state.value?.modes?.freeRecoveryTokens
  || draft.value.engineWhileRolled !== state.value?.modes?.engineWhileRolled
))

async function refresh() {
  loading.value = true
  try {
    const result = await window.roadcraft.getGameplayStatus()
    state.value = result
    draft.value = result.modes && { ...result.modes }
    radius.value = result.modes?.quarryRadius ?? ''
  } catch (cause) {
    state.value = undefined
    draft.value = undefined
    error.value = String(cause)
  } finally { loading.value = false }
}

async function apply() {
  if (!draft.value || !dirty.value || busy.value) return
  busy.value = true
  emit('busy', true)
  error.value = ''
  saved.value = false
  try {
    const result = await window.roadcraft.setGameplayModes({ ...draft.value, quarryRadius: radius.value === '' ? null : radius.value })
    if (!result.ok) { error.value = result.message ?? props.t('gameplayWriteError'); return }
    await refresh()
    saved.value = Boolean(state.value?.modes)
  } catch (cause) {
    error.value = String(cause)
  } finally {
    busy.value = false
    emit('busy', false)
  }
}

function resetDraft() {
  radius.value = ''
  draft.value = { quarryRadius: null, freeRecoveryTokens: false, engineWhileRolled: false }
  saved.value = false
}

function close() { if (!busy.value) emit('update:open', false) }

watch(() => props.open, async open => {
  if (open) {
    error.value = ''
    saved.value = false
    panel.value?.showModal()
    await refresh()
  } else panel.value?.close()
})
</script>

<style scoped>
.gameplay-dialog { width: min(620px, calc(100vw - 32px)); max-height: calc(100dvh - 32px); padding: 0; border: 1px solid #49626c; border-radius: 20px; background: #122530; color: #dbe9ed; }
.gameplay-dialog[open] { display: flex; }
.gameplay-dialog::backdrop { background: #070e1ac9; backdrop-filter: blur(5px); }
form { display: flex; flex-direction: column; min-height: 0; width: 100%; }
header, footer { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; padding: 16px 24px; }
header { justify-content: space-between; background: #101c2e; }
h2 { margin: 0; }
.gameplay-dialog__body { padding: 16px 24px; overflow: auto; }
fieldset { border: 0; margin: 0 0 16px; padding: 0; }
.gameplay-option { display: flex; justify-content: space-between; align-items: center; gap: 14px; padding: 12px 0; border-top: 1px solid #49626c; }
.gameplay-option small { display: block; margin-top: 4px; line-height: 1.45; }
.gameplay-radius { display: flex; gap: 6px; align-items: center; }
.gameplay-radius input { width: 86px; padding: 6px 8px; border: 1px solid #49626c; border-radius: 6px; background: #142732; color: #e2edf1; }
.gameplay-error { color: #ffe5b5; }
details { margin-bottom: 16px; }
code { display: block; overflow-wrap: anywhere; }
footer { border-top: 1px solid #49626c; }
</style>
