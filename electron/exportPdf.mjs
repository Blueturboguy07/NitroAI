/* "Export PDF" in the desktop app.
 *
 * Blind test r2, problem 29: the old way opened the page in a new window and
 * called print(). On a Mac that showed the Print box ("No Printer Selected"),
 * an extra empty window, and two "find devices on local networks" prompts (the
 * Print box looks for printers); no file was saved. Now:
 *   1. a Save box asks where to save (Documents and the note's name first)
 *   2. the note's export page (src/lib/export.ts) is drawn in a hidden window
 *      with no scripts and no Node
 *   3. webContents.printToPDF() makes the PDF, and it is written to that file.
 * The page reaches this through one IPC call (main-preload.cjs), only from the
 * app's own page. Electron's objects are passed in, so tests need no Electron.
 */
import fs from "node:fs/promises";
import path from "node:path";

export const SAVE_PDF_CHANNEL = "nitroai:save-pdf";
export const PDF_SAVE_FAILED = "NitroAI could not save the PDF. Please try again.";
/* A note's page is some kilobytes; this only stops a runaway message. */
const MAX_HTML_CHARS = 20_000_000;

/** A file name with no characters that Windows or macOS refuse, ending in ".pdf". */
export function safePdfName(name) {
  const base = String(name ?? "")
    .replace(/\.pdf$/i, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .slice(0, 150)
    .replace(/[. ]+$/, "");
  return `${base || "note"}.pdf`;
}

/**
 * Save box, hidden page, PDF file. Returns { ok: true, path } or
 * { ok: false, canceled: true } when the person closed the Save box.
 */
export async function savePdf({ html, fileName, parent, documentsDir, tempDir, BrowserWindow, dialog }) {
  const options = {
    title: "Save PDF",
    defaultPath: path.join(documentsDir, safePdfName(fileName)),
    filters: [{ name: "PDF", extensions: ["pdf"] }],
  };
  const pick = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
  if (pick.canceled || !pick.filePath) return { ok: false, canceled: true };
  const target = /\.pdf$/i.test(pick.filePath) ? pick.filePath : `${pick.filePath}.pdf`;

  // The page goes through a file, not a data: URL, which has a size limit.
  const work = await fs.mkdtemp(path.join(tempDir, "nitroai-pdf-"));
  const page = path.join(work, "note.html");
  const win = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, javascript: false },
  });
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    await fs.writeFile(page, html, "utf8");
    await win.loadFile(page);
    const pdf = await win.webContents.printToPDF({ printBackground: true });
    await fs.writeFile(target, pdf);
    return { ok: true, path: target };
  } finally {
    if (!win.isDestroyed()) win.destroy();
    await fs.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * The main-process end of window.nitroDesktop.savePdf(). `isAppPage(url)`
 * says whether a page is the app's own (the local server's address).
 */
export function registerPdfExport({ ipcMain, BrowserWindow, dialog, app, isAppPage, log }) {
  ipcMain.handle(SAVE_PDF_CHANNEL, async (event, payload) => {
    const url = event?.senderFrame?.url ?? "";
    const html = typeof payload?.html === "string" ? payload.html : "";
    if (!isAppPage(url) || !html || html.length > MAX_HTML_CHARS) return { ok: false, error: PDF_SAVE_FAILED };
    try {
      return await savePdf({
        html,
        fileName: typeof payload?.fileName === "string" ? payload.fileName : "",
        parent: BrowserWindow.fromWebContents?.(event.sender) ?? null,
        documentsDir: app.getPath("documents"),
        tempDir: app.getPath("temp"),
        BrowserWindow,
        dialog,
      });
    } catch (err) {
      log?.("pdf-export-failed", err);
      return { ok: false, error: PDF_SAVE_FAILED };
    }
  });
}
