// Shared helpers: starts a packaged Orca on its own profile and talks to it like a user (CDP input) and like the CLI.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import net from 'node:net'
import { spawn, execFileSync } from 'node:child_process'
export const mac = process.platform === 'darwin'
export const ROOT = process.env.TRIAL_ROOT, APP = process.env.TRIAL_APP, OUT = process.env.TRIAL_OUT
export const RES = mac ? `${APP}/Contents/Resources` : `${APP}/resources`
export const EXE = mac ? `${APP}/Contents/MacOS/Orca` : `${APP}/orca-ide`, CLI = mac ? `${RES}/bin/orca` : `${RES}/bin/orca-ide`
export const HOME = `${ROOT}/home`, DATA = `${ROOT}/data`
fs.mkdirSync(OUT, { recursive: true }); fs.mkdirSync(HOME, { recursive: true }); fs.mkdirSync(DATA, { recursive: true, mode: 0o700 })
const t0 = Date.now()
export const sleep = ms => new Promise(r => setTimeout(r, ms))
export const say = (...a) => { const l = `[${((Date.now() - t0) / 1000).toFixed(1)}s] ${a.join(' ')}`; console.log(l); fs.appendFileSync(`${OUT}/driver.log`, l + '\n') }
// Nothing of the caller's Orca session may leak in.
export const env = { HOME, PATH: ROOT + '/bin:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin', SHELL: mac ? '/bin/zsh' : '/bin/bash', USER: os.userInfo().username, LOGNAME: os.userInfo().username, LANG: 'en_US.UTF-8', TMPDIR: process.env.TMPDIR ?? '/tmp', ORCA_BACKGROUND_LAUNCH: '1', ORCA_USER_DATA_PATH: DATA, ...(mac ? {} : { DISPLAY: process.env.DISPLAY, WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY ?? '', XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR }) }
export const alive = p => { try { process.kill(p, 0); return true } catch (e) { return e.code === 'EPERM' } }
export async function waitFor(f, label, ms = 30000, step = 250) { const e = Date.now() + ms; let last; while (Date.now() < e) { try { const v = await f(); if (v) return v } catch (x) { last = x } await sleep(step) } throw new Error(`timeout: ${label}${last ? ` (${last.message.slice(0, 300)})` : ''}`) }
export function cli(args, { data = DATA, ms = 90000, raw } = {}) {
  return new Promise(r => { const p = spawn(CLI, raw ? args : [...args, '--json'], { env: { ...env, ORCA_USER_DATA_PATH: data }, cwd: HOME }); let out = '', err = ''; const t = setTimeout(() => p.kill('SIGKILL'), ms); p.stdout.on('data', d => out += d); p.stderr.on('data', d => err += d); p.on('close', code => { clearTimeout(t); let j; try { j = JSON.parse(out) } catch {} r({ code, out, err, ok: j?.ok === true, result: j?.result, error: j?.error, j }) }) })
}
export async function must(args, o) { const r = await cli(args, o); if (r.code !== 0 || (!o?.raw && !r.ok)) throw new Error(`orca ${args.join(' ')} -> ${r.code} ${r.out.slice(0, 600)} ${r.err.slice(0, 400)}`); return r.result ?? r.out }
// Raw runtime call over the same local socket the CLI uses.
export function rpc(method, params = {}, { data = DATA, ms = 20000 } = {}) {
  const meta = JSON.parse(fs.readFileSync(`${data}/orca-runtime.json`)); const ep = (meta.transports ?? [meta.transport]).find(t => t?.kind === 'unix')?.endpoint
  return new Promise(res => { const s = net.connect(ep); let b = ''; const done = v => { clearTimeout(t); s.destroy(); res(v) }; const t = setTimeout(() => done({ timeout: true }), ms); s.on('error', e => done({ ok: false, error: { code: 'socket', message: e.message } })); s.on('close', () => done({ ok: false, error: { code: 'closed' } })); s.on('connect', () => s.write(JSON.stringify({ id: 'x', authToken: meta.authToken, method, params }) + '\n')); s.on('data', d => { b += d; let i; while ((i = b.indexOf('\n')) >= 0) { const l = b.slice(0, i); b = b.slice(i + 1); try { const m = JSON.parse(l); if (m.id === 'x') return done(m) } catch {} } }) })
}
let ws, id = 0; const pend = new Map(); export const rendererLog = []
export const cmd = (method, params = {}) => new Promise((r, j) => { const i = ++id; pend.set(i, m => m.error ? j(new Error(JSON.stringify(m.error))) : r(m.result)); ws.send(JSON.stringify({ id: i, method, params })); setTimeout(() => { if (pend.delete(i)) j(new Error('cdp timeout ' + method)) }, 30000) })
export async function ev(expression) { const m = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }); if (m.exceptionDetails) throw new Error(JSON.stringify(m.exceptionDetails.exception?.description ?? m.exceptionDetails).slice(0, 500)); return m.result?.value }
function connect(url) { return new Promise((r, j) => { const s = new WebSocket(url); s.onopen = () => r(s); s.onerror = () => j(new Error('ws')); s.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { pend.get(m.id)?.(m); pend.delete(m.id) } else if (m.method === 'Runtime.exceptionThrown') rendererLog.push('exception ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text)); else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) rendererLog.push(m.params.type + ' ' + m.params.args.map(a => a.value ?? a.description ?? '').join(' ')) } }) }
let port = Number(process.env.TRIAL_PORT ?? 9433)
export async function launch(tag) {
  port++; const log = fs.openSync(`${OUT}/app-${tag}.log`, 'a')
  const child = spawn(EXE, [`--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1', `--user-data-dir=${DATA}`, ...(mac ? [] : ['--no-sandbox']), '--password-store=basic', '--use-mock-keychain', '--window-size=1400,900'], { stdio: ['ignore', log, log], detached: true, env, cwd: HOME }); child.unref()
  let exit; child.on('exit', (c, s) => { exit = `${c}/${s}` })
  const start = Date.now()
  await waitFor(async () => { if (exit) return true; for (const t of await (await fetch(`http://127.0.0.1:${port}/json`)).json()) { if (t.type !== 'page') continue; ws = await connect(t.webSocketDebuggerUrl); if (await ev('typeof window.api?.settings?.get') === 'function') return true; ws.close() } }, 'main window', 180000)
  if (exit) throw new Error('app exited at launch ' + exit)
  await cmd('Runtime.enable'); await cmd('Page.enable'); await cmd('Emulation.setFocusEmulationEnabled', { enabled: true })
  await cmd('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false })
  const pid = await waitFor(() => { const p = JSON.parse(fs.readFileSync(`${DATA}/orca-runtime.json`)).pid; return alive(p) && p }, 'runtime pid', 90000)
  await waitFor(async () => (await cli(['status'])).result?.runtime?.reachable, 'cli status', 60000)
  say(`launched ${tag}: pid ${pid}, ready after ${Date.now() - start} ms`); return pid
}
export async function shot(name) { try { const r = await cmd('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.data, 'base64')) } catch (e) { say('screenshot failed', name, e.message) } }
const MOD = mac ? 4 : 2
const K = { Enter: ['Enter', 13, '\r'], Escape: ['Escape', 27], Tab: ['Tab', 9], ArrowUp: ['ArrowUp', 38], Backspace: ['Backspace', 8] }
export async function press(k, { mod, shift, alt, ctrl } = {}) {
  const [code, vk, text] = K[k] ?? [/[a-z]/.test(k) ? `Key${k.toUpperCase()}` : /\d/.test(k) ? `Digit${k}` : '', k.toUpperCase().charCodeAt(0)]
  const modifiers = (mod ? MOD : 0) | (shift ? 8 : 0) | (alt ? 1 : 0) | (ctrl ? 2 : 0); const key = shift && k.length === 1 ? k.toUpperCase() : k
  await cmd('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: 0, modifiers, ...(text ? { text } : {}) }); await cmd('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers })
}
export async function type(s) { for (const c of s) { await cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: c, text: c, unmodifiedText: c, windowsVirtualKeyCode: 0 }); await cmd('Input.dispatchKeyEvent', { type: 'keyUp', key: c }) } }
export async function click(x, y, o = {}) { const b = { x, y, button: o.button ?? 'left', clickCount: 1 }; await cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await cmd('Input.dispatchMouseEvent', { type: 'mousePressed', ...b }); await cmd('Input.dispatchMouseEvent', { type: 'mouseReleased', ...b }) }
export async function drag(x, y, x2, y2) { await cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await cmd('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }); for (let i = 1; i <= 8; i++) await cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + (x2 - x) * i / 8, y: y + (y2 - y) * i / 8, button: 'left', buttons: 1 }); await cmd('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', clickCount: 1 }) }
export const run = (c, a, o = {}) => execFileSync(c, a, { encoding: 'utf8', env: { ...env }, ...o })
export const procs = () => run('ps', ['-axo', 'pid=,ppid=,args=']).split('\n').filter(l => l.includes(ROOT) || l.includes(APP)).filter(l => !/drive\.mjs|sweep\.mjs/.test(l)).map(l => l.trim().slice(0, 260))
export const seed = data => fs.writeFileSync(`${data}/orca-data.json`, JSON.stringify({ settings: { defaultTuiAgent: 'blank', automaticUpdates: false, automaticUpdateMode: 'notify', telemetry: { optedIn: false, installId: '00000000-0000-4000-8000-000000000000', existedBeforeTelemetryRelease: false } }, onboarding: { flowVersion: 4, closedAt: 1, outcome: 'completed', lastCompletedStep: 5 }, repos: [] }))
