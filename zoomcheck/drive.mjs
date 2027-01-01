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
  // Linux: wheel and keys
  const seen = []; for (let i = 0; i < 8; i++) { await wheel(1); seen.push(await zoom()); } check("Linux: wheel up", seen.join() === "1.1,1.25,1.5,1.75,2,2.5,3,3", seen);
  await key("ctrl+0"); check("Ctrl 0", await zoom() === 1, await zoom());
  const dn = []; for (let i = 0; i < 6; i++) { await wheel(-1); dn.push(await zoom()); } check("Linux: wheel down", dn.join() === "0.9,0.8,0.75,0.67,0.5,0.5", dn); await key("ctrl+0");
  for (const [k, z] of [["ctrl+equal", 1.1], ["ctrl+shift+equal", 1.1], ["ctrl+KP_Add", 1.1], ["ctrl+minus", 0.9], ["ctrl+KP_Subtract", 0.9]]) { await key(k); check(k, await zoom() === z, await zoom()); await key("ctrl+0"); }
  // very fast wheel: 60 steps with no pause, there and back; the app still answers and lands on a real step
  await wheel(60, { delay: 1 }); check("60 very fast steps up", await zoom() === 3, await zoom());
  await wheel(-60, { delay: 1 }); check("60 very fast steps down", await zoom() === 0.5, await zoom()); await key("ctrl+0");
  await X("keydown", "ctrl"); for (let i = 0; i < 20; i++) await X("click", "--repeat", 1, "--delay", 1, i % 2 ? 5 : 4); await X("keyup", "ctrl"); await sleep(400); check("20 steps up and down in turn", await zoom() === 1, await zoom());
  // wheel without Ctrl, also directly after a zoom and at 200 %
  await go("/notes/n1/editor"); const top = "Math.round([...document.querySelectorAll('main div')].find((e) => /overflow-y-auto/.test(e.className) && e.scrollHeight > e.clientHeight + 5)?.scrollTop ?? -1)";
  const b = (await state())[0].bounds; await X("mousemove", b.x + 400, b.y + 450);
  await wheel(-3, { ctrl: false }); check("wheel without Ctrl scrolls, no zoom", (await ask("js", top)) > 50 && await zoom() === 1, `${await ask("js", top)} ${await zoom()}`);
  await wheel(5); const t1 = await ask("js", top); await X("mousemove", b.x + 320, b.y + 450); await wheel(-2, { ctrl: false }); check("the same directly after a zoom to 200 %", (await ask("js", top)) > t1 && await zoom() === 2, `${t1} -> ${await ask("js", top)}, zoom ${await zoom()}`);
  // typing "=", "-", "0" and "+" in a note stays typing
  await key("ctrl+0"); await go("/"); await ask("js", "document.querySelector('input[placeholder^=Search]').focus(); 1"); for (const k of ["equal", "minus", "0", "plus", "KP_Add"]) await key(k); check("the signs without Ctrl are typed", (await ask("js", "document.querySelector('input[placeholder^=Search]').value")) === "=-0++" && await zoom() === 1, `${await ask("js", "document.querySelector('input[placeholder^=Search]').value")} ${await zoom()}`);
  // the app's own PDF export from the menu of a note
  const pdf = {}; for (const [name, n] of [["z100", 0], ["z300", 7], ["z50", -5]]) {
    await go("/"); await go("/notes/n1/editor"); await key("ctrl+0"); await front(); if (n) await wheel(n); const z = await zoom(), file = path.join(OUT, name + ".pdf"); await ask(`pdfto?name=${name}.pdf`);
    await ask("js", "document.querySelector('[aria-label=More]').click(); setTimeout(() => [...document.querySelectorAll('button')].find((e) => e.textContent.trim() === 'Export PDF').click(), 200); 1");
    for (let i = 0; i < 40 && !fs.existsSync(file); i++) await sleep(250); await sleep(600);
    execFileSync("pdftoppm", ["-r", "50", "-png", file, path.join(OUT, name)]); const pics = fs.readdirSync(OUT).filter((f) => f.startsWith(name + "-") && f.endsWith(".png")).sort();
    pdf[name] = { zoom: z, pages: pics.length, text: createHash("md5").update(execFileSync("pdftotext", ["-layout", file, "-"])).digest("hex"), pictures: createHash("md5").update(Buffer.concat(pics.map((f) => fs.readFileSync(path.join(OUT, f))))).digest("hex"), after: await zoom() };
    if (name !== "z100") for (const f of pics) fs.rmSync(path.join(OUT, f));
  }
  check("PDF at 300 % = PDF at 100 %, pages, text and pictures", pdf.z300.zoom === 3 && ["pages", "text", "pictures"].every((k) => pdf.z300[k] === pdf.z100[k]) && pdf.z300.after === 3, JSON.stringify(pdf));
  check("PDF at 50 % = PDF at 100 %", pdf.z50.zoom === 0.5 && ["pages", "text", "pictures"].every((k) => pdf.z50[k] === pdf.z100[k]), "see above"); await key("ctrl+0");
  // two windows, and a window from the second window
  await go("/"); await front(0, 0, 1100, 800); const one = (await state())[0].id;
  const newWindow = async (id) => { const s = (await state()).find((w) => w.id === id); const r = await ask(`js?id=${id}`, "(() => { const b = document.querySelector('a[href=\"/settings\"]').getBoundingClientRect(); return [b.x + 40, b.y + b.height / 2] })()"); const z = s.zoom; await X("mousemove", Math.round(s.bounds.x + r[0] * z), Math.round(s.bounds.y + r[1] * z)); await X("keydown", "ctrl"); await X("click", 1); await X("keyup", "ctrl"); await sleep(2500); return (await state()).at(-1).id; };
  const two = await newWindow(one); check("a second window opens", two !== one, two);
  await front(700, 200, 1000, 700, two); await wheel(2); check("wheel in the second window: both windows", await zoom(one) === 1.25 && await zoom(two) === 1.25, `${await zoom(one)} ${await zoom(two)}`);
  await front(0, 0, 1000, 700, one); await wheel(-1); check("wheel in the first window: both windows", await zoom(one) === 1.1 && await zoom(two) === 1.1, `${await zoom(one)} ${await zoom(two)}`);
  await front(700, 200, 1000, 700, two); const three = await newWindow(two); await front(300, 100, 1000, 700, three); await wheel(1); check("a window from the second window zooms too", three !== two && await zoom(three) === 1.25, `${three} ${await zoom(three)}`);
  await ask(`js?id=${three}`, "setTimeout(() => window.close(), 50); 1"); await ask(`js?id=${two}`, "setTimeout(() => window.close(), 50); 1"); await sleep(1200); await front(0, 0, 1536, 820, one); await wheel(1); check("the first window zooms after the others closed", (await state()).length === 1 && await zoom() === 1.5, await zoom());
  // start with a stored zoom of 300 %, first the sign-in window
  await wheel(5); check("300 % is set", await zoom() === 3, await zoom()); say("quit: " + await quit());
  await launch(true); let s = await state(); say("start with a sign-in: " + JSON.stringify(s)); const g = s.find((w) => w.title.startsWith("Sign in")); await ask(`shot?id=${g.id}&name=signin-stored300`);
  check("the sign-in window ignores the stored 300 %", g.zoom === 1 && g.view.startsWith("480x"), `${g.zoom} ${g.view}`);
  await X("mousemove", g.bounds.x + 240, g.bounds.y + 380); await wheel(3); check("wheel in the sign-in window does nothing", await zoom(g.id) === 1, await zoom(g.id));
  const r = await ask(`js?id=${g.id}`, "(() => { const b = document.querySelector('button.primary').getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2, b.bottom, innerHeight] })()"); await X("mousemove", Math.round(g.bounds.x + r[0]), Math.round(g.bounds.y + r[1])); await X("click", 1); await sleep(700); check("the sign-in button works", await ask("opened") === 1, await ask("opened"));
  for (let i = 0; i < 40; i++) { await sleep(500); s = await state(); if (s.length === 1 && s[0].url.startsWith("/") && !s[0].loading) break; } await sleep(1000); await front();
  check("after the sign-in the app opens with the stored 300 %", s.length === 1 && await zoom() === 3, JSON.stringify(s)); await ask("shot?name=app-stored300");
  await wheel(-1); check("wheel down from the stored zoom", await zoom() === 2.5, await zoom()); await key("ctrl+0"); check("Ctrl 0 from the stored zoom", await zoom() === 1, await zoom());
  // a zoom that the old menu could store: 5 x "Zoom Out" = 40 %
  await ask("js", "1"); say("quit: " + await quit()); await launch(); await front(); check("100 % is stored too", await zoom() === 1, await zoom()); await quit();
} catch (e) { bad++; say("STOPPED: " + (e.stack ?? e)); try { execFileSync("xwd", ["-root", "-out", OUT + "/screen.xwd"]); } catch {} p?.kill(); }
say(bad ? `${bad} FAILED` : "all ok"); process.exit(bad ? 1 : 0);
