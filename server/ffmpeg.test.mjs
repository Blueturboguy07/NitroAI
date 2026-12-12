/* ffmpeg.mjs: the pinned ffmpeg download (as yt-dlp), and the routes that
 * use it: /api/explainer/status, /api/explainer/prepare, the render, and
 * the lecture status + trim. No network: fetch is a stand-in that serves a
 * small gzipped shell script that answers `-version` as ffmpeg. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import {
  FFMPEG_FILES,
  FfmpegError,
  checkBeforeRun,
  cleanOldFfmpeg,
  ensureFfmpeg,
  ensurePinnedFfmpeg,
  ffmpegPin,
  ffmpegStatus,
} from "./ffmpeg.mjs";
import { runFfmpeg } from "./lecture.mjs";
import { startServer } from "./httpServer.mjs";

const sha = (b) => createHash("sha256").update(b).digest("hex");
const APP = { "x-nitroai-app": "1" };
const JSON_APP = { ...APP, "content-type": "application/json" };
const ID = "0123456789abcdef0123456789abcdef";

/* The stand-in "ffmpeg": a shell script, so the -version check really runs. */
const BIN = Buffer.from("#!/bin/sh\necho 'ffmpeg version 6.1.1-test Copyright (c) the FFmpeg developers'\n");
const GZ = gzipSync(BIN);
function pinFor(bin = BIN, gz = gzipSync(bin)) {
  return {
    version: "6.1.1",
    release: "b6.1.1",
    asset: "ffmpeg-test.gz",
    gzSize: gz.length,
    gzSha256: sha(gz),
    size: bin.length,
    sha256: sha(bin),
    url: "https://github.invalid/ffmpeg-test.gz",
    name: "ffmpeg-6.1.1",
  };
}
const PIN = pinFor();

/* fetch stand-in: serves `bytes` (default: the good .gz) and counts calls. */
function server(bytes = GZ, status = 200) {
  const fetchImpl = vi.fn(async () => new Response(status === 200 ? new Uint8Array(bytes) : "nope", { status }));
  return fetchImpl;
}
const noFfmpegHere = async () => null;

let root;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "nitroai-ffmpeg-test-"));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("the pin table", () => {
  it("picks the file by platform and arch at run time (an Intel Mac gets darwin-x64); .exe on Windows", () => {
    expect(ffmpegPin("darwin", "arm64")).toMatchObject({ asset: "ffmpeg-darwin-arm64.gz", name: "ffmpeg-6.1.1", url: "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-darwin-arm64.gz" });
    expect(ffmpegPin("darwin", "x64")).toMatchObject({ asset: "ffmpeg-darwin-x64.gz", name: "ffmpeg-6.1.1" });
    expect(ffmpegPin("darwin", "x64").sha256).not.toBe(ffmpegPin("darwin", "arm64").sha256);
    expect(ffmpegPin("linux", "x64")).toMatchObject({ asset: "ffmpeg-linux-x64.gz", name: "ffmpeg-6.1.1" });
    expect(ffmpegPin("linux", "arm64")).toMatchObject({ asset: "ffmpeg-linux-arm64.gz" });
    expect(ffmpegPin("win32", "x64")).toMatchObject({ asset: "ffmpeg-win32-x64.gz", name: "ffmpeg-6.1.1.exe" });
    // No pinned file: the user installs ffmpeg (the old message).
    expect(ffmpegPin("win32", "arm64")).toBe(null);
    expect(ffmpegPin("freebsd", "x64")).toBe(null);
  });

  it("every pin has the .gz and the gunzipped file, each with a size and a SHA-256", () => {
    expect(Object.keys(FFMPEG_FILES).sort()).toEqual(["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64", "win32-x64"]);
    for (const [key, f] of Object.entries(FFMPEG_FILES)) {
      expect(f.asset, key).toBe(`ffmpeg-${key}.gz`);
      expect(f.gzSha256, key).toMatch(/^[a-f0-9]{64}$/);
      expect(f.sha256, key).toMatch(/^[a-f0-9]{64}$/);
      expect(f.gzSize, key).toBeGreaterThan(15_000_000);
      expect(f.size, key).toBeGreaterThan(f.gzSize);
    }
  });
});

describe("the download", () => {
  it("a good file: downloaded once, gunzipped, checked, saved as bin/ffmpeg-6.1.1 with mode 0755, and it runs", async () => {
    const fetchImpl = server();
    const bin = await ensurePinnedFfmpeg(root, { pin: PIN, fetchImpl });
    expect(bin).toBe(path.join(root, "ffmpeg-6.1.1"));
    expect(fs.readFileSync(bin)).toEqual(BIN);
    if (process.platform !== "win32") expect(fs.statSync(bin).mode & 0o777).toBe(0o755);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toBe(PIN.url);
    // Already there and unchanged: no second download.
    expect(await ensurePinnedFfmpeg(root, { pin: PIN, fetchImpl })).toBe(bin);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fs.readdirSync(root)).toEqual(["ffmpeg-6.1.1"]);
  });

  it("a .gz with the wrong SHA-256 (same size), a .gz of the wrong size, a bad gzip, and a good .gz of the wrong file: refused, nothing saved", async () => {
    const wrongSha = Buffer.from(GZ);
    wrongSha[wrongSha.length - 9] ^= 0xff;
    const wrongFile = gzipSync(Buffer.from("#!/bin/sh\necho 'not the pinned file'\n"));
    const cases = [
      ["wrong sha", wrongSha, PIN],
      ["too large", Buffer.concat([GZ, Buffer.from("x")]), PIN],
      ["too small", GZ.subarray(0, GZ.length - 1), PIN],
      // The .gz matches its pin, but what is inside does not.
      ["wrong inside", wrongFile, { ...PIN, gzSize: wrongFile.length, gzSha256: sha(wrongFile) }],
      // Not gzip at all (the .gz pin matches these bytes).
      ["not gzip", BIN, { ...PIN, gzSize: BIN.length, gzSha256: sha(BIN) }],
    ];
    for (const [what, bytes, pin] of cases) {
      const err = await ensurePinnedFfmpeg(root, { pin, fetchImpl: server(bytes) }).catch((e) => e);
      expect(err, what).toBeInstanceOf(FfmpegError);
      expect(err.code, what).toBe("ffmpeg_download");
      expect(err.message, what).toMatch(/did not match its SHA-256\. Nothing was saved/);
      expect(fs.readdirSync(root), what).toEqual([]);
    }
  });

  it("a server error or no connection: an error in words, nothing saved", async () => {
    let err = await ensurePinnedFfmpeg(root, { pin: PIN, fetchImpl: server(GZ, 503) }).catch((e) => e);
    expect(err.message).toBe("NitroAI could not get the video tool (ffmpeg): the server answered 503. Check your internet connection, then try again.");
    err = await ensurePinnedFfmpeg(root, { pin: PIN, fetchImpl: async () => { throw new TypeError("fetch failed"); } }).catch((e) => e);
    expect(err.message).toMatch(/^NitroAI could not get the video tool \(ffmpeg\): fetch failed\./);
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it("a file that changed on disk is deleted and fetched again; checkBeforeRun refuses it before a run", async () => {
    const fetchImpl = server();
    const bin = await ensurePinnedFfmpeg(root, { pin: PIN, fetchImpl });
    await expect(checkBeforeRun(bin)).resolves.toBeUndefined();

    // Same size, other bytes (an attacker's file).
    fs.writeFileSync(bin, Buffer.from(BIN.toString().replace("6.1.1-test", "6.1.1-evil")));
    await expect(checkBeforeRun(bin)).rejects.toMatchObject({ code: "ffmpeg_changed" });
    expect(fs.existsSync(bin)).toBe(false);
    // The next ensure downloads it again.
    expect(await ensurePinnedFfmpeg(root, { pin: PIN, fetchImpl })).toBe(bin);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fs.readFileSync(bin)).toEqual(BIN);

    // runFfmpeg (lecture.mjs) checks it before every run, too.
    fs.writeFileSync(bin, Buffer.from(BIN.toString().replace("6.1.1-test", "6.1.1-evil")));
    await expect(runFfmpeg(bin, ["-version"])).rejects.toMatchObject({ code: "ffmpeg_changed" });
    expect(fs.existsSync(bin)).toBe(false);

    // A changed file found at the start is replaced at once.
    fs.writeFileSync(bin, "something else");
    expect(await ensurePinnedFfmpeg(root, { pin: PIN, fetchImpl })).toBe(bin);
    expect(fs.readFileSync(bin)).toEqual(BIN);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("old versions and partial downloads are deleted; other files stay", async () => {
    for (const name of ["ffmpeg", "ffmpeg-6.0", "ffmpeg-6.1.1.123.download", "ffmpeg.exe", "yt-dlp-2026.10.26", "ollama", "ffprobe"]) {
      fs.writeFileSync(path.join(root, name), "x");
    }
    fs.writeFileSync(path.join(root, "ffmpeg-6.1.1"), BIN);
    expect(cleanOldFfmpeg(root, PIN).sort()).toEqual(["ffmpeg", "ffmpeg-6.0", "ffmpeg-6.1.1.123.download", "ffmpeg.exe"]);
    expect(fs.readdirSync(root).sort()).toEqual(["ffmpeg-6.1.1", "ffprobe", "ollama", "yt-dlp-2026.10.26"]);
  });

  it("one download at a time per folder: two calls at once fetch once", async () => {
    const fetchImpl = server();
    const [a, b] = await Promise.all([ensurePinnedFfmpeg(root, { pin: PIN, fetchImpl }), ensurePinnedFfmpeg(root, { pin: PIN, fetchImpl })]);
    expect(a).toBe(b);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("a matching file that does not run on this computer: refused before use (ffmpeg_broken)", async () => {
    const notRunnable = Buffer.from("\x7fELF this is not a program for this computer");
    const pin = pinFor(notRunnable);
    const err = await ensurePinnedFfmpeg(root, { pin, fetchImpl: server(gzipSync(notRunnable)) }).catch((e) => e);
    expect(err.code).toBe("ffmpeg_broken");
    expect(err.message).toMatch(/does not start on this computer/);
  });

  it("the lookup order: this computer's ffmpeg first (no download); else the pinned file; no pin or no folder: needs_ffmpeg", async () => {
    const fetchImpl = server();
    expect(await ensureFfmpeg(root, { find: async () => "/usr/local/bin/ffmpeg", pin: PIN, fetchImpl })).toBe("/usr/local/bin/ffmpeg");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await ensureFfmpeg(root, { find: noFfmpegHere, pin: PIN, fetchImpl })).toBe(path.join(root, "ffmpeg-6.1.1"));
    await expect(ensureFfmpeg(root, { find: noFfmpegHere, pin: null, fetchImpl })).rejects.toMatchObject({ code: "needs_ffmpeg" });
    await expect(ensureFfmpeg(undefined, { find: noFfmpegHere, pin: PIN, fetchImpl })).rejects.toMatchObject({ code: "needs_ffmpeg" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("ffmpegStatus downloads and deletes nothing", async () => {
    const fetchImpl = server();
    expect(await ffmpegStatus(root, { find: noFfmpegHere, pin: PIN })).toEqual({ ffmpeg: false, canDownload: true, downloadBytes: PIN.gzSize });
    expect(await ffmpegStatus(root, { find: async () => "/x/ffmpeg", pin: PIN })).toEqual({ ffmpeg: true, canDownload: true, downloadBytes: 0 });
    expect(await ffmpegStatus(root, { find: noFfmpegHere, pin: null })).toEqual({ ffmpeg: false, canDownload: false, downloadBytes: 0 });
    expect(await ffmpegStatus(undefined, { find: noFfmpegHere, pin: PIN })).toEqual({ ffmpeg: false, canDownload: false, downloadBytes: 0 });
    await ensurePinnedFfmpeg(root, { pin: PIN, fetchImpl });
    expect(await ffmpegStatus(root, { find: noFfmpegHere, pin: PIN })).toEqual({ ffmpeg: true, canDownload: true, downloadBytes: 0 });
    expect(fs.readdirSync(root)).toEqual(["ffmpeg-6.1.1"]);
  });
});

describe("the routes", () => {
  let app;
  let jobs;
  afterEach(async () => {
    if (app) await new Promise((r) => app.server.close(r));
    app = null;
  });

  const binDir = () => path.join(root, "bin");
  async function start({ explainer = {}, lecture = {}, withMedia = true } = {}) {
    const distDir = path.join(root, "dist");
    fs.mkdirSync(distDir, { recursive: true });
    fs.writeFileSync(path.join(distDir, "index.html"), "<html></html>");
    jobs = [];
    const render = async (job) => (jobs.push(job), { id: ID, seconds: 3 });
    const trim = async (job) => (jobs.push(job), { id: ID, title: "T", transcript: "words", hasAudio: false, usedTranscript: true, summary: { originalSeconds: 10, trimmedSeconds: 8, cuts: 1 } });
    app = await startServer({
      distDir,
      binDir: binDir(),
      mediaDir: withMedia ? path.join(root, "lectures") : undefined,
      port: 0,
      explainer: { render, ...explainer },
      lecture: { trim, ...lecture },
    });
    return app.url;
  }
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]).toString("base64");
  const MP3 = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(200)]).toString("base64");

  it("explainer status → prepare (downloads once) → status says ready → the render gets the pinned ffmpeg", async () => {
    const fetchImpl = server();
    const base = await start({ explainer: { ffmpegTool: { find: noFfmpegHere, pin: PIN, fetchImpl } } });
    let res = await fetch(`${base}/api/explainer/status`, { headers: APP });
    expect(await res.json()).toEqual({ ffmpeg: false, canDownload: true, downloadBytes: PIN.gzSize });
    expect(fetchImpl).not.toHaveBeenCalled(); // a GET never downloads

    res = await fetch(`${base}/api/explainer/prepare`, { method: "POST", headers: JSON_APP, body: "{}" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fs.readdirSync(binDir())).toEqual(["ffmpeg-6.1.1"]);

    res = await fetch(`${base}/api/explainer/status`, { headers: APP });
    expect(await res.json()).toEqual({ ffmpeg: true, canDownload: true, downloadBytes: 0 });

    res = await fetch(`${base}/api/explainer/render`, { method: "POST", headers: JSON_APP, body: JSON.stringify({ slides: [{ png: PNG, audio: MP3 }] }) });
    expect(res.status).toBe(200);
    expect(jobs[0].ffmpeg).toBe(path.join(binDir(), "ffmpeg-6.1.1"));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("prepare: a download that does not match is 502 { ok: false } in words; no ffmpeg and none to get is 503 needs_ffmpeg", async () => {
    let base = await start({ explainer: { ffmpegTool: { find: noFfmpegHere, pin: { ...PIN, gzSha256: "0".repeat(64) }, fetchImpl: server() } } });
    let res = await fetch(`${base}/api/explainer/prepare`, { method: "POST", headers: JSON_APP, body: "{}" });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ ok: false, code: "ffmpeg_download", error: "The video tool (ffmpeg) download did not match its SHA-256. Nothing was saved. Try again later." });
    expect(fs.existsSync(path.join(binDir(), "ffmpeg-6.1.1"))).toBe(false);
    await new Promise((r) => app.server.close(r));

    base = await start({ explainer: { ffmpeg: null } });
    res = await fetch(`${base}/api/explainer/prepare`, { method: "POST", headers: JSON_APP, body: "{}" });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, code: "needs_ffmpeg", error: expect.stringMatching(/^Making a video needs ffmpeg on this computer\. Install it/) });
    res = await fetch(`${base}/api/explainer/status`, { headers: APP });
    expect(await res.json()).toEqual({ ffmpeg: false, canDownload: false, downloadBytes: 0 });
    await new Promise((r) => app.server.close(r));

    // A platform with no pinned file and no ffmpeg: the same 503.
    base = await start({ explainer: { ffmpegTool: { find: noFfmpegHere, pin: null } } });
    res = await fetch(`${base}/api/explainer/prepare`, { method: "POST", headers: JSON_APP, body: "{}" });
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("needs_ffmpeg");
    await new Promise((r) => app.server.close(r));

    // No folder for videos: prepare says no before anything is paid.
    base = await start({ explainer: { ffmpeg: "/x/ffmpeg" }, withMedia: false });
    res = await fetch(`${base}/api/explainer/prepare`, { method: "POST", headers: JSON_APP, body: "{}" });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, error: "This server has no folder for videos." });
  });

  it("status and prepare sit behind the guard, and take only their own method", async () => {
    const fetchImpl = server();
    const base = await start({ explainer: { ffmpegTool: { find: noFfmpegHere, pin: PIN, fetchImpl } } });
    expect((await fetch(`${base}/api/explainer/status`)).status).toBe(403);
    expect((await fetch(`${base}/api/explainer/prepare`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(403);
    expect((await fetch(`${base}/api/explainer/prepare`, { method: "POST", headers: { ...JSON_APP, origin: "https://evil.example" }, body: "{}" })).status).toBe(403);
    expect((await fetch(`${base}/api/explainer/prepare`, { headers: APP })).status).toBe(405);
    expect((await fetch(`${base}/api/explainer/status`, { method: "POST", headers: JSON_APP, body: "{}" })).status).toBe(405);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("lecture: no ffmpeg here but one to get → status has no message; the trim gets ffmpeg first (a 'tool' line), then runs with it", async () => {
    const fetchImpl = server();
    const base = await start({ lecture: { ffmpegTool: { find: noFfmpegHere, pin: PIN, fetchImpl } } });
    let res = await fetch(`${base}/api/lecture/status`, { headers: APP });
    expect(await res.json()).toMatchObject({ ffmpeg: false, canDownload: true, downloadBytes: PIN.gzSize, message: null });
    expect(fetchImpl).not.toHaveBeenCalled();

    res = await fetch(`${base}/api/lecture/trim`, { method: "POST", headers: JSON_APP, body: JSON.stringify({ url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }) });
    const text = await res.text();
    const events = text.split("\n\n").filter(Boolean).map((b) => JSON.parse(b.slice(6)));
    expect(events[0]).toEqual({ phase: "tool", progress: 0, bytes: PIN.gzSize });
    expect(events[events.length - 1]).toMatchObject({ phase: "done", id: ID });
    expect(jobs[0].ffmpeg).toBe(path.join(binDir(), "ffmpeg-6.1.1"));
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    res = await fetch(`${base}/api/lecture/status`, { headers: APP });
    expect(await res.json()).toMatchObject({ ffmpeg: true, message: null });
  });

  it("lecture: a failed download ends the trim with an error event in words, and the trim never runs", async () => {
    const base = await start({ lecture: { ffmpegTool: { find: noFfmpegHere, pin: PIN, fetchImpl: server(GZ, 404) } } });
    const res = await fetch(`${base}/api/lecture/trim`, { method: "POST", headers: JSON_APP, body: JSON.stringify({ url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }) });
    const events = (await res.text()).split("\n\n").filter(Boolean).map((b) => JSON.parse(b.slice(6)));
    expect(events.map((e) => e.phase)).toEqual(["tool", "error"]);
    expect(events[1].message).toMatch(/^NitroAI could not get the video tool \(ffmpeg\): the server answered 404\./);
    expect(jobs).toEqual([]);
  });

  it("startup deletes old and partial ffmpeg files from binDir", async () => {
    fs.mkdirSync(binDir(), { recursive: true });
    fs.writeFileSync(path.join(binDir(), "ffmpeg-6.1.1.999.download"), "partial");
    fs.writeFileSync(path.join(binDir(), "ffmpeg-5.0"), "old");
    await start({ explainer: { ffmpeg: "/x/ffmpeg" } });
    expect(fs.readdirSync(binDir())).toEqual([]);
  });
});
