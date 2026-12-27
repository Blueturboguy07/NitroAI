// publik-gate.mjs — the Electron GateUI of the publik module (publik.mjs): one small window
// that shows the gate's screens before the app's own window. The module decides the words and
// the buttons; this file only draws them and reports the button pressed.
//
// Why a window and not dialog.showMessageBox: on macOS a message box with no parent window
// runs synchronously and ignores `signal`, so the gate could not continue by itself when the
// sign-in poll succeeds. A BrowserWindow with a three-line preload has no such limit.
//
//   const ui = electronGateUI({ appName: "My app" });
//   const gate = await ensureSignedIn(ui);   // shows the screens, resolves once signed in
//   ui.close();                              // the gate window goes away; open the app's window
//
// Closing the gate window before the gate resolves quits the app: there is no way past it.
import { app, BrowserWindow, clipboard, ipcMain, shell } from "electron";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PRELOAD = join(dirname(fileURLToPath(import.meta.url)), "publik-gate-preload.cjs");
const CHANNEL = "publik-gate:press";
// "Report a Bug" is there before the sign-in too. The page is a data: address, so the script goes in as text.
const REPORT = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "publik-report.js"), "utf8");

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/* The action of the "Copy link" button. The gate window handles it itself (it copies screen.link)
   and does not report it to the module. */
export const COPY_LINK = "copy_link";

export function page(screen, appName) {
  const all = screen.link ? [...screen.buttons, { action: COPY_LINK, label: "Copy link" }] : screen.buttons;
  const buttons = all
    .map((b, i) => `<button type="button"${i === 0 ? ' class="primary" autofocus' : ""} data-action="${esc(b.action)}">${esc(b.label)}</button>`)
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>${esc(screen.title)}</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    font: 15px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Ubuntu, sans-serif;
    color: #1b1b1b; background: #fafafa; -webkit-user-select: none; cursor: default; }
  main { padding: 28px 32px; max-width: 420px; box-sizing: border-box; }
  .app { font-size: 12px; letter-spacing: .06em; text-transform: uppercase; opacity: .55; margin: 0 0 8px; }
  h1 { font-size: 20px; line-height: 1.25; margin: 0 0 10px; }
  p { margin: 0 0 10px; }
  .note { opacity: .7; }
  .link { -webkit-user-select: text; user-select: text; cursor: text; word-break: break-all; font-size: 13px;
    padding: 6px 8px; border-radius: 6px; background: rgba(127,127,127,.12); }
  .buttons { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 20px; }
  button { font: inherit; padding: 8px 16px; border-radius: 8px; border: 1px solid #c8c8c8; background: #fff; color: inherit; cursor: pointer; }
  button:focus-visible { outline: 2px solid #1f6feb; outline-offset: 2px; }
  button.primary { background: #1f6feb; border-color: #1f6feb; color: #fff; }
  @media (prefers-color-scheme: dark) {
    body { color: #ececec; background: #1e1e1e; }
    button { background: #2c2c2c; border-color: #484848; }
    button.primary { background: #2f81f7; border-color: #2f81f7; color: #fff; }
  }
</style></head><body><main>
<p class="app">${esc(appName)}</p>
<h1>${esc(screen.title)}</h1>
<p>${esc(screen.body)}</p>
${screen.note ? `<p class="note">${esc(screen.note)}</p>` : ""}
${screen.link ? `<p class="link">${esc(screen.link)}</p>` : ""}
<div class="buttons">${buttons}</div>
</main><script>${REPORT}</script><script>
  PublikReport.mount({ pages: ["${esc(screen.id)}"], colors: { light: { bg: "#fafafa", surface: "#ededed", text: "#1b1b1b" }, dark: { bg: "#1e1e1e", surface: "#2c2c2c", text: "#ececec", line: "#484848" } } });
  for (const b of document.querySelectorAll("button")) {
    b.addEventListener("click", () => {
      if (window.publikGate) window.publikGate.press(b.dataset.action);
      if (b.dataset.action === "${COPY_LINK}") { b.textContent = "Copied"; setTimeout(() => { b.textContent = "Copy link"; }, 2000); }
    });
  }
</script></body></html>`;
}

/**
 * The GateUI. `show(screen, signal)` draws the screen and resolves with the action of the
 * button pressed; when `signal` aborts (the poll saw the sign-in), the promise stays pending
 * and the next `show` replaces the screen. `close()` ends the gate and closes the window.
 */
export function electronGateUI({ appName = app.getName(), width = 480, height = 440 } = {}) {
  let win = null;
  let done = false;
  let pending = null;
  let link = null; // the sign-in link the screen shows, for "Copy link"

  function create() {
    win = new BrowserWindow({
      width, height, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
      show: false, title: "Sign in with publik", autoHideMenuBar: true,
      webPreferences: { preload: PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    win.setMenuBarVisibility(false);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    win.once("ready-to-show", () => { if (win && !win.isDestroyed()) win.show(); });
    // A first paint that never comes (a slow renderer) must not hide the gate for good.
    setTimeout(() => { if (win && !win.isDestroyed() && !win.isVisible()) win.show(); }, 2000).unref?.();
    win.on("closed", () => {
      win = null;
      if (!done) app.quit(); // there is no way past the gate
    });
  }

  function onPress(event, action) {
    if (!win || event.sender !== win.webContents) return;
    if (String(action) === COPY_LINK) {
      if (link) clipboard.writeText(link);
      return;
    }
    if (!pending) return;
    const resolve = pending;
    pending = null;
    resolve(String(action));
  }
  ipcMain.on(CHANNEL, onPress);

  return {
    show(screen, signal) {
      if (!win) create();
      return new Promise((resolve) => {
        pending = resolve;
        link = typeof screen.link === "string" && /^https:\/\//.test(screen.link) ? screen.link : null;
        signal.addEventListener("abort", () => { if (pending === resolve) pending = null; }, { once: true });
        win.setTitle(screen.title);
        win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page(screen, appName))}`).catch(() => {});
      });
    },
    openUrl(url) {
      return shell.openExternal(String(url));
    },
    close() {
      done = true;
      pending = null;
      ipcMain.removeListener(CHANNEL, onPress);
      if (win && !win.isDestroyed()) win.close();
      win = null;
    },
  };
}
