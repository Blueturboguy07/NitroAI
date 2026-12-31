// The packaged app, used as a person does. A pretended publik and a pretended Ollama on this machine.
import { createRequire } from 'node:module'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execSync } from 'node:child_process'
const { _electron } = createRequire(process.env.PW + '/x.js')('playwright-core')
const exe = path.resolve(process.argv[2]), here = import.meta.dirname, out = path.resolve('out'); fs.mkdirSync(out, { recursive: true })
const listen = (fn, port) => new Promise(r => { const s = http.createServer((q, a) => { let b = ''; q.on('data', d => b += d).on('end', () => fn(q, a, b)) }).listen(port, '127.0.0.1', () => r(s)) })
const publik = await listen((q, a) => { a.setHeader('content-type', 'application/json')
  if (q.url === '/api/v1/wallet') return a.end(JSON.stringify({ claim_state: 'claimed', claim_url: null, account: { handle: 'ci' }, plan: { kind: 'plan', label: 'CI' }, balance_micros: 0, top_up_url: '', linked_at: null }))
  a.writeHead(q.url.includes('telemetry') ? 204 : 404).end('{}') }, 0)
const calls = []; let gone = false
const ai = await listen((q, a, b) => { a.setHeader('access-control-allow-origin', '*'); a.setHeader('access-control-allow-headers', '*'); if (q.method === 'OPTIONS') return a.end(); if (b) calls.push(b)
  if (gone && calls.length > 2) { a.destroy(); ai.close(); ai.closeAllConnections(); return }
  a.end(JSON.stringify({ message: { content: '# Notes\n\n- A line.\n' }, done: true, done_reason: 'stop' }) + '\n') }, 11434)
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-')), win = process.platform === 'win32'
const env = { ...process.env, PUBLIK_ORIGIN: `http://127.0.0.1:${publik.address().port}`, PUBLIK_API_KEY: 'pk_live_test_00000000', PUBLIK_UPDATES: '0', DO_NOT_TRACK: '1', LOCALAPPDATA: home, XDG_CONFIG_HOME: home, ...(win ? {} : { HOME: home }) }
const say = (...x) => console.log(...x); let bad = 0
const check = (name, ok, more = '') => { say(`${ok ? 'PASS' : 'FAIL'}  ${name} ${more}`); if (!ok) bad++ }
async function start() {
  const app = await _electron.launch({ executablePath: exe, args: win ? [] : ['--no-sandbox'], env, timeout: 90000 })
  for (let i = 0; i < 120; i++) { const p = app.windows().find(w => /^http:\/\/127/.test(w.url())); if (p) { await p.waitForLoadState(); return { app, page: p } } await new Promise(r => setTimeout(r, 500)) }
  throw new Error('no window: ' + app.windows().map(w => w.url().slice(0, 80)))
}
let { app, page } = await start()
say('version', await app.evaluate(({ app }) => app.getVersion() + ' packaged ' + app.isPackaged), page.url())
await page.evaluate(() => localStorage.setItem('publik-feedback-step', '1'))
await page.evaluate(() => localStorage.setItem('nitroai.prefs', JSON.stringify({ mode: 'local', onboarded: true, cloudModel: '', localModel: '', language: 'x', publikDisclosureAck: 0, libraryBackup: false })))
const asked = []; page.on('response', r => /cmaps/.test(r.url()) && asked.push(r.status() + ' ' + r.url().split('/').pop()))
async function upload(...files) {
  calls.length = 0; asked.length = 0; await page.goto(new URL('/', page.url()).href)
  await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach(d => d.close()))
  await page.getByText('Document upload').first().click(); await page.locator('input[type=file]').setInputFiles(files.map(f => path.isAbsolute(f) ? f : path.join(here, f))); await page.waitForTimeout(500)
  const first = await page.locator('[role=alert]').allInnerTexts(); if (!await page.locator('[aria-label="Selected files"] li').count()) return { note: false, first, text: '' }
  await page.getByRole('button', { name: 'Generate Notes' }).click()
  await Promise.race([page.waitForURL(/editor/, { timeout: 40000 }), page.locator('div:not(.fixed) > [role=alert]').first().waitFor({ timeout: 40000 })]).catch(() => say('no end in time')); await page.waitForTimeout(500)
  return { note: /editor/.test(page.url()), first, after: await page.locator('[role=alert]').allInnerTexts(), text: calls.length ? JSON.parse(calls[0]).messages.at(-1).content : '' }
}
for (const [f, words] of [['zh-gbk-simsun.pdf', '光合作用是植物把光能变成化学能的过程'], ['tw-big5.pdf', '葉綠體吸收光'], ['ja-sjis-msgothic.pdf', '光合成は植物が光エネルギーを'], ['ja-vertical.pdf', 'カルビン回路では'], ['ko-uhc.pdf', '엽록체는 빛을 흡수하고'], ['text.pdf', 'Calvin cycle'], ['text.docx', 'Calvin cycle'], ['notes.txt', 'Calvin cycle'], ['notes.md', 'Calvin cycle']]) {
  const r = await upload(f); check(f, r.note && r.text.replace(/\s+/g, ' ').includes(words), asked.join(', ') + ' ' + [...r.first, ...(r.after ?? [])].join(' | ')) }
{ const f = path.join(home, 'locked.pdf'); fs.copyFileSync(path.join(here, 'text.pdf'), f)
  if (win) execSync(`icacls "${f}" /inheritance:r /deny *S-1-1-0:(R)`); else fs.chmodSync(f, 0)
  const r = await upload(f).catch(e => ({ first: [String(e.message).slice(0, 200)] })); check('a file with no permission', /couldn't open "locked\.pdf"/.test(r.first.join()), r.first.join(' | ')) }
{ const r = await upload('text.pdf', 'scan.pdf'); const body = await page.locator('main').first().innerText(); check('yellow box', r.note && /not complete\. "scan\.pdf" holds pictures/.test(body)); await page.screenshot({ path: out + '/box.png' })
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out + '/export.pdf')
  await page.getByRole('button', { name: 'More', exact: true }).first().click(); await page.getByText('Export PDF').click(); await page.waitForTimeout(4000); check('PDF export', fs.existsSync(out + '/export.pdf') && fs.statSync(out + '/export.pdf').size > 3000)
  const at = page.url(); await page.waitForTimeout(1500); await app.close(); ({ app, page } = await start())
  await page.goto(new URL(new URL(at).pathname, page.url()).href); await page.waitForTimeout(1500); check('yellow box after a restart', /not complete\. "scan\.pdf" holds pictures/.test(await page.locator('main').first().innerText())) }
{ const f = path.join(home, 'long.txt'); fs.writeFileSync(f, 'Water boils at sea level. '.repeat(20000)); gone = true; const r = await upload(f); const t = r.note ? await page.locator('main').first().innerText() : r.after.join(); check('Ollama gone in a long document', r.note && /Sections? \d+ .*missing: NitroAI can't reach Ollama/.test(t), t.replace(/\s+/g, ' ').slice(0, 260)) }
await app.close().catch(() => {}); say(bad ? `${bad} FAILED` : 'ALL PASSED'); process.exit(bad ? 1 : 0)
