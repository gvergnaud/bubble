// Hover preview, both ways (docs/editor-design.md §5b), in headless Chrome (no window) on the mock server.
// Run: node web/mock-server.mjs --port 47699 &  then  node web/editor/test/e2e-hover.mjs <out-dir>
// The fixture's edits: a cut 16.913-19.76, 1.5× on 43.05-52.067.
import { spawn } from 'node:child_process'
import { writeFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
const OUT = process.argv[2] || '.'
mkdirSync(OUT, { recursive: true })
const CH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
// Debugging port 0: Chrome picks a free one and writes it in the profile, so the test only ever talks
// to the Chrome it started (a fixed port once reached another app's debugger on this Mac).
const PROFILE = `${OUT}/profile-hover`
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
const move = (x, y) => mouse('mouseMoved', x, y, { button: 'none' })
async function shot(name) { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.data, 'base64')) }
const results = []
const check = (name, ok, detail = '') => { results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  · ' + detail : ''}`) }
const stage = () => ev(`(() => { const s = document.getElementById('stage'); const tag = document.getElementById('peekTag');
  return { peeking: s.classList.contains('peeking'), onCut: s.classList.contains('on-cut'), hoverT: s.dataset.hoverT == null ? null : Number(s.dataset.hoverT),
    peekT: s.dataset.peekT == null ? null : Number(s.dataset.peekT), tag: tag.hidden ? null : tag.textContent,
    playhead: document.getElementById('video').currentTime, paused: document.getElementById('video').paused,
    peekWord: [...document.querySelectorAll('.w.peek')].map(w => Number(w.dataset.i)) } })()`)
/** waits until the preview shows the frame at the hovered time */
async function settled(ms = 4000) {
  let s
  for (let i = 0; i < ms / 50; i++) { s = await stage(); if (s.peeking && s.hoverT != null && Math.abs(s.peekT - s.hoverT) < 0.05) return s; await sleep(50) }
  return s
}

try {
  ws = new WebSocket(await connect())
  await new Promise((r) => ws.addEventListener('open', r))
  ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result) } })
  await send('Page.enable'); await send('Runtime.enable')
  await fetch(BASE + '/mock/reset?transcript=ready&edits=fixture', { method: 'POST', headers: { cookie: 'bubble=dev' } })
  await send('Page.navigate', { url: BASE + '/edit/demo?t=dev' })
  await sleep(2500)
  const words = await ev(`fetch('/api/projects/demo').then(r => r.json()).then(p => p.transcript.words.map(w => [w.start, w.end]))`)
  const wordAt = (t) => words.findIndex(([a, b]) => t >= a && t < b)
  await ev(`(() => { const v = document.getElementById('video'); v.currentTime = 5; return new Promise(r => v.addEventListener('seeked', () => r(1), { once: true })) })()`)
  const tr = await ev(`(() => { const r = document.getElementById('track').getBoundingClientRect(); return { l: r.left, w: r.width, y: r.top + r.height * 0.7, top: r.top } })()`)
  const dur = 68.638
  const xAt = (t) => tr.l + tr.w * t / dur

  // 1. hovering the timeline shows that frame; the playhead stays
  await move(xAt(30), tr.y)
  let s = await settled()
  check('timeline hover: the player shows the hovered frame', s.peeking && Math.abs(s.peekT - 30) < 0.1, JSON.stringify(s))
  check('timeline hover: the playhead stays where it was', Math.abs(s.playhead - 5) < 0.01, `playhead ${s.playhead}`)
  const w30 = wordAt(s.hoverT)
  check('timeline hover: the word at that time is ringed', w30 < 0 ? s.peekWord.length === 0 : s.peekWord.length === 1 && s.peekWord[0] === w30, `want ${w30}, got ${s.peekWord}`)
  check('timeline hover: the tag shows the edited time', /^\d+:\d\d$/.test(s.tag || ''), s.tag)
  await shot('hover-1-timeline')

  // 2. a word far down the transcript scrolls into view only when it's out of view
  await ev(`document.getElementById('transcript').scrollTop = 0`)
  const before = await ev(`document.getElementById('transcript').scrollTop`)
  await move(xAt(2), tr.y); await sleep(100)
  const still = await ev(`document.getElementById('transcript').scrollTop`)
  check('a word already in view does not scroll', still === before, `${before} -> ${still}`)
  await move(xAt((words.at(-1)[0] + words.at(-1)[1]) / 2), tr.y); await sleep(150)
  const inView = await ev(`(() => { const w = document.querySelector('.w.peek'); if (!w) return 'no word'; const b = document.getElementById('transcript').getBoundingClientRect(), r = w.getBoundingClientRect(); return r.top >= b.top && r.bottom <= b.bottom })()`)
  check('a word out of view scrolls into view', inView === true, String(inView))

  // 3. leaving restores the real frame
  await move(xAt(30), tr.top - 60); await sleep(100)
  s = await stage()
  check('leaving hides the preview', !s.peeking && s.tag == null && s.hoverT == null, JSON.stringify(s))
  check('leaving: no word ringed', s.peekWord.length === 0)
  check('leaving: the playhead never moved', Math.abs(s.playhead - 5) < 0.01)

  // 4. dragging a selection: the player follows the moving edge, live
  await move(xAt(30), tr.y); await mouse('mousePressed', xAt(30), tr.y)
  for (let k = 1; k <= 6; k++) await mouse('mouseMoved', xAt(30 + k), tr.y)
  s = await settled()
  check('drag: the preview follows the moving edge (36 s)', s.peeking && Math.abs(s.peekT - 36) < 0.15, JSON.stringify(s))
  await shot('hover-2-drag-edge')
  for (let k = 1; k <= 4; k++) await mouse('mouseMoved', xAt(36 + k), tr.y)
  s = await settled()
  check('drag: and keeps following it (40 s)', Math.abs(s.peekT - 40) < 0.15, `peekT ${s.peekT}`)
  await mouse('mouseReleased', xAt(40), tr.y); await sleep(150)
  check('drag: the words under the selection are selected', (await ev(`document.querySelectorAll('.w.sel').length`)) >= 5)
  check('drag: the playhead never moved', Math.abs((await stage()).playhead - 5) < 0.01)

  // 5. dragging an edge of the selection follows that edge
  await mouse('mouseMoved', xAt(40), tr.y, { button: 'none' }); await mouse('mousePressed', xAt(40), tr.y)
  for (let k = 1; k <= 4; k++) await mouse('mouseMoved', xAt(40 + k * 0.5), tr.y)
  s = await settled()
  check('edge drag: the preview shows the edge (42 s)', Math.abs(s.peekT - 42) < 0.15, `peekT ${s.peekT}`)
  await mouse('mouseReleased', xAt(42), tr.y); await sleep(150)
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })

  // 6. cut and sped parts show the source frame and say so
  await move(xAt(18.3), tr.y)
  s = await settled()
  check('over a cut: the deleted frame shows, marked Deleted', s.peeking && s.onCut && /Deleted/.test(s.tag || ''), JSON.stringify(s))
  await shot('hover-3-deleted')
  await move(xAt(47), tr.y)
  s = await settled()
  check('over a sped part: the tag says 1.5×', s.peeking && !s.onCut && /1\.5×/.test(s.tag || ''), s.tag)
  await shot('hover-4-sped')

  // 7. hovering a word: the player shows it, the timeline marks it
  await move(xAt(30), tr.top - 60); await sleep(50)
  await ev(`document.querySelector('.w[data-i="60"]').scrollIntoView({ block: 'center' })`)
  const r60 = await ev(`(() => { const r = document.querySelector('.w[data-i="60"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  await move(r60.x, r60.y)
  s = await settled()
  check('word hover: the player shows the word\'s frame', s.peeking && Math.abs(s.peekT - words[60][0]) < 0.1, `peekT ${s.peekT} word ${words[60][0]}`)
  check('word hover: the timeline marks the word\'s time', Math.abs(s.hoverT - words[60][0]) < 0.02)
  check('word hover: the playhead stays', Math.abs(s.playhead - 5) < 0.01)
  await shot('hover-5-word')

  // 8. dragging over words: the player follows the word under the mouse
  const r66 = await ev(`(() => { const r = document.querySelector('.w[data-i="66"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  await mouse('mousePressed', r60.x, r60.y)
  for (let k = 1; k <= 6; k++) await mouse('mouseMoved', r60.x + (r66.x - r60.x) * k / 6, r60.y + (r66.y - r60.y) * k / 6)
  s = await settled()
  check('word drag: the player follows the focus word', Math.abs(s.peekT - words[66][0]) < 0.1, `peekT ${s.peekT} word ${words[66][0]}`)
  await mouse('mouseReleased', r66.x, r66.y); await sleep(100)
  await move(r66.x + 2000, 10); await sleep(100)
  s = await stage()
  check('leaving the text hides the preview', !s.peeking && s.hoverT == null)

  // 9. playback is unaffected: hover while playing
  await ev(`document.getElementById('video').play().then(() => 1)`)
  await sleep(300)
  await move(xAt(60), tr.y)
  const t0 = (await stage()).playhead
  await sleep(700)
  s = await stage()
  check('hover while playing: playback goes on', !s.paused && s.playhead > t0 + 0.3, `${t0} -> ${s.playhead}`)
  check('hover while playing: the preview shows the hovered frame', s.peeking && Math.abs(s.peekT - 60) < 0.15, `peekT ${s.peekT}`)
  await move(xAt(10), tr.top - 60); await sleep(100) // over the player, not the transcript
  s = await stage()
  check('hover while playing: leaving shows the playing video again', !s.peeking && !s.paused, JSON.stringify(s))
  await ev(`document.getElementById('video').pause()`)

  // 10. seeks never queue: 60 fast moves, at most one seek in flight, it lands on the last time
  await ev(`(() => { const p = document.getElementById('peekVideo'); window.__seeks = 0; window.__inflight = 0; window.__maxInflight = 0;
    p.addEventListener('seeking', () => { window.__seeks++; window.__inflight++; window.__maxInflight = Math.max(window.__maxInflight, window.__inflight) });
    p.addEventListener('seeked', () => { window.__inflight-- }); return 1 })()`)
  for (let k = 0; k < 60; k++) await move(xAt(1 + k), tr.y)
  s = await settled()
  const seeks = await ev(`({ n: window.__seeks, max: window.__maxInflight })`)
  check('fast hover: one seek in flight at most', seeks.max <= 1, JSON.stringify(seeks))
  check('fast hover: lands on the last hovered time', Math.abs(s.peekT - 60) < 0.15, `peekT ${s.peekT}`)
} catch (e) { results.push('ERROR ' + e.message) }
writeFileSync(`${OUT}/e2e-hover.txt`, results.join('\n') + '\n')
console.log(results.join('\n'))
ws?.close(); chrome.kill()
process.exit(0)
