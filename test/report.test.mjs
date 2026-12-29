/* "Report a Bug" (electron/electron-report.cjs, electron/publik-report.js). The report goes to a
   server on this computer, with a pretended Electron. Nothing here talks to publikhq.com. */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import http from "node:http";
import Module, { createRequire } from "node:module";
import { describe, it } from "vitest";
import { APP_SLUG } from "../server/publik.mjs";

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");

describe("Report a Bug", () => {
  it("both windows have the button, with the slug of the publik module", () => {
    assert.ok(read("electron/publik-report.js").includes(`const APP_SLUG = "${APP_SLUG}"`));
    for (const preload of ["electron/main-preload.cjs", "electron/publik-gate-preload.cjs"]) {
      assert.match(read(preload), /exposeInMainWorld\("publikReportBridge"/);
    }
    assert.match(read("electron/publik-gate.mjs"), /PublikReport\.mount\(/);
    assert.match(read("src/lib/report.ts"), /PublikReport\.mount\(/);
    assert.match(read("src/lib/report.ts"), /PublikReport\.step\(/);
    assert.match(read("electron/main.mjs"), /report\.setupReport\(\{ slug: APP_SLUG/);
  });

  it("the report goes out with the slug, the version and the install key", async () => {
    const ipcMain = Object.assign(new EventEmitter(), { handle: (_name, run) => { ipcMain.send = run; } });
    const app = Object.assign(new EventEmitter(), { getName: () => "NitroAI", getVersion: () => "9.9.9", whenReady: () => new Promise(() => {}) });
    const load = Module._load;
    Module._load = (name, ...more) => (name === "electron" ? { app, ipcMain, net: { fetch }, Menu: class { static setApplicationMenu() {} } } : load(name, ...more));
    process.getSystemVersion ??= () => "15.6";
    const { setupReport } = createRequire(import.meta.url)("../electron/electron-report.cjs");
    Module._load = load;

    let got;
    const server = http.createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const form = await new Response(Buffer.concat(chunks), { headers: { "content-type": request.headers["content-type"] } }).formData();
      got = { url: request.url, key: request.headers.authorization, slug: form.get("appSlug"), version: form.get("appVersion"), surface: form.get("surface") };
      response.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}');
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      setupReport({ slug: APP_SLUG, key: () => "pk_test", url: `http://127.0.0.1:${server.address().port}/api/report` });
      const answer = await ipcMain.send({ senderFrame: {} }, { description: "The note does not open.", screenshots: [] });
      assert.equal(answer.ok, true);
      assert.deepEqual(got, { url: "/api/report", key: "Bearer pk_test", slug: "nitroai", version: "9.9.9", surface: "in_app" });
    } finally {
      server.close();
    }
  });
});
