import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Read-only against the real catalogue: never activate or restore a game mode. */
export async function testInfiniteSandUI({ evaluate, call, wait, output }) {
  const before = await evaluate('window.roadcraft.getInfiniteSandStatus()')
  assert.equal(before.compatibleCount, 8)
  assert(['standard', 'enabled', 'partial', 'conflict'].includes(before.status))
  await evaluate('document.querySelector("[data-sand-menu]").focus(); document.querySelector("[data-sand-menu]").click()')
  await wait('document.querySelector(".sand-dialog")?.open && !!document.querySelector("[data-sand-status] span")')
  assert.match(await evaluate('document.querySelector(".sand-dialog h2").textContent'), /Arena infinita|Infinite sand/)
  assert(!await evaluate('/\\b(?:pendiente|pending|experimental)\\b/i.test(document.querySelector(".sand-dialog").textContent)'))
  assert.match(await evaluate('document.querySelector("[data-sand-status] span").textContent'), new RegExp(`${before.enabledCount} / ${before.compatibleCount}`))
  if (before.status === 'enabled') assert.equal(await evaluate('document.querySelector("[data-sand-restore]").disabled'), false)
  if (before.status === 'standard') assert.equal(await evaluate('document.querySelector("[data-sand-enable]").disabled'), false)
  const layouts = []
  for (const [width, height] of [[600, 520], [960, 620], [1366, 768]]) {
    await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await evaluate('document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))')
    const bounds = await evaluate('(() => { const d=document.querySelector(".sand-dialog"),r=d.getBoundingClientRect(),f=d.querySelector("footer").getBoundingClientRect(); return {width:innerWidth,left:r.left,right:r.right,top:r.top,bottom:r.bottom,footer:f.bottom,overflow:d.scrollWidth>d.clientWidth+2,pageOverflow:document.documentElement.scrollWidth>innerWidth+2}; })()')
    assert(bounds.left >= 0 && bounds.right <= width && bounds.top >= 0 && bounds.bottom <= height)
    assert(bounds.footer <= height); assert.equal(bounds.overflow, false); assert.equal(bounds.pageOverflow, false)
    const shot = await call('Page.captureScreenshot', { format: 'png' })
    await writeFile(join(output, `infinite-sand-panel-${width}.png`), Buffer.from(shot.data, 'base64'))
    layouts.push(bounds)
  }
  async function escape() {
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  }
  await escape(); await wait('!document.querySelector(".sand-dialog").open')
  assert(await evaluate('document.activeElement?.hasAttribute("data-sand-menu")'), 'Focus must return to the global opener')
  const scan = await evaluate('window.roadcraft.scan()')
  const truck = scan.entries.find(e => e.internalName === 'auto_aramatsu_bowhead_heavy_dumptruck_new')
  assert(truck)
  await evaluate('document.querySelector("[data-view=truck]").click()')
  assert(await evaluate(`(() => { const c=[...document.querySelectorAll('.content-card')].find(c=>c.textContent.includes(${JSON.stringify(truck.relativePath)})); c?.click(); return !!c; })()`))
  await wait('!!document.querySelector(".parameter-tabs")')
  await evaluate('[...document.querySelectorAll(".parameter-tabs button")].find(b=>/Equipo de trabajo|Work equipment/.test(b.textContent)).click()')
  assert.equal(await evaluate('document.querySelectorAll("[data-parameter-id=infiniteSand]").length'), 0, 'The fleet switch must not remain as an individual vehicle checkbox')
  assert(await evaluate('!!document.querySelector("[data-sand-vehicle-link]")'))
  const draft = await evaluate('(() => { const n=document.querySelector("[data-parameter-id=sandCapacity] input"); n.value=String(Number(n.value)+.1); n.dispatchEvent(new Event("input",{bubbles:true})); return n.value; })()')
  await evaluate('document.querySelector("[data-sand-vehicle-link]").click()')
  await wait('document.querySelector(".sand-dialog").open')
  await escape(); await wait('!document.querySelector(".sand-dialog").open')
  assert.equal(await evaluate('document.querySelector("[data-parameter-id=sandCapacity] input").value'), draft)
  await evaluate('document.querySelector("[data-sand-menu]").click()')
  await wait('document.querySelector(".sand-dialog").open')
  await evaluate('document.querySelector("[data-sand-roads]").click()')
  await wait('document.querySelector(".road-dialog:not(.sand-dialog)").open && !document.querySelector(".sand-dialog").open')
  await escape()
  const after = await evaluate('window.roadcraft.getInfiniteSandStatus()')
  assert.deepEqual(after, before, 'Opening either panel must not modify the game')
  const result = { status: before.status, compatible: before.compatibleCount, enabled: before.enabledCount, layouts, vehicleLink: true, draftsPreserved: true, activationNotInvoked: true }
  await writeFile(join(output, 'infinite-sand-results.json'), JSON.stringify(result, null, 2))
  return result
}
