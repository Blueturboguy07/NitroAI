/* Blind test r2, problem 29: "Export PDF" opened the macOS Print box ("No
   Printer Selected"), an empty extra window and two "find devices on local
   networks" prompts, and saved no file. The desktop app now asks where to save
   (a Save box), draws the note's export page in a hidden window and writes the
   PDF with webContents.printToPDF. Electron is replaced by stand-ins: no
   window or dialog opens. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerPdfExport, safePdfName, SAVE_PDF_CHANNEL, savePdf } from "../electron/exportPdf.mjs";

let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "nitroai-pdf-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function fakeElectron({ canceled = false, filePath = path.join(dir, "Notes.pdf") } = {}) {
  const windows = [];
  class BrowserWindow {
    constructor(options) {
      this.options = options;
      this.destroyed = false;
      this.loaded = null;
      this.webContents = {
        setWindowOpenHandler: vi.fn(),
        on: vi.fn(),
        printToPDF: vi.fn(async () => Buffer.from(`%PDF-1.4 ${fs.readFileSync(this.loaded, "utf8")}`)),
      };
      windows.push(this);
    }
    static fromWebContents() {
      return { parent: true };
    }
    async loadFile(file) {
      this.loaded = file;
    }
    isDestroyed() {
      return this.destroyed;
    }
    destroy() {
      this.destroyed = true;
    }
  }
  const dialog = { showSaveDialog: vi.fn(async () => ({ canceled, filePath: canceled ? "" : filePath })) };
  return { BrowserWindow, dialog, windows };
}

describe("29: Export PDF saves a file through a Save box", () => {
  it("asks where to save (Documents, the note's name), draws the page hidden and writes the PDF; no print box", async () => {
    const e = fakeElectron();
    const r = await savePdf({ html: "<h1>Cells</h1>", fileName: "Cells: Stages.pdf", parent: null, documentsDir: "/Users/me/Documents", tempDir: dir, ...e });
    expect(r).toEqual({ ok: true, path: path.join(dir, "Notes.pdf") });
    const options = e.dialog.showSaveDialog.mock.calls[0].at(-1);
    expect(options.defaultPath).toBe(path.join("/Users/me/Documents", "Cells Stages.pdf"));
    expect(options.filters).toEqual([{ name: "PDF", extensions: ["pdf"] }]);
    // One hidden window, with no scripts and no Node, closed again.
    expect(e.windows).toHaveLength(1);
    const [win] = e.windows;
    expect(win.options.show).toBe(false);
    expect(win.options.webPreferences).toMatchObject({ contextIsolation: true, nodeIntegration: false, sandbox: true, javascript: false });
    expect(win.webContents.printToPDF).toHaveBeenCalledTimes(1);
    expect(win.destroyed).toBe(true);
    expect(fs.readFileSync(path.join(dir, "Notes.pdf"), "utf8")).toContain("<h1>Cells</h1>");
    // The page file is gone again.
    expect(fs.existsSync(win.loaded)).toBe(false);
  });

  it("Cancel in the Save box: no window, no file", async () => {
    const e = fakeElectron({ canceled: true });
    const r = await savePdf({ html: "<p>x</p>", fileName: "x.pdf", parent: null, documentsDir: dir, tempDir: dir, ...e });
    expect(r).toEqual({ ok: false, canceled: true });
    expect(e.windows).toHaveLength(0);
  });

  it('a chosen name with no ".pdf" gets it', async () => {
    const e = fakeElectron({ filePath: path.join(dir, "mine") });
    const r = await savePdf({ html: "<p>x</p>", fileName: "x.pdf", parent: null, documentsDir: dir, tempDir: dir, ...e });
    expect(r.path).toBe(path.join(dir, "mine.pdf"));
  });

  it("safePdfName removes characters that file systems refuse", () => {
    expect(safePdfName("Cellular Respiration: Stages and ATP Production.pdf")).toBe("Cellular Respiration Stages and ATP Production.pdf");
    expect(safePdfName("a/b\\c")).toBe("a b c.pdf");
    expect(safePdfName("")).toBe("note.pdf");
  });
});

describe("29: the IPC handler", () => {
  function setup() {
    const handlers = new Map();
    const ipcMain = { handle: (ch, fn) => handlers.set(ch, fn) };
    const e = fakeElectron();
    const app = { getPath: (name) => (name === "documents" ? dir : name === "temp" ? dir : "") };
    const log = vi.fn();
    registerPdfExport({ ipcMain, app, isAppPage: (url) => url.startsWith("http://127.0.0.1:41763"), log, ...e });
    return { handler: handlers.get(SAVE_PDF_CHANNEL), e, log };
  }
  const from = (url) => ({ senderFrame: { url }, sender: {} });

  it("saves for the app's own page", async () => {
    const { handler } = setup();
    const r = await handler(from("http://127.0.0.1:41763/notes/1/editor"), { html: "<p>x</p>", fileName: "x.pdf" });
    expect(r.ok).toBe(true);
  });

  it("refuses any other page, and an empty page", async () => {
    const { handler, e } = setup();
    expect((await handler(from("https://example.com/"), { html: "<p>x</p>", fileName: "x.pdf" })).ok).toBe(false);
    expect((await handler(from("http://127.0.0.1:41763/"), { html: "", fileName: "x.pdf" })).ok).toBe(false);
    expect(e.dialog.showSaveDialog).not.toHaveBeenCalled();
  });

  it("a failure is written to the crash log and answered with plain words", async () => {
    const { handler, e, log } = setup();
    e.dialog.showSaveDialog.mockRejectedValueOnce(new Error("boom"));
    const r = await handler(from("http://127.0.0.1:41763/"), { html: "<p>x</p>", fileName: "x.pdf" });
    expect(r).toEqual({ ok: false, error: "NitroAI could not save the PDF. Please try again." });
    expect(log).toHaveBeenCalledWith("pdf-export-failed", expect.any(Error));
  });
});
