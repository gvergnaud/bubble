// Speed slider 0.5×..5× (docs/editor-design.md §5.4), in headless Chrome (no window) on the mock server.
// Run: node web/mock-server.mjs --port 47699 &  then  node web/editor/test/e2e-speed.mjs <out-dir>
// Hooks: #speedSlider (input range 0..1000, log scale), #speedValue, .sp-pick[data-rate],
// .sp-len ("12.4 s → 2.5 s"), #track[data-chips] (the speed chips drawn on the timeline), #muteTag.
import { spawn } from 'node:child_process'
import { writeFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
const OUT = process.argv[2] || '.'
mkdirSync(OUT, { recursive: true })
const CH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
// Debugging port 0: Chrome picks a free one and writes it in the profile, so the test only ever talks
// to the Chrome it started (a fixed port once reached another app's debugger on this Mac).
const PROFILE = `${OUT}/profile-speed`
rmSync(`${PROFILE}/DevToolsActivePort`, { force: true })
const devPort = () => readFileSync(`${PROFILE}/DevToolsActivePort`, 'utf8').split('\n')[0]
// a private mock port: 47621-47630 may be the real Bubble's editor server
const BASE = process.env.BASE || 'http://127.0.0.1:47699'
const chrome = spawn(CH, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio', '--remote-debugging-port=0',
  `--user-data-dir=${PROFILE}`, '--window-size=1440,900', '--autoplay-policy=no-user-gesture-required', 'about:blank'], { stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let ws, id = 0
const pending = new Map()
async function connect() {
  for (let i = 0; i < 50; i++) {
    try { const list = await (await fetch(`http://127.0.0.1:${devPort()}/json/list`)).json(); const pg = list.find((t) => t.type === 'page'); if (pg) return pg.webSocketDebuggerUrl } catch {}
    await sleep(200)
  }
  throw new Error('no chrome')
}
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })) })
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result.value }
const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...extra })
async function drag(x1, y1, x2, y2, steps = 8) { await mouse('mouseMoved', x1, y1, { button: 'none' }); await mouse('mousePressed', x1, y1); for (let k = 1; k <= steps; k++) await mouse('mouseMoved', x1 + (x2 - x1) * k / steps, y1 + (y2 - y1) * k / steps); await mouse('mouseReleased', x2, y2); await sleep(200) }
async function click(x, y) { await mouse('mouseMoved', x, y, { button: 'none' }); await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y); await sleep(200) }
async function key(k, code, mods = 0, keyCode) { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, modifiers: mods, windowsVirtualKeyCode: keyCode }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, modifiers: mods, windowsVirtualKeyCode: keyCode }); await sleep(150) }
async function shot(name) { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.data, 'base64')) }
const center = (sel) => ev(`(() => { const n = document.querySelector(${JSON.stringify(sel)}); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, l: r.left, w: r.width } })()`)
const results = []
const check = (name, ok, detail = '') => { results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  · ' + detail : ''}`) }
const H = { cookie: 'bubble=dev' }
const project = async () => (await fetch(BASE + '/api/projects/demo', { headers: H })).json()
const value = () => ev(`document.getElementById('speedValue')?.textContent ?? null`)
const chips = () => ev(`document.getElementById('track').dataset.chips || ''`)
// the slider's thumb sits 9 px in from each end (18 px thumb): position p (0..1) → x
const thumbX = (s, p) => s.l + 9 + (s.w - 18) * p
const pos = (r) => Math.log(r / 0.5) / Math.log(10)

async function openSpeed() {
  const b = await ev(`(() => { const b = [...document.querySelectorAll('.float .btn')].find(x => x.textContent.startsWith('Speed')); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  if (!b) throw new Error('no Speed button in the floating bar')
  await click(b.x, b.y)
}

try {
  ws = new WebSocket(await connect())
  await new Promise((r) => ws.addEventListener('open', r))
  ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result) } })
  await send('Page.enable'); await send('Runtime.enable')
  await fetch(BASE + '/mock/reset?transcript=ready&edits=empty', { method: 'POST', headers: H })
  await send('Page.navigate', { url: BASE + '/edit/demo?t=dev' })
  await sleep(2500)
  const words = (await project()).transcript.words

  // 1. select words 20-30, open Speed: slider at 1×, the picks, the length line
  const a = await center('.w[data-i="20"]'), b = await center('.w[data-i="30"]')
  await drag(a.x, a.y, b.x, b.y)
  await openSpeed()
  check('Speed opens a slider', await ev(`!!document.getElementById('speedSlider')`))
  check('it starts at 1× · Normal', (await value()) === '1× · Normal', await value())
  const picks = await ev(`[...document.querySelectorAll('.sp-pick')].map(b => b.textContent).join(' ')`)
  check('the quick picks are 0.5× 1.25× 1.5× 2× 3× 5×', picks === '0.5× 1.25× 1.5× 2× 3× 5×', picks)
  check('the slider has the focus (arrow keys work at once)', await ev(`document.activeElement?.id === 'speedSlider'`))
  await shot('speed-1-open')

  // 2. drag the thumb to the right end: 5×, live, then saved as one segment
  let s = await center('#speedSlider')
  await mouse('mouseMoved', thumbX(s, pos(1)), s.y, { button: 'none' }); await mouse('mousePressed', thumbX(s, pos(1)), s.y)
  for (let k = 1; k <= 8; k++) await mouse('mouseMoved', thumbX(s, pos(1) + (1 - pos(1)) * k / 8) + (k === 8 ? 20 : 0), s.y)
  await sleep(100)
  check('dragging shows the value live: 5×', (await value()) === '5×', await value())
  check('dragging marks the words sped, live', (await ev(`document.querySelectorAll('.w.sped').length`)) >= 10)
  check('the timeline chip says 5×', (await chips()).split(',').includes('5×'), await chips())
  await mouse('mouseReleased', thumbX(s, 1) + 20, s.y)
  await sleep(1300)
  let segs = (await project()).edits.segments
  check('letting go saves one segment at rate 5', segs.length === 1 && segs[0].rate === 5,
    JSON.stringify(segs) + ' · ' + JSON.stringify(await ev(`({ status: document.getElementById('status').textContent, chips: document.getElementById('track').dataset.chips, undo: !document.getElementById('undo').disabled, open: !!document.getElementById('speedSlider') })`)))
  check('it covers the selected words', segs.length === 1 && Math.abs(segs[0].start - words[20].start) < 0.01 && Math.abs(segs[0].end - words[30].end) < 0.01)
  const len = await ev(`document.querySelector('.sp-len').textContent`)
  const [before, after] = len.split('→').map((x) => parseFloat(x))
  check('the length line shows before → after (÷5)', Math.abs(after - before / 5) < 0.11, len)
  check('the text chip says 5×', await ev(`[...document.querySelectorAll('.chip')].some(c => c.textContent === '5×')`))
  await shot('speed-2-five')

  // 3. snapping: near 2× gives exactly 2×; 2.5× stays 2.5×
  s = await center('#speedSlider')
  await drag(thumbX(s, 1), s.y, thumbX(s, pos(2) + 0.015), s.y)
  check('near 2× snaps to 2×', (await value()) === '2×', await value())
  s = await center('#speedSlider')
  await drag(thumbX(s, pos(2)), s.y, thumbX(s, pos(2.5)), s.y)
  check('2.5× stays 2.5× (0.05 steps between snap points)', (await value()) === '2.5×', await value())
  await sleep(1300)
  segs = (await project()).edits.segments
  check('2.5 is saved', segs.length === 1 && segs[0].rate === 2.5, JSON.stringify(segs))

  // 4. keys: → goes to the next snap point, ⇧→ adds 0.05, ← back
  await key('ArrowRight', 'ArrowRight', 0, 39)
  check('→ goes to the next snap point (3×)', (await value()) === '3×', await value())
  await key('ArrowRight', 'ArrowRight', 8, 39)
  check('⇧→ adds 0.05 (3.05×)', (await value()) === '3.05×', await value())
  await key('ArrowLeft', 'ArrowLeft', 0, 37)
  check('← goes back to a snap point (3×)', (await value()) === '3×', await value())

  // 5. Escape closes; ⌘Z undoes one step at a time (3× → 3.05× → 3× → 2.5×…)
  await key('Escape', 'Escape', 0, 27)
  check('Escape closes the popover', await ev(`!document.getElementById('speedSlider')`))
  await key('z', 'KeyZ', 4, 90)
  check('⌘Z undoes the last step (3.05×)', (await chips()).split(',').includes('3.05×'), await chips())
  await key('z', 'KeyZ', 4, 90); await key('z', 'KeyZ', 4, 90)
  check('two more ⌘Z: back to 2.5×', (await chips()).split(',').includes('2.5×'), await chips())

  // 6. a quick pick: one click sets it and closes
  await key('z', 'KeyZ', 4 | 8, 90) // redo to 3×, then pick 1.5× (the selection is still there)
  await openSpeed()
  const p15 = await center('.sp-pick[data-rate="1.5"]')
  await click(p15.x, p15.y)
  check('a pick closes the popover', await ev(`!document.getElementById('speedSlider')`))
  await sleep(1300)
  segs = (await project()).edits.segments
  check('the pick is saved (1.5)', segs.length === 1 && segs[0].rate === 1.5, JSON.stringify(segs))

  // 7. the preview plays a 5× part at 5× with sound in Chrome (no mute tag)
  await openSpeed()
  s = await center('#speedSlider')
  await drag(thumbX(s, pos(1.5)), s.y, thumbX(s, 1) + 20, s.y)
  await key('Escape', 'Escape', 0, 27)
  await ev(`(() => { const v = document.getElementById('video'); v.currentTime = ${words[22].start}; return v.play().then(() => 1) })()`)
  await sleep(400)
  const play = await ev(`({ rate: document.getElementById('video').playbackRate, muted: document.getElementById('video').muted, tag: !document.getElementById('muteTag').hidden })`)
  check('the preview plays the 5× part at 5×', play.rate === 5, JSON.stringify(play))
  check('Chrome: no mute tag (sound up to 16×)', !play.tag)
  await ev(`document.getElementById('video').pause()`)

  // 8. Firefox (its UA): no sound above 4× in its preview, the page says so
  await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.0; rv:140.0) Gecko/20100101 Firefox/140.0' })
  await send('Page.reload'); await sleep(2500)
  await ev(`(() => { const v = document.getElementById('video'); v.currentTime = ${words[22].start}; return v.play().then(() => 1) })()`)
  await sleep(400)
  const ff = await ev(`({ rate: document.getElementById('video').playbackRate, tag: document.getElementById('muteTag').hidden ? null : document.getElementById('muteTag').textContent })`)
  check('Firefox: the mute tag shows while the 5× part plays', /No sound above 4×/.test(ff.tag || ''), JSON.stringify(ff))
  await shot('speed-3-firefox-tag')
  await ev(`document.getElementById('video').pause()`)
  await sleep(100)
  check('Firefox: the tag goes when paused', await ev(`document.getElementById('muteTag').hidden`))
  // playback scrolled the transcript: measure the words again
  await ev(`document.querySelector('.w[data-i="20"]').scrollIntoView({ block: 'center' })`)
  const a2 = await center('.w[data-i="20"]'), b2 = await center('.w[data-i="30"]')
  await drag(a2.x, a2.y, b2.x, b2.y)
  await openSpeed()
  check('Firefox: the popover warns at 5×', await ev(`!document.querySelector('.sp-hint').hidden`))
  s = await center('#speedSlider')
  await drag(thumbX(s, 1), s.y, thumbX(s, pos(3)), s.y)
  check('Firefox: no warning at 3×', await ev(`document.querySelector('.sp-hint').hidden`))
  await shot('speed-4-firefox-3x')
} catch (e) { results.push('ERROR ' + e.message) }
writeFileSync(`${OUT}/e2e-speed.txt`, results.join('\n') + '\n')
console.log(results.join('\n'))
ws?.close(); chrome.kill()
process.exit(0)
