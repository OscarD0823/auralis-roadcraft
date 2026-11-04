<template>
  <dialog ref="panel" class="road-dialog sand-dialog" @cancel="cancel" @click="backdrop">
    <header>
      <div><small>{{ t('sandModeLabel') }}</small><h2>{{ t('infiniteSandTitle') }}</h2></div>
      <button class="icon-button" :disabled="busy" :aria-label="t('roadClose')" @click="close">×</button>
    </header>
    <div class="road-dialog__body">
      <p v-if="errorMessage" class="road-warning" role="alert" data-sand-error>{{ errorMessage }}</p>
      <p>{{ t('sandModeHelp') }}</p>
      <div class="road-status" :class="{ 'road-status--enabled': state?.status === 'enabled' }" role="status" data-sand-status>
        <strong>{{ busy ? t('saving') : t(`sandStatus_${state?.status ?? 'loading'}`) }}</strong>
        <span v-if="state?.compatibleCount">{{ state.enabledCount }} / {{ state.compatibleCount }} {{ t('sandModeCount') }}</span>
      </div>
      <p v-if="state?.message" class="road-warning">{{ state.message }}</p>
      <section><strong>{{ t('sandModeUseTitle') }}</strong><p>{{ t('sandModeUse') }}</p></section>
      <section><strong>{{ t('sandModeRestoreTitle') }}</strong><p>{{ t('sandModeRestoreHelp') }}</p></section>
      <section class="road-warning"><p>{{ t('sandModeRoadsHelp') }}</p><button class="button button--secondary" :disabled="busy" data-sand-roads @click="emit('roads')">{{ t('freeRoads') }}</button></section>
      <details v-if="state?.backupPath"><summary>{{ t('roadBackup') }}</summary><code>{{ state.backupPath }}</code></details>
    </div>
    <footer>
      <button v-if="state?.status !== 'enabled'" class="button button--primary" :disabled="busy || !['standard', 'partial'].includes(state?.status ?? '')" data-sand-enable @click="change(true)">{{ t('sandModeEnable') }}</button>
      <button v-if="state && state.enabledCount > 0" class="button button--secondary" :disabled="busy || !['enabled', 'partial'].includes(state.status)" data-sand-restore @click="change(false)">{{ t('sandModeDisable') }}</button>
      <button class="button button--secondary" :disabled="busy" @click="refresh">↻ {{ t('roadCheck') }}</button>
    </footer>
  </dialog>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import type { InfiniteSandStatus } from '../../shared'
const props = defineProps<{ open: boolean; t: (key: string) => string; checkedAt?: number }>()
const emit = defineEmits<{ 'update:open': [value: boolean]; status: [value: InfiniteSandStatus]; busy: [value: boolean]; changed: []; roads: [] }>()
const panel = ref<HTMLDialogElement>()
const state = ref<InfiniteSandStatus>()
const busy = ref(false)
const errorMessage = ref('')
let request = 0
function showFailure(error: unknown) {
  errorMessage.value = error instanceof Error ? error.message : String(error)
  panel.value?.querySelector('.road-dialog__body')?.scrollTo({ top: 0 })
}
async function refresh() {
  const current = ++request
  try {
    const result = await window.roadcraft.getInfiniteSandStatus()
    if (current !== request) return
    state.value = result; emit('status', result)
  } catch (error) { showFailure(error) }
}
async function change(enabled: boolean) {
  busy.value = true; emit('busy', true); errorMessage.value = ''
  try {
    const result = await window.roadcraft.setInfiniteSandForAll(enabled)
    if (!result.ok) showFailure(new Error(result.message))
    else emit('changed')
  } catch (error) { showFailure(error) }
  finally { await refresh(); busy.value = false; emit('busy', false) }
}
function close() { if (!busy.value) emit('update:open', false) }
function cancel(event: Event) { event.preventDefault(); close() }
function backdrop(event: MouseEvent) {
  if (event.target !== panel.value) return
  const rect = panel.value.getBoundingClientRect()
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close()
}
watch(() => props.open, open => {
  if (open) { errorMessage.value = ''; panel.value?.showModal(); void refresh() }
  else panel.value?.close()
})
watch(() => props.checkedAt, refresh)
</script>

<style scoped>
.sand-dialog { width: min(620px, calc(100vw - 32px)); max-height: calc(100dvh - 32px); padding: 0; border: 1px solid #49626c; border-radius: 20px; background: #122530; color: #dbe9ed; box-shadow: 0 24px 90px #0006; }
.sand-dialog[open] { display: flex; flex-direction: column; overflow: hidden; }
.sand-dialog::backdrop { background: #070e1ac9; backdrop-filter: blur(5px); }
header { display: flex; flex-shrink: 0; align-items: center; justify-content: space-between; gap: 16px; padding: 22px 24px; background: #101c2e; color: white; }
header small { color: #ffb875; font-weight: 750; letter-spacing: .1em; }
h2 { margin: 6px 0 0; font-size: 26px; }
.road-dialog__body { padding: 20px 24px; line-height: 1.6; min-height: 0; overflow-y: auto; }
p { margin: 8px 0 18px; }
.road-status { border: 1px solid #527080; border-radius: 10px; padding: 10px 14px; margin-bottom: 16px; }
.road-status span { display: block; margin-top: 6px; }
.road-status--enabled { background: #143a2a; color: #bcebd5; }
.road-warning { background: #3b3020; color: #ffe5b5; border: 1px solid #947044; border-radius: 12px; padding: 14px; }
.road-warning p { margin-bottom: 12px; }
section { margin: 16px 0; }
code { display: block; overflow-wrap: anywhere; font-size: 12px; margin-top: 8px; }
footer { display: flex; flex-shrink: 0; flex-wrap: wrap; gap: 10px; padding: 16px 24px; border-top: 1px solid #49626c; }
button { white-space: normal; }
</style>
