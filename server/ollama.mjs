/* Ollama lifecycle manager — the "just works" local engine.
 *
 * A non-technical user should never install or start Ollama by hand. When (and
 * ONLY when) they choose the local engine, the shell provisions it:
 *   1. if Ollama is already answering on its port, use it as-is — nothing to
 *      install. Otherwise find an existing `ollama` binary, else download the
 *      official standalone build into the app's data dir
 *   2. start `ollama serve` (with CORS opened to the app origin), and keep a
 *      handle so it's torn down on quit
 *   3. pull the default chat + embedding models, streaming progress
 *
 * Nothing here runs for cloud/BYO-key users — the shell calls provision() only
 * on the local-mode selection.
 */

import { spawn, execFile, execFileSync } from "node:child_process";
import { killTree } from "./children.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileP = promisify(execFile);

const HOST = "127.0.0.1";
const PORT = 11434;
export const OLLAMA_URL = `http://${HOST}:${PORT}`;
export const DEFAULT_CHAT_MODEL = "qwen2.5:3b";
export const DEFAULT_EMBED_MODEL = "nomic-embed-text";

let serveProc = null; // the `ollama serve` we spawned, if any

/* A marker written once the local engine has been fully provisioned. Its
   presence lets the shell restart Ollama on later launches WITHOUT re-running
   the whole flow — and only ever for users who actually chose local. */
function markerPath(binDir) {
  return path.join(binDir, ".provisioned");
}
export function isProvisioned(binDir) {
  try {
    return fs.existsSync(markerPath(binDir));
  } catch {
    return false;
  }
}

/* The official standalone macOS archive: a .tgz holding the `ollama` binary
   plus its runtime libraries (llama-server, libggml-*). We extract the whole
   thing so the binary can find its libs. */
const OLLAMA_DARWIN_TGZ =
  "https://github.com/ollama/ollama/releases/latest/download/ollama-darwin.tgz";

/* The way out when we can't install Ollama for the user. Every failure of the
   automatic path must end with this, so the setup modal ("Try again" /
   "Cancel") is never a dead end that just shows a status code. The modal
   shows the address as a link. After a manual install, "Try again" finds the
   running Ollama (blind test r2: a reopen is not needed). */
export const MANUAL_INSTALL_HINT = "Install Ollama from https://ollama.com/download, then press Try again.";

/* `detail` (an HTTP status, or a network error) is kept for bug reports, but it
   is never the whole message — the user needs to know what to DO. */
function downloadFailed(detail) {
  return new Error(
    "Couldn't download the local AI runtime automatically. This is usually a temporary " +
      "network problem, or GitHub (where the download is hosted) being briefly unavailable, " +
      `so "Try again" often works. Otherwise: ${MANUAL_INSTALL_HINT} (Details: ${detail}.)`,
  );
}

/* Fetch the archive, retrying once after a short backoff. The failures seen in
   the wild have been transient — a flaky connection, or GitHub momentarily
   refusing the release redirect — and a second attempt usually succeeds. */
async function fetchArchive(onLog) {
  let detail = "unknown error";
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(OLLAMA_DARWIN_TGZ, { headers: { "user-agent": "NitroAI" } });
      if (res.ok) return res;
      detail = `HTTP ${res.status}`;
    } catch (err) {
      detail = err instanceof Error ? err.message : String(err);
    }
    if (attempt === 1) {
      onLog?.("The download did not start. Trying once more…");
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  throw downloadFailed(detail);
}

/* Where Ollama actually lands, by absolute path. PATH alone is not enough: an
   app launched from Finder or Spotlight inherits launchd's minimal PATH
   (/usr/bin:/bin:/usr/sbin:/sbin), NOT the user's shell PATH, so `which ollama`
   finds nothing even when Ollama is plainly installed. Covered here:
     /opt/homebrew/bin  Homebrew on Apple Silicon
     /usr/local/bin     Homebrew on Intel, and the symlink Ollama.app offers to
                        create on first launch
     Ollama.app/Contents/Resources/ollama  the official app's own CLI, which is
                        there even when the user declined that symlink
     /usr/bin/ollama    where every Linux distro package puts it (pacman, apt,
                        dnf). A packaged AppImage started from a desktop
                        launcher gets the session PATH, but that is not
                        guaranteed — and without this entry a machine with
                        Ollama plainly installed reports "not installed",
                        because none of the paths above exist on Linux. */
function knownInstallPaths() {
  if (process.platform === "win32") return [];
  const found = ["/opt/homebrew/bin/ollama", "/usr/local/bin/ollama", "/usr/bin/ollama"];
  if (process.platform === "darwin") {
    for (const apps of ["/Applications", path.join(os.homedir(), "Applications")]) {
      found.push(path.join(apps, "Ollama.app", "Contents", "Resources", "ollama"));
    }
  }
  return found;
}

/* Locate an ollama binary: PATH first, then the well-known install locations
   (Homebrew / official installer), then our own downloaded copy. Returns null
   if none exists yet. */
async function findBinary(binDir) {
  try {
    const { stdout } = await execFileP(process.platform === "win32" ? "where" : "which", ["ollama"]);
    const p = stdout.split("\n")[0].trim();
    if (p && fs.existsSync(p)) return p;
  } catch {
    /* not on PATH */
  }
  for (const p of knownInstallPaths()) {
    if (fs.existsSync(p)) return p;
  }
  const local = path.join(binDir, process.platform === "win32" ? "ollama.exe" : "ollama");
  return fs.existsSync(local) ? local : null;
}

/* Download + unpack the official macOS build into binDir. Windows/Linux users
   are steered to the official installer (see the message below), which is why
   provision() only auto-downloads on macOS. */
async function downloadBinary(binDir, onLog) {
  fs.mkdirSync(binDir, { recursive: true });
  if (process.platform !== "darwin") {
    throw new Error(`NitroAI can install the local AI program by itself only on a Mac for now. ${MANUAL_INSTALL_HINT}`);
  }
  // The whole first setup is about 2.4 GB: this program (about 0.2 GB in
  // December 2026), then the AI model (1.9 GB) and a search model (0.3 GB).
  onLog?.("Downloading the local AI program (Ollama, about 200 MB). The AI model comes next.");
  const res = await fetchArchive(onLog);
  const tgz = path.join(binDir, "ollama-darwin.tgz");
  fs.writeFileSync(tgz, Buffer.from(await res.arrayBuffer()));
  onLog?.("Unpacking the local AI program…");
  // The archive expands to `ollama` plus its support libraries, all in binDir.
  // Use the absolute path — a Finder-launched signed app gets a minimal PATH
  // that may not resolve a bare `tar`. /usr/bin/tar is always present on macOS.
  try {
    execFileSync("/usr/bin/tar", ["xzf", tgz, "-C", binDir]);
  } catch (err) {
    // Almost always a truncated/partial download — same dead end for the user.
    fs.rmSync(tgz, { force: true });
    const why = String(err?.stderr ?? err?.message ?? err).trim().split("\n")[0];
    throw downloadFailed(`the archive couldn't be unpacked — ${why}`);
  }
  fs.rmSync(tgz, { force: true });
  const bin = path.join(binDir, "ollama");
  if (!fs.existsSync(bin)) {
    throw downloadFailed("the archive didn't contain the expected files");
  }
  fs.chmodSync(bin, 0o755);
  return bin;
}

export async function isServing() {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

/* How long the start of the AI program may take. Blind test r2: the first
   start on a Mac took more than the old 20 s (a freshly downloaded program
   is checked by macOS first), the setup failed, and "Try again" then worked.
   A program that stops at once still fails at once (`hasExited`). */
export const START_WAIT_MS = 90_000;

export async function waitUntilServing(timeoutMs = START_WAIT_MS, hasExited = () => false) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await isServing()) return true;
    // Stopped: one last look (another copy may hold the port), then give up.
    if (hasExited()) return isServing();
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

/* Start `ollama serve` if nothing is already answering on the port. CORS is
   opened so the app's webview (a different origin) can reach the API. */
export async function ensureServing(bin, appOrigin, onLog) {
  if (await isServing()) return; // an existing instance (e.g. the desktop app) is fine
  onLog?.("Starting the local AI program…");
  let exited = false;
  const proc = spawn(bin, ["serve"], {
    env: {
      ...process.env,
      OLLAMA_HOST: `${HOST}:${PORT}`,
      OLLAMA_ORIGINS: appOrigin ? `${appOrigin},app://*,tauri://*` : "*",
    },
    stdio: "ignore",
    detached: false,
  });
  serveProc = proc;
  const ended = () => {
    exited = true;
    if (serveProc === proc) serveProc = null;
  };
  proc.on("exit", ended);
  proc.on("error", ended); // the program could not start at all
  if (!(await waitUntilServing(START_WAIT_MS, () => exited))) {
    throw new Error(
      exited
        ? "The local AI program (Ollama) stopped right after it started. Press Try again."
        : `The local AI program (Ollama) did not answer within ${START_WAIT_MS / 1000} seconds. Press Try again.`,
    );
  }
}

/* All model tags Ollama currently has pulled, e.g. ["qwen2.5:3b", "llama3.1:8b"].
   Empty array (not a throw) when Ollama isn't reachable, so callers can use it
   unconditionally. This is what lets the UI offer a picker over models the user
   already downloaded instead of only ever knowing about our one hardcoded default. */
export async function listModels() {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) return [];
    const body = await res.json();
    return (body.models ?? []).map((m) => m.name).filter(Boolean);
  } catch {
    return [];
  }
}

/* `name` matches a pulled tag either bare ("qwen2.5:3b") or Ollama's own
   ":latest"-suffixed form. */
function modelsInclude(models, name) {
  return models.includes(name) || models.includes(`${name}:latest`);
}

async function hasModel(name) {
  return modelsInclude(await listModels(), name);
}

/* Pull a model, forwarding Ollama's streamed progress lines to onProgress as
   { model, status, percent }. Resolves when the pull is complete. Talks to the
   running server over HTTP, so it needs no binary of its own. */
async function pullModel(name, onProgress) {
  if (await hasModel(name)) {
    onProgress?.({ model: name, status: "already installed", percent: 100 });
    return;
  }
  // Use the HTTP API so we get structured progress rather than a TTY bar.
  const res = await fetch(`${OLLAMA_URL}/api/pull`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: name, stream: true }),
  });
  if (!res.ok || !res.body) throw new Error(`Couldn't pull ${name} (${res.status})`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      let j;
      try {
        j = JSON.parse(line);
      } catch {
        continue;
      }
      if (j.error) throw new Error(j.error);
      const percent = j.total ? Math.round(((j.completed ?? 0) / j.total) * 100) : undefined;
      onProgress?.({ model: name, status: j.status ?? "pulling", percent });
    }
  }
  onProgress?.({ model: name, status: "ready", percent: 100 });
}

/* Full provisioning for the local engine. Idempotent and safe to call every
   time local mode is active — it no-ops when everything is already present.
   `emit(event)` streams human-readable progress to the UI. */
export async function provision({ binDir, appOrigin, models, emit } = {}) {
  const chat = models?.chat ?? DEFAULT_CHAT_MODEL;
  const embed = models?.embed ?? DEFAULT_EMBED_MODEL;
  const log = (message) => emit?.({ phase: "log", message });

  /* A user who already has Ollama RUNNING needs no binary at all — everything
     below this point speaks to it over HTTP. Asking the server first means we
     never install a second copy for someone who was already set up. */
  if (!(await isServing())) {
    let bin = await findBinary(binDir);
    if (!bin) {
      emit?.({ phase: "installing", message: "Downloading the local AI program…" });
      bin = await downloadBinary(binDir, log);
    }
    emit?.({ phase: "starting", message: "Starting the local AI program…" });
    await ensureServing(bin, appOrigin, log);
  }

  for (const model of [chat, embed]) {
    emit?.({ phase: "pulling", model, message: `Downloading model ${model}…` });
    await pullModel(model, (p) =>
      emit?.({ phase: "pulling", model: p.model, percent: p.percent, message: p.status }),
    );
  }
  if (binDir) {
    try {
      fs.writeFileSync(markerPath(binDir), new Date().toISOString());
    } catch {
      /* non-fatal — worst case setup re-runs (fast) next launch */
    }
  }
  emit?.({ phase: "ready", message: "Local AI is ready." });
  return { chat, embed, url: OLLAMA_URL };
}

/* Launch-time restart: if this machine has been provisioned for local use,
   make sure `ollama serve` is running again (it's killed on quit). No model
   pulls, no work for cloud users — a no-op unless the marker exists. */
export async function ensureServingIfProvisioned(binDir, appOrigin) {
  if (!isProvisioned(binDir)) return false;
  if (await isServing()) return true;
  const bin = await findBinary(binDir);
  if (!bin) return false;
  try {
    await ensureServing(bin, appOrigin);
    return true;
  } catch {
    return false;
  }
}

/* Report current provisioning state without changing anything — lets the UI
   decide whether to show a "set up local AI" flow.
   `chatModel`/`embedModel` are the models the CALLER actually wants (normally
   the user's previously-chosen or already-pulled model from prefs), not
   necessarily our shipped defaults — checking against the hardcoded default
   here is what used to make the app re-demand a download every launch for
   anyone using a different (or bigger) model. `models` is every tag Ollama
   already has, so the UI can offer a picker over real, already-downloaded
   models instead of only ever knowing about one. */
export async function status(binDir, chatModel = DEFAULT_CHAT_MODEL, embedModel = DEFAULT_EMBED_MODEL) {
  const bin = await findBinary(binDir);
  const serving = await isServing();
  const models = serving ? await listModels() : [];
  return {
    installed: !!bin,
    serving,
    hasChatModel: modelsInclude(models, chatModel),
    hasEmbedModel: modelsInclude(models, embedModel),
    models,
  };
}

/* Stop the serve process we started (called on app quit). An Ollama the user
   was already running independently is left untouched. */
export function shutdown() {
  if (serveProc) {
    // The whole tree: on Windows a plain kill() leaves the model runner that
    // `ollama serve` started.
    killTree(serveProc);
    serveProc = null;
  }
}
