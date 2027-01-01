// Test only, never merged. Starts the real electron/main.mjs next to a stand-in for publik, and answers on
// 127.0.0.1:47000 what the window does (zoom, size, scroll, picture), so that the driver sends only real keys and a real wheel.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow } from "electron";

const OUT = process.env.OUT;
process.on("uncaughtException", (e) => fs.appendFileSync(path.join(OUT, "wrapper-error.txt"), `${e?.stack ?? e}\n`));
const fake = http.createServer((req, res) => {
  res.setHeader("content-type", "application/json");
  if (req.url.startsWith("/api/v1/wallet")) return res.end(JSON.stringify({ claim_state: "claimed", account: { handle: "tester" }, plan: { kind: "none", label: null }, balance_micros: 5000000 }));
  res.end("{}");
});
await new Promise((r) => fake.listen(47001, "127.0.0.1", r));
Object.assign(process.env, { PUBLIK_ORIGIN: "http://127.0.0.1:47001", PUBLIK_API_KEY: "pk_live_zoomproof_not_a_key", PUBLIK_TELEMETRY: "0", PUBLIK_UPDATES: "0" });
const data = path.resolve(process.env.USERDATA);
fs.mkdirSync(data, { recursive: true });
app.setPath("userData", data);

const appWindows = () => BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().startsWith("http://127.0.0.1"));
const js = (w, code) => w.webContents.executeJavaScript(code, true);
const routes = {
  state: async () => Promise.all(appWindows().map(async (w) => ({ id: w.id, url: new URL(w.webContents.getURL()).pathname, zoom: Math.round(w.webContents.getZoomFactor() * 1000) / 1000, bounds: w.getContentBounds(), focused: w.isFocused(), dpr: await js(w, "devicePixelRatio"), view: await js(w, "innerWidth + 'x' + innerHeight") }))),
  size: async (q) => { const w = appWindows().find((x) => x.id === Number(q.get("id"))) ?? appWindows().at(-1); w.setBounds({ x: Number(q.get("x") ?? 0), y: Number(q.get("y") ?? 0), width: Number(q.get("w")), height: Number(q.get("h")) }); w.show(); w.moveTop(); w.focus(); return w.getBounds(); },
  js: async (q, body) => { const w = appWindows().find((x) => x.id === Number(q.get("id"))) ?? appWindows().at(-1); return js(w, body); },
  seed: async () => js(appWindows()[0], fs.readFileSync(path.join(import.meta.dirname, "seed.js"), "utf8")),
  shot: async (q) => { const w = appWindows().find((x) => x.id === Number(q.get("id"))) ?? appWindows().at(-1); const img = await w.webContents.capturePage(); fs.writeFileSync(path.join(OUT, `${q.get("name")}.png`), img.toPNG()); return img.getSize(); },
  pdf: async (q) => { // the app's own PDF export, with a Save box that answers by itself
    const { savePdf } = await import("../electron/exportPdf.mjs");
    const html = "<h1>Note</h1>" + "<p>Glucose goes through ten reactions in the cytosol. The cell gets two ATP.</p>".repeat(150), file = path.join(OUT, `${q.get("name")}.pdf`);
    await savePdf({ html, fileName: "x", documentsDir: OUT, tempDir: app.getPath("temp"), BrowserWindow, dialog: { showSaveDialog: async () => ({ filePath: file }) } });
    const pdf = fs.readFileSync(file, "latin1"); fs.rmSync(file); return { pages: (pdf.match(/\/Type \/Page\b/g) ?? []).length, bytes: pdf.length };
  },
  quit: async () => { setTimeout(() => app.quit(), 50); return "bye"; },
};
http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  let body = ""; for await (const c of req) body += c;
  try { res.end(JSON.stringify({ ok: await routes[u.pathname.slice(1)](u.searchParams, body) })); } catch (e) { res.end(JSON.stringify({ error: String(e?.stack ?? e) })); }
}).listen(47000, "127.0.0.1");

import("../electron/main.mjs").catch((e) => fs.appendFileSync(path.join(OUT, "wrapper-error.txt"), `${e?.stack ?? e}\n`));
