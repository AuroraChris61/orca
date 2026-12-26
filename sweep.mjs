// Calls (almost) every runtime method through the local socket and records the shape of each answer, so two builds can be compared.
import fs from 'node:fs'
const LEAVE = /quit|restart|relaunch|shutdown|uninstall|install|signIn|signOut|login|logout|oauth|connect$|connectStart|reload|resetIdentity|kill|deleteAll|pickFile|pickDirectory|openExternal|share|publish/i
const LEAVE_NS = /^(updater|computer|emulator|speech|managedServer|managedRuntime|terminalDaemon|desktopBrowserBridge|desktop|host|orcad)\./
const READ = /(^|\.)(get|list|show|status|read|resolve|search|check|inspect|describe|peek|preview|snapshot|state|query|find|has|is|can|count|history|info|summary|diff|log|branches|tree|stat|capabilit|topology|layout|usage|sessions|tabs|active|current|ps|doctor|probe|inbox|members|settings)/i
const shape = (v, d = 0) => v === null ? 'null' : Array.isArray(v) ? (v.length ? [shape(v[0], d + 1)] : []) : typeof v === 'object' ? (d > 4 ? '{}' : Object.fromEntries(Object.keys(v).sort().map(k => [/^[a-z][\w.]*$/i.test(k) && k.length < 40 && !/[0-9a-f]{8}/.test(k) ? k : '<key>', shape(v[k], d + 1)]))) : typeof v
const clean = s => String(s ?? '').replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/g, '<id>').replace(/\/[^\s"',)]*(proj|sweep|home|data)[^\s"',)]*/g, '<path>').replace(/\d{3,}/g, '<n>').slice(0, 300)
export async function sweep(L, repo) {
  const w = (await L.must(['worktree', 'create', '--repo', `path:${repo}`, '--name', 'sweep', '--activate'])).worktree; await L.sleep(4000)
  const t = (await L.must(['terminal', 'list'])).terminals.find(t => t.worktreeId === w.id)
  const rich = { worktree: `id:${w.id}`, worktreeId: w.id, worktreePath: w.path, terminal: t.handle, handle: t.handle, terminalHandle: t.handle, ptyId: t.ptyId, tabId: t.tabId, leafId: t.leafId, paneKey: `${t.tabId}:${t.leafId}`, repo: `id:${w.repoId}`, repoId: w.repoId, projectId: w.projectId, path: 'README.md', filePath: 'README.md', relativePath: 'README.md', query: 'hi', limit: 5, hostId: 'local', executionHostId: 'local', name: 'x', id: 'x', cwd: w.path, sessionId: 'none', chatId: 'none', botId: 'none', branch: 'main', ref: 'main' }
  const all = fs.readFileSync(new URL('methods.txt', import.meta.url), 'utf8').trim().split('\n'); const out = {}, skipped = []; let dead = 0
  const one = async (m, params, tag) => { const r = await L.rpc(m, params, { ms: 9000 }); if (r.error?.code === 'socket') dead++; out[`${m} ${tag}`] = r.timeout ? 'no answer in 9 s' : r.ok ? { ok: shape(r.result) } : { error: r.error?.code, message: clean(r.error?.message) } }
  const go = async (list, n) => { const q = [...list]; await Promise.all(Array.from({ length: n }, async () => { while (q.length && dead < 5) { const [m, p, tag] = q.shift(); await one(m, p, tag) } })) }
  const rd = [], em = []; for (const m of all) { if (LEAVE_NS.test(m) && !READ.test(m.split('.').slice(1).join('.')) || LEAVE.test(m)) { skipped.push(m); continue } if (READ.test(m.slice(m.indexOf('.')))) rd.push([m, rich, 'rich']); em.push([m, {}, 'empty']) }
  await go(rd, 4); await go(em, 4)
  fs.writeFileSync(`${L.OUT}/sweep.json`, JSON.stringify(Object.fromEntries(Object.entries(out).sort(([a], [b]) => a < b ? -1 : 1)), null, 1)); fs.writeFileSync(`${L.OUT}/sweep-skipped.txt`, skipped.join('\n'))
  const v = Object.values(out); const broken = Object.entries(out).filter(([, x]) => /is not a function|Cannot read|undefined \(|is not defined|not iterable|before initialization|Illegal invocation/.test(x.message ?? '')).map(([k, x]) => `${k}: ${x.message}`)
  await L.sleep(1500); const s = await L.cli(['status']); const still = await L.cli(['terminal', 'read', '--terminal', t.handle])
  return { calls: v.length, answeredOk: v.filter(x => x.ok).length, refused: v.filter(x => x.error).length, noAnswer: v.filter(x => typeof x === 'string').length, skipped: skipped.length, broken, socketFailures: dead, appStillAnswers: s.ok, terminalStillReads: still.ok || still.error?.code }
}
