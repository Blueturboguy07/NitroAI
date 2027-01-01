// Test only, never merged. A person with a real X11 mouse and keyboard (xdotool) in front of the real app.
import { execFileSync, spawn } from "node:child_process"; import fs from "node:fs"; import path from "node:path"; import { createHash } from "node:crypto";
const OUT = process.env.OUT, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const X = async (...a) => { execFileSync("xdotool", a.map(String)); await sleep(60); };
const ask = async (p, body) => { const r = await (await fetch("http://127.0.0.1:18431/" + p, body === undefined ? {} : { method: "POST", body })).json(); if (r.error) throw new Error(p + ": " + r.error); return r.ok; };
const say = (t) => { console.log(t); fs.appendFileSync(path.join(OUT, "result.txt"), t + "\n"); };
let bad = 0; const check = (name, ok, seen) => { if (!ok) bad++; say(`${ok ? "ok  " : "FAIL"} ${name}  [${seen}]`); };
const state = () => ask("state"), zoom = async (id) => { const s = await state(); return (id ? s.find((w) => w.id === id) : s.at(-1)).zoom; };
let p;
async function launch(gate = false) {
  const log = fs.openSync(path.join(OUT, `app-${Date.now()}.log`), "w");
  p = spawn("node_modules/electron/dist/electron", ["--no-sandbox", "."], { env: { ...process.env, GATE: gate ? "1" : "" }, stdio: ["ignore", log, log] });
  for (let i = 0; i < 60; i++) { await sleep(500); try { const s = await state(); if (s.some((w) => gate ? w.title.startsWith("Sign in") && w.visible : w.url.startsWith("/")) && !s.some((w) => w.loading)) break; } catch {} if (i === 59) throw new Error("the app did not start"); }
  await sleep(1200);
}
const front = async (x = 0, y = 0, w = 1536, h = 820, id = "") => { await ask(`size?id=${id}&w=${w}&h=${h}&x=${x}&y=${y}`); await sleep(700); const b = (await state()).find((s) => !id || s.id === id).bounds; await X("mousemove", b.x + Math.round(b.width * 0.55), b.y + Math.round(b.height * 0.7)); await sleep(200); return b; };
const quit = async () => { const end = new Promise((r) => p.on("exit", r)); await ask("quit"); const t = await Promise.race([end.then(() => "ended"), sleep(12000).then(() => "STILL HERE")]); await sleep(500); return t; };
const wheel = async (n, { ctrl = true, delay = 60 } = {}) => { if (ctrl) await X("keydown", "ctrl"); await X("click", "--repeat", Math.abs(n), "--delay", delay, n > 0 ? 4 : 5); await sleep(350); if (ctrl) await X("keyup", "ctrl"); await sleep(150); };
const key = async (k) => { await X("key", "--clearmodifiers", k); await sleep(300); };
const go = async (q, id = "") => { await ask(`js?id=${id}`, `history.pushState({}, '', '${q}'); dispatchEvent(new PopStateEvent('popstate', { state: {} })); 1`); await sleep(900); };
try {
  await launch(); say("seed " + await ask("seed")); await quit(); await launch(); await front();
  say("window " + JSON.stringify(await state()));
  // second run: only the number block. "86" and "82" are the key codes of its + and -, 90 its 0.
  for (const numlock of [false, true]) {
    if (numlock) await key("Num_Lock");
    for (const k of ["KP_Add", "86", "KP_Subtract", "82", "90"]) {
      await ask("js", "{ const e = document.querySelector('input[placeholder^=Search]'); e.focus(); e.select(); } 1"); await ask("keys"); await key(k); const plain = await ask("keys"), typed = await ask("js", "document.querySelector('input[placeholder^=Search]').value");
      await key("ctrl+0"); await ask("keys"); await key("ctrl+" + k); say(`NumLock ${numlock ? "on " : "off"} ${k}: alone ${JSON.stringify(plain)} types "${typed}"; with Ctrl ${JSON.stringify(await ask("keys"))} zoom ${await zoom()}`);
      await ask("js", "{ const e = document.querySelector('input[placeholder^=Search]'); e.select(); document.execCommand('delete'); } 1"); await key("ctrl+0");
    }
  }
} catch (e) { bad++; say("STOPPED: " + (e.stack ?? e)); try { execFileSync("xwd", ["-root", "-out", OUT + "/screen.xwd"]); } catch {} p?.kill(); }
say(bad ? `${bad} FAILED` : "all ok"); process.exit(bad ? 1 : 0);
