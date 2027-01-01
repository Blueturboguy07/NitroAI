// Test only, never merged. The real electron/main.mjs, a stand-in for publik that can ask for a sign-in, and a control port.
import http from "node:http"; import fs from "node:fs"; import path from "node:path";
import { app, BrowserWindow, dialog, shell } from "electron";
const OUT = process.env.OUT, GATE = process.env.GATE === "1";
const note = (e) => fs.appendFileSync(path.join(OUT, "wrapper-error.txt"), `${e?.stack ?? e}\n`);
process.on("uncaughtException", note);
let claimed = !GATE, opened = 0;
const wallet = () => ({ claim_state: claimed ? "claimed" : "unclaimed", claim_url: "http://127.0.0.1:18432/claim", account: claimed ? { handle: "tester" } : null, plan: { kind: "none", label: null }, balance_micros: 5000000 });
await new Promise((r) => http.createServer((req, res) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(req.url.startsWith("/api/v1/wallet") ? wallet() : {})); }).listen(18432, "127.0.0.1", r));
Object.assign(process.env, { PUBLIK_ORIGIN: "http://127.0.0.1:18432", PUBLIK_API_KEY: "pk_live_zoomcheck_not_a_key", PUBLIK_TELEMETRY: "0", PUBLIK_UPDATES: "0" });
fs.mkdirSync(process.env.USERDATA, { recursive: true }); app.setPath("userData", process.env.USERDATA);
shell.openExternal = async () => { opened++; setTimeout(() => { claimed = true; }, 1500); };
let pdfTo = null; dialog.showSaveDialog = async () => ({ canceled: false, filePath: pdfTo });
const all = () => BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id);
const pick = (q) => q.get("id") ? BrowserWindow.fromId(Number(q.get("id"))) : all().at(-1);
const js = (w, code) => w.webContents.executeJavaScript(code, true);
const routes = {
  state: async () => Promise.all(all().map(async (w) => ({ id: w.id, url: w.webContents.getURL().replace(/^(data:).*/s, "$1").replace(/^http:\/\/[^/]+/, ""), title: w.getTitle(), zoom: Math.round(w.webContents.getZoomFactor() * 1000) / 1000, bounds: w.getContentBounds(), visible: w.isVisible(), focused: w.isFocused(), loading: w.webContents.isLoading(), view: await js(w, "innerWidth + 'x' + innerHeight").catch(() => null) }))),
  size: async (q) => { const w = pick(q); w.setBounds({ x: +q.get("x"), y: +q.get("y"), width: +q.get("w"), height: +q.get("h") }); w.show(); w.moveTop(); w.focus(); return w.getBounds(); },
  js: async (q, body) => js(pick(q), body),
  seed: async () => js(all().at(-1), fs.readFileSync(path.join(import.meta.dirname, "seed.js"), "utf8")),
  shot: async (q) => { const img = await pick(q).webContents.capturePage(); fs.writeFileSync(path.join(OUT, `${q.get("name")}.png`), img.toPNG()); return img.getSize(); },
  pdfto: async (q) => { pdfTo = path.join(OUT, q.get("name")); return pdfTo; },
  opened: async () => opened,
  quit: async () => { setTimeout(() => app.quit(), 50); return "bye"; },
};
http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x"); let body = ""; for await (const c of req) body += c;
  try { res.end(JSON.stringify({ ok: await routes[u.pathname.slice(1)](u.searchParams, body) })); } catch (e) { res.end(JSON.stringify({ error: String(e?.stack ?? e) })); }
}).listen(18431, "127.0.0.1");
const keys = []; routes.keys = async () => keys.splice(0);
app.on("web-contents-created", (_e, c) => c.on("before-input-event", (_x, i) => { if (i.type === "keyDown") keys.push([i.key, i.code, i.control]); }));
import("../electron/main.mjs").catch(note);
