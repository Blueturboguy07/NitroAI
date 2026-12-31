// The real built pages in a hidden Chrome, with made-up keys. No call leaves the runner.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
const { chromium } = createRequire(process.env.PW + "/package.json")("playwright-core");
const [label, tree] = process.argv.slice(2);
process.env.PUBLIK_ORIGIN = "http://127.0.0.1:9";
const out = path.resolve("out"); fs.mkdirSync(out, { recursive: true });
const { startServer } = await import(path.join(tree, "server/httpServer.mjs"));
const { url } = await startServer({ distDir: path.join(tree, "dist"), binDir: out + "/../tmp-bin", mediaDir: out + "/../tmp-media", port: 0 });

const A40 = "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0";
const PK = "pk_live_a8k2m9x4q7v1_h3n6r9t2w5y8z1b4c7d0f3g6j9k2m5p8";
const CASES = {
  "NVIDIA": `nvapi-${A40}${A40.slice(0, 24)}`,
  "Gemini AIza": `AIzaSy${A40.slice(0, 33)}`,
  "Groq gsk_": `gsk_${A40}`,
  "xAI xai-": `xai-${A40}`,
  "OpenRouter sk-or-": `sk-or-v1-${A40}`,
  "Hugging Face hf_": `hf_${A40.slice(0, 34)}`,
  "5 letters": "hello",
  "OpenAI right": `sk-proj-${A40}`,
  "OpenAI + spaces": `  sk-proj-${A40}  `,
  "OpenAI + line end": `sk-proj-${A40}\n`,
  "OpenAI in quotes": `"sk-proj-${A40}"`,
  "OpenAI in curly quotes": `\u201csk-proj-${A40}\u201d`,
  "Bearer OpenAI": `Bearer sk-proj-${A40}`,
  "Anthropic in quotes + line end": `'sk-ant-api03-${A40}'\n`,
  "publik right": PK,
  "publik cut off": PK.slice(0, 30),
  "NVIDIA in quotes": `"nvapi-${A40}"`,
};
const OFFERED = { available: true, state: "unprovisioned", baseUrl: "/api/publik/v1", disclosureVersion: 2 };
const READY = { available: true, state: "ready", baseUrl: "/api/publik/v1", models: { fast: "publik-fast", balanced: "publik-balanced" }, claimUrl: "https://publikhq.com/claim/AAAA-BBBB", starterMicros: 0 };
const NONE = { available: false, state: "unprovisioned", baseUrl: "/api/publik/v1" };
const PREFS = (p) => ({ mode: "cloud", onboarded: true, cloudModel: "", localModel: "", language: "English", publikDisclosureAck: 2, libraryBackup: false, ...p });

const b = await chromium.launch({ headless: true, channel: "chrome" });
const outside = [];
async function page({ status = OFFERED, prefs = null, key = null, w = 1280, h = 860, dark = true }) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, colorScheme: dark ? "dark" : "light" });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: url });
  await ctx.addInitScript(([p, k]) => { localStorage.setItem("publik-feedback-step", "1"); // the one-time feedback step covers the page
    if (p && !localStorage.getItem("nitroai.prefs")) localStorage.setItem("nitroai.prefs", JSON.stringify(p)); if (k && !localStorage.getItem("nitroai.apikey")) localStorage.setItem("nitroai.apikey", k); }, [prefs, key]);
  await ctx.route((u) => u.protocol.startsWith("http") && !/^(127\.0\.0\.1|localhost)$/.test(u.hostname), (r) => {
    const u = new URL(r.request().url()); outside.push(r.request().method() + " " + u.host + u.pathname + " auth=" + JSON.stringify((r.request().headers().authorization ?? r.request().headers()["x-api-key"] ?? "")));
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } });
    return r.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, json: { object: "list", data: [] } });
  });
  await ctx.route("**/api/publik/status", (r) => r.fulfill({ json: status }));
  await ctx.route("**/api/publik/wallet", (r) => r.fulfill({ json: { balance_micros: 4_870_000, claim_state: "claimed", plan: { kind: "none", label: null } } }));
  await ctx.route("**/api/local/status*", (r) => r.fulfill({ json: { installed: true, serving: true, hasChatModel: true, hasEmbedModel: true, models: ["llama3.2:3b"] } }));
  const p = await ctx.newPage();
  p.on("pageerror", (e) => console.log("PAGE ERROR", e.message.slice(0, 200)));
  return p;
}
const field = (p) => p.locator("input[type=password]");
async function paste(p, text) {
  await field(p).click(); await p.keyboard.press("Control+A"); await p.keyboard.press("Delete");
  await p.evaluate((t) => navigator.clipboard.writeText(t), text);
  await p.keyboard.press("Control+V"); await p.waitForTimeout(80);
}
const seen = (p) => p.evaluate(() => {
  const i = document.querySelector("input[type=password]"), row = i.parentElement, box = row.parentElement;
  const go = [...document.querySelectorAll("button")].find((x) => /^(Get started|Setting up…)$/.test(x.innerText));
  return { badge: row.querySelector("span")?.innerText ?? "-", start: go ? (go.disabled ? "gray" : "ready") : "none",
    under: [...box.querySelectorAll("p")].map((x) => x.innerText).filter((t) => !t.startsWith("Stored only")) };
});
const say = (k, s) => console.log(`${label} | ${k} | badge ${s.badge} | Get started ${s.start} | under the field: ${s.under.join(" // ") || "(nothing)"}`);
async function others(p) { await p.getByRole("button", { name: /^Other ways to run/ }).click(); }
async function ownKey(p) { await p.getByRole("button", { name: /^(Use my own key|Bring your own key) / }).click(); await field(p).waitFor(); }
const shot = (p, name) => p.screenshot({ path: `${out}/${label}-${name}.png` });
const bottom = (p) => p.evaluate(() => { for (const e of document.querySelectorAll("*")) if (e.scrollHeight > e.clientHeight + 5 && /auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = e.scrollHeight; });

console.log("=== first start");
let p = await page({}); await p.goto(url); await p.getByText("NitroAI uses publik API").waitFor(); await p.waitForTimeout(500);
await shot(p, "start-normal"); await others(p); await ownKey(p);
for (const [k, v] of Object.entries(CASES)) { await paste(p, v); say(k, await seen(p)); }
console.log("=== first start, letters typed one by one");
for (const word of ["sk-ant-x", "sk-proj-x", "nvapi-", "pk_live_a8k", "\"sk-x\"", "Bearer sk-x"]) {
  await field(p).fill(""); const steps = [];
  for (const c of word) { await p.keyboard.press("End"); await field(p).pressSequentially(c); const s = await seen(p); steps.push(`${JSON.stringify(await field(p).inputValue())}:${s.under.length ? "TEXT" : "-"}/${s.start}`); }
  console.log(`${label} | ${word} | ${steps.join("  ")}`);
}
await paste(p, CASES.NVIDIA); await bottom(p); await p.waitForTimeout(200); await shot(p, "nvidia-normal");
await paste(p, CASES["OpenRouter sk-or-"]); await bottom(p); await shot(p, "openrouter-normal");
await paste(p, "hello"); await bottom(p); await shot(p, "unknown-normal");
console.log("=== what is stored after Get started");
for (const k of ["OpenAI right", "OpenAI + spaces", "OpenAI + line end", "OpenAI in quotes", "Bearer OpenAI", "Anthropic in quotes + line end"]) {
  const q = await page({}); await q.goto(url); await others(q); await ownKey(q); await paste(q, CASES[k]);
  const go = q.getByRole("button", { name: "Get started" });
  if (await go.isDisabled()) { console.log(`${label} | ${k} | cannot continue`); continue; }
  await go.click(); await q.waitForTimeout(500);
  console.log(`${label} | ${k} | page ${new URL(q.url()).pathname} | stored ${JSON.stringify(await q.evaluate(() => localStorage.getItem("nitroai.apikey")))}`); await q.context().close();
}
for (const [n, o] of Object.entries({ small: { w: 880, h: 620 }, light: { dark: false } })) {
  const q = await page(o); await q.goto(url); await q.getByText("NitroAI uses publik API").waitFor(); await q.waitForTimeout(400); await shot(q, "start-" + n);
  await others(q); await ownKey(q); await paste(q, CASES.NVIDIA); await bottom(q); await q.waitForTimeout(200); await shot(q, "nvidia-" + n); await q.context().close();
}
console.log("=== a build without publik API");
p = await page({ status: NONE }); await p.goto(url); await ownKey(p);
for (const k of ["NVIDIA", "OpenRouter sk-or-", "5 letters", "OpenAI in quotes"]) { await paste(p, CASES[k]); say(k, await seen(p)); }
await paste(p, CASES.NVIDIA); await shot(p, "nvidia-nopublik");

console.log("=== Settings, own key");
for (const [n, status] of Object.entries({ publik: READY, nopublik: NONE })) {
  const q = await page({ status, prefs: PREFS(), w: 1280, h: 860 }); await q.goto(url + "/settings"); await q.getByText("AI Engine").first().waitFor(); await q.waitForTimeout(400);
  if (n === "publik") await others(q);
  await field(q).waitFor();
  for (const k of ["NVIDIA", "Gemini AIza", "5 letters", "OpenRouter sk-or-", "OpenAI in quotes", "Bearer OpenAI", "publik cut off"]) {
    outside.length = 0; await paste(q, CASES[k]); say(`${n} ${k}, pasted`, await seen(q));
    await q.getByRole("button", { name: "Save & validate" }).click(); await q.waitForTimeout(500); say(`${n} ${k}, after Save`, await seen(q));
    console.log(`     stored ${JSON.stringify(await q.evaluate(() => localStorage.getItem("nitroai.apikey")))} calls ${outside.join(", ") || "none"}`);
  }
  await q.waitForTimeout(2800); // "Saved" of the case before goes away
  await paste(q, CASES.NVIDIA); await field(q).scrollIntoViewIfNeeded(); await q.waitForTimeout(200); await shot(q, `settings-key-${n}`); await q.context().close();
}
console.log("=== Settings, publik API in use");
for (const [n, o] of Object.entries({ normal: {}, small: { w: 880, h: 620 } })) {
  const q = await page({ status: READY, prefs: PREFS({ mode: "publik" }), ...o }); await q.goto(url + "/settings"); await q.getByTestId("publik-balance-line").waitFor(); await q.waitForTimeout(500);
  await q.getByRole("button", { name: "Why it costs money" }).click(); await q.getByTestId("publik-why-it-costs").scrollIntoViewIfNeeded(); await q.waitForTimeout(200); await shot(q, "settings-publik-" + n);
  if (n === "normal") console.log((await q.getByTestId("publik-balance-line").locator("xpath=ancestor::div[3]").innerText()).replace(/\n+/g, "\n")); await q.context().close();
}
{ const q = await page({ status: READY, prefs: PREFS({ mode: "local" }) }); await q.goto(url + "/settings"); await q.getByTestId("publik-use-card").waitFor(); await q.waitForTimeout(300); await shot(q, "settings-use"); console.log("use card:", (await q.getByTestId("publik-use-card").innerText()).replace(/\n+/g, " / ")); await q.context().close(); }
await b.close(); process.exit(0);
