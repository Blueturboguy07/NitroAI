/* ffmpeg for "Explainer video" (explainer.mjs) and "Trim the solve-time
 * gaps" (lecture.mjs).
 *
 * A home computer often has no ffmpeg. In v0.2.12 the explainer then failed
 * AFTER the paid voice was recorded. Now NitroAI gets ffmpeg by itself, with
 * the same rules as yt-dlp (ytdlp.mjs):
 *
 *   Lookup order: env NITROAI_FFMPEG → the ffmpeg already on this computer
 *   (PATH and the usual install folders) → the pinned file in binDir, which
 *   is downloaded when it is missing.
 *
 *   - ONE build is pinned here: release b6.1.1 of eugeneware/ffmpeg-static
 *     (GPL static builds). For each platform the .gz (size + SHA-256, the
 *     sha256 "digest" GitHub shows for the asset) AND the gunzipped file
 *     (size + SHA-256) are pinned. "latest" is never downloaded.
 *   - The file is kept at a versioned path, bin/ffmpeg-6.1.1[.exe], mode
 *     0755. Any other ffmpeg* file in binDir (an old version, a partial
 *     download) is deleted (cleanOldFfmpeg).
 *   - The SHA-256 is checked after the download and before EVERY run
 *     (checkBeforeRun, from runFfmpeg and videoEncoder in lecture.mjs). A
 *     file that does not match is deleted and downloaded again next time.
 *   - One download at a time per folder.
 *   - The Mac app is a universal build: the file is picked from
 *     process.platform and process.arch at run time (an Intel Mac gets
 *     darwin-x64). The darwin-arm64 file is ad-hoc signed by its linker, so
 *     macOS runs it; a download by Node has no quarantine flag, so there is
 *     no Gatekeeper dialog.
 *   - After a download, the file must answer `-version` as ffmpeg before it
 *     is used, so a file that cannot run here fails in the "prepare" step,
 *     before anything is paid.
 *
 * To update: pick a new tag of eugeneware/ffmpeg-static, read each asset's
 * size and digest with `gh api repos/eugeneware/ffmpeg-static/releases/tags/<tag>`,
 * download each .gz once to get the size and SHA-256 of the gunzipped file,
 * and change FFMPEG_RELEASE / FFMPEG_VERSION.
 */

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { gunzipSync } from "node:zlib";
import { isVerified } from "./ytdlp.mjs";

const execFileP = promisify(execFile);
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;

export const FFMPEG_RELEASE = "b6.1.1";
export const FFMPEG_VERSION = "6.1.1";
/* gzSize/gzSha256: the asset as GitHub serves it. size/sha256: the file
   after gunzip, the one that is saved and run. Note: the darwin-arm64 file
   of this release says "ffmpeg version 6.0" (the project ships a 6.0 build
   for Apple silicon); it has every encoder NitroAI uses (libx264,
   h264_videotoolbox, aac, libmp3lame). */
export const FFMPEG_FILES = {
  "darwin-arm64": {
    asset: "ffmpeg-darwin-arm64.gz",
    gzSize: 19246198,
    gzSha256: "8923876afa8db5585022d7860ec7e589af192f441c56793971276d450ed3bbfa",
    size: 45568216,
    sha256: "a90e3db6a3fd35f6074b013f948b1aa45b31c6375489d39e572bea3f18336584",
  },
  "darwin-x64": {
    asset: "ffmpeg-darwin-x64.gz",
    gzSize: 25296431,
    gzSha256: "929b375c1182d956c51f7ac25e0b2b0411fb01f6f407aa15c9758efeb4242106",
    size: 78862176,
    sha256: "ebdddc936f61e14049a2d4b549a412b8a40deeff6540e58a9f2a2da9e6b18894",
  },
  "linux-x64": {
    asset: "ffmpeg-linux-x64.gz",
    gzSize: 29354986,
    gzSha256: "bfe8a8fc511530457b528c48d77b5737527b504a3797a9bc4866aeca69c2dffa",
    size: 79826272,
    sha256: "e7e7fb30477f717e6f55f9180a70386c62677ef8a4d4d1a5d948f4098aa3eb99",
  },
  "linux-arm64": {
    asset: "ffmpeg-linux-arm64.gz",
    gzSize: 25568691,
    gzSha256: "754a678672298bc68156adff58aa7385a592c2b30b1d0ae8750c45c915c4bac0",
    size: 51134160,
    sha256: "6bb182d0d75d23028db82e9e4f723ca69b853d055698486e6984ddb2c06fb8ce",
  },
  "win32-x64": {
    asset: "ffmpeg-win32-x64.gz",
    gzSize: 29581307,
    gzSha256: "8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77",
    size: 82797568,
    sha256: "04e1307997530f9cf2fe35cba2ca7e8875ca91da02f89d6c7243df819c94ad00",
  },
};

/* The words when this computer has no ffmpeg and NitroAI cannot get one
   (no pinned file for this platform). explainer.mjs says "Making a video". */
export const NEEDS_FFMPEG_MESSAGE =
  "Trimming a video needs ffmpeg on this computer. Install it (Mac: brew install ffmpeg. Windows: winget install ffmpeg. Linux: sudo apt install ffmpeg), then try again.";

/* An ffmpeg problem in words. code: "needs_ffmpeg" (none here, and none to
   get), "ffmpeg_download" (the download failed or did not match),
   "ffmpeg_broken" (the file does not run here), "ffmpeg_changed" (the file
   changed on disk and was deleted). */
export class FfmpegError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "FfmpegError";
    this.code = code;
  }
}

/* The pinned file for this machine, or null when there is none:
   { version, release, asset, gzSize, gzSha256, size, sha256, url, name }. */
export function ffmpegPin(platform = process.platform, arch = process.arch) {
  const file = FFMPEG_FILES[`${platform}-${arch}`];
  if (!file) return null;
  return {
    version: FFMPEG_VERSION,
    release: FFMPEG_RELEASE,
    ...file,
    url: `https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_RELEASE}/${file.asset}`,
    name: `ffmpeg-${FFMPEG_VERSION}${platform === "win32" ? ".exe" : ""}`,
  };
}

/* Delete every ffmpeg file in `dir` that is not the pinned one: other
   versions and partial downloads. Returns the names it deleted. */
export function cleanOldFfmpeg(dir, pin = ffmpegPin()) {
  const removed = [];
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return removed;
  }
  for (const name of names) {
    if (pin && name === pin.name) continue;
    if (!/^ffmpeg([-_.].*)?$/i.test(name)) continue;
    try {
      fs.rmSync(path.join(dir, name), { force: true, recursive: true });
      removed.push(name);
    } catch {
      /* in use or gone; never run anyway */
    }
  }
  return removed;
}

/* ---- ffmpeg on this computer -------------------------------------------- */

let foundFfmpeg = null;

/* The full path of a working ffmpeg, or null. Looks at NITROAI_FFMPEG, then
   the PATH folders, then the usual install folders (a packaged Mac app does
   not get the shell's PATH). A relative PATH entry is never used. Only a
   file that answers `-version` as ffmpeg counts. */
export async function findFfmpeg({ env = process.env, platform = process.platform } = {}) {
  const cache = env === process.env; // tests pass their own env
  if (cache && foundFfmpeg && fs.existsSync(foundFfmpeg)) return foundFfmpeg;
  const exe = platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
  const dirs = String(env.PATH ?? env.Path ?? "").split(path.delimiter);
  if (platform === "win32") {
    if (env.LOCALAPPDATA) dirs.push(path.join(env.LOCALAPPDATA, "Microsoft", "WinGet", "Links"));
    if (env.ProgramData) dirs.push(path.join(env.ProgramData, "chocolatey", "bin"));
    if (env.USERPROFILE) dirs.push(path.join(env.USERPROFILE, "scoop", "shims"));
    dirs.push("C:\\ffmpeg\\bin");
  } else {
    dirs.push("/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/opt/local/bin", "/snap/bin");
  }
  const files = [env.NITROAI_FFMPEG, ...dirs.map((d) => (d ? path.join(d, exe) : ""))];
  const seen = new Set();
  for (const file of files) {
    if (!file || !path.isAbsolute(file) || seen.has(file)) continue;
    seen.add(file);
    if (await answersVersion(file)) {
      if (cache) foundFfmpeg = file;
      return file;
    }
  }
  return null;
}

async function answersVersion(file) {
  try {
    if (!fs.statSync(file).isFile()) return false;
    const { stdout } = await execFileP(file, ["-version"], { timeout: 10_000, windowsHide: true });
    return /^ffmpeg version /.test(stdout);
  } catch {
    return false; // not there, not ffmpeg, or it does not run here
  }
}

/* ---- the pinned file ------------------------------------------------------ */

/* path → pin of every pinned file ensureFfmpeg handed out. checkBeforeRun
   checks these again before each run. */
const managed = new Map();
/* path → stamp of a pinned file that answered `-version` (once per file). */
const runs = new Map();

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/* Before EVERY run of `bin`: a pinned file must still match its SHA-256
   (an unchanged file is not hashed again, see ytdlp.mjs isVerified). A file
   that changed is deleted, and this throws. Another ffmpeg (on this
   computer, or a test's) is not checked. */
export async function checkBeforeRun(bin) {
  const pin = managed.get(bin);
  if (!pin) return;
  if (await isVerified(bin, pin)) return;
  managed.delete(bin);
  runs.delete(bin);
  throw new FfmpegError("The video tool (ffmpeg) changed on this computer, so NitroAI deleted it. Try again: NitroAI gets it again.", "ffmpeg_changed");
}

/* The .gz from GitHub, checked, gunzipped and checked again. Reads no more
   than the pinned size. Throws FfmpegError in words; nothing is saved. */
async function downloadPinned(pin, fetchImpl, signal) {
  const failed = (why) => new FfmpegError(`NitroAI could not get the video tool (ffmpeg): ${why}. Check your internet connection, then try again.`, "ffmpeg_download");
  const mismatch = () => new FfmpegError("The video tool (ffmpeg) download did not match its SHA-256. Nothing was saved. Try again later.", "ffmpeg_download");
  const stop = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
  let res;
  try {
    res = await fetchImpl(pin.url, { headers: { "user-agent": "NitroAI" }, redirect: "follow", signal: signal ? AbortSignal.any([signal, stop]) : stop });
  } catch (err) {
    signal?.throwIfAborted();
    throw failed(err instanceof Error ? err.message : "no connection");
  }
  if (!res.ok) throw failed(`the server answered ${res.status}`);
  const chunks = [];
  let total = 0;
  try {
    const reader = res.body.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > pin.gzSize) {
        await reader.cancel().catch(() => {});
        throw mismatch();
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof FfmpegError) throw err;
    signal?.throwIfAborted();
    throw failed(err instanceof Error ? err.message : "the download stopped");
  }
  const gz = Buffer.concat(chunks);
  if (gz.length !== pin.gzSize || sha256(gz) !== pin.gzSha256) throw mismatch();
  let bytes;
  try {
    // One byte over the pinned size is enough to know it is wrong.
    bytes = gunzipSync(gz, { maxOutputLength: pin.size + 1 });
  } catch {
    throw mismatch();
  }
  if (bytes.length !== pin.size || sha256(bytes) !== pin.sha256) throw mismatch();
  return bytes;
}

const inflight = new Map();

/* The pinned ffmpeg in `dir`, downloaded and checked when it is missing or
   does not match. One at a time per folder: a second call must not delete
   the first call's partial download. `opts` (tests): pin, fetchImpl. */
export function ensurePinnedFfmpeg(dir, opts = {}) {
  const pin = opts.pin === undefined ? ffmpegPin() : opts.pin;
  if (!pin || !dir) return Promise.reject(new FfmpegError(NEEDS_FFMPEG_MESSAGE, "needs_ffmpeg"));
  const key = path.resolve(dir);
  const run = (inflight.get(key) ?? Promise.resolve()).catch(() => {}).then(() => pinnedOnce(dir, pin, opts));
  inflight.set(key, run);
  return run;
}

async function pinnedOnce(dir, pin, opts) {
  fs.mkdirSync(dir, { recursive: true });
  cleanOldFfmpeg(dir, pin);
  const bin = path.join(dir, pin.name);
  if (!(await isVerified(bin, pin))) {
    const bytes = await downloadPinned(pin, opts.fetchImpl ?? fetch, opts.signal);
    const tmp = path.join(dir, `${pin.name}.${process.pid}.download`);
    try {
      fs.writeFileSync(tmp, bytes, { mode: 0o755 });
      fs.chmodSync(tmp, 0o755); // the umask may have taken bits away
      fs.renameSync(tmp, bin);
    } catch (err) {
      fs.rmSync(tmp, { force: true });
      throw err;
    }
    if (!(await isVerified(bin, pin))) throw new FfmpegError("The video tool (ffmpeg) changed on disk after the download. Try again.", "ffmpeg_download");
  }
  // It must run here before anything paid is started.
  const st = fs.statSync(bin);
  const stamp = `${st.size}:${st.mtimeMs}:${st.ctimeMs}:${st.ino}`;
  if (runs.get(bin) !== stamp) {
    if (!(await answersVersion(bin))) {
      throw new FfmpegError("NitroAI got the video tool (ffmpeg), but it does not start on this computer. Install ffmpeg yourself (Mac: brew install ffmpeg. Windows: winget install ffmpeg. Linux: sudo apt install ffmpeg), then try again.", "ffmpeg_broken");
    }
    runs.set(bin, stamp);
  }
  managed.set(bin, pin);
  return bin;
}

/* ---- the one door for the routes ---------------------------------------- */

/* The ffmpeg to use, in the lookup order above: this computer's ffmpeg
   first, else the pinned file (downloaded once). Throws FfmpegError.
   `opts` (tests): find (a stand-in for findFfmpeg), pin, fetchImpl; signal. */
export async function ensureFfmpeg(binDir, opts = {}) {
  const onComputer = await (opts.find ?? findFfmpeg)();
  if (onComputer) return onComputer;
  return ensurePinnedFfmpeg(binDir, opts);
}

/* Without downloading or deleting anything: { ffmpeg, canDownload,
   downloadBytes }. ffmpeg: there is one to use now. canDownload: NitroAI
   can get the pinned file (this platform has one, and there is a binDir).
   downloadBytes: the size of that download when it is still needed. */
export async function ffmpegStatus(binDir, opts = {}) {
  const pin = opts.pin === undefined ? ffmpegPin() : opts.pin;
  const canDownload = !!(pin && binDir);
  if (await (opts.find ?? findFfmpeg)()) return { ffmpeg: true, canDownload, downloadBytes: 0 };
  let have = false;
  if (canDownload) {
    try {
      have = fs.statSync(path.join(binDir, pin.name)).size === pin.size;
    } catch {
      have = false;
    }
  }
  return { ffmpeg: have, canDownload, downloadBytes: have || !canDownload ? 0 : pin.gzSize };
}

/* What a route handler uses: { status(), ensure({ signal }) }. `ffmpeg`
   (tests) fixes the answer: a path, or null for "none here, and none to
   get". `tool` (tests): { find, pin, fetchImpl } for ensureFfmpeg. */
export function ffmpegSource({ binDir, ffmpeg, tool = {} } = {}) {
  if (ffmpeg !== undefined) {
    return {
      status: async () => ({ ffmpeg: !!ffmpeg, canDownload: false, downloadBytes: 0 }),
      ensure: async () => {
        if (!ffmpeg) throw new FfmpegError(NEEDS_FFMPEG_MESSAGE, "needs_ffmpeg");
        return ffmpeg;
      },
    };
  }
  return {
    status: () => ffmpegStatus(binDir, tool),
    ensure: ({ signal } = {}) => ensureFfmpeg(binDir, { ...tool, signal }),
  };
}

/* The words for an ensure failure. `what` starts the "needs ffmpeg"
   sentence ("Trimming a video" or "Making a video"). */
export function ffmpegErrorText(err, what = "Trimming a video") {
  if (err instanceof FfmpegError && err.code === "needs_ffmpeg") return NEEDS_FFMPEG_MESSAGE.replace("Trimming a video", what);
  return err instanceof Error && err.message ? err.message : "NitroAI could not get the video tool (ffmpeg). Try again.";
}
