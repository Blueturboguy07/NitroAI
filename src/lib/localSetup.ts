/* Client side of the "just works" local engine.
 *
 * When the user picks the local engine, the app asks the local server (the
 * desktop shell, or `npm run serve`) to provision Ollama: install it if needed,
 * start it, and pull the default models — streaming progress back. This is the
 * only place that provisioning is triggered, so cloud/BYO-key users never
 * download anything.
 *
 * If no provisioning server is present (a plain static deploy, or `npm run dev`
 * without the server), setup is simply unavailable and the caller proceeds —
 * the local engine then expects a manually-running Ollama, matching how a
 * developer would use it.
 */

import { localFetch } from "./localApi";

export interface LocalSetupEvent {
  phase: "installing" | "starting" | "pulling" | "log" | "ready" | "done" | "error";
  message?: string;
  model?: string;
  percent?: number;
  /* Only present on the terminal "done" event: the models that were actually
     provisioned (the caller's desired models, or the default). This is what a
     caller should persist as the user's chosen model going forward. */
  chat?: string;
  embed?: string;
}

export interface DesiredModels {
  /* Leave unset to mean "the shipped default" — see server/ollama.mjs. Passing
     the user's previously-chosen (or already-pulled) model is what makes
     status/setup respect it instead of only ever knowing our one default. */
  chatModel?: string;
  embedModel?: string;
}

function query(desired?: DesiredModels): string {
  const params = new URLSearchParams();
  if (desired?.chatModel) params.set("chatModel", desired.chatModel);
  if (desired?.embedModel) params.set("embedModel", desired.embedModel);
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

/* Does a provisioning server answer here? Returns its reported status, or null
   when there's no server (so the UI can skip the setup step). `models` is
   every model tag Ollama already has pulled — enough for a picker over real,
   already-downloaded models instead of demanding a fresh download. */
export async function localSetupStatus(desired?: DesiredModels): Promise<{
  installed: boolean;
  serving: boolean;
  hasChatModel: boolean;
  hasEmbedModel: boolean;
  models: string[];
} | null> {
  try {
    const res = await localFetch(`/api/local/status${query(desired)}`, {
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.includes("application/json")) return null; // a static host's SPA fallback
    const body = await res.json();
    return { models: [], ...body };
  } catch {
    return null;
  }
}

/* Run provisioning, forwarding each progress event to `onEvent`. Resolves when
   the local engine is ready; rejects on a reported error. Uses a streamed fetch
   (not EventSource) so it works under the app's strict same-origin setup.
   `desired` pulls a specific model (from a picker, or one already chosen in a
   prior session) instead of always the hardcoded default. */
export async function runLocalSetup(
  onEvent: (e: LocalSetupEvent) => void,
  signal?: AbortSignal,
  desired?: DesiredModels,
): Promise<void> {
  // POST: setup downloads and installs. The server refuses a GET.
  const body: DesiredModels = {};
  if (desired?.chatModel) body.chatModel = desired.chatModel;
  if (desired?.embedModel) body.embedModel = desired.embedModel;
  const res = await localFetch("/api/local/setup", { method: "POST", body: JSON.stringify(body), signal });
  if (!res.ok || !res.body) throw new Error(`Local setup unavailable (${res.status}).`);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let sawTerminal = false;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sep: number;
    while ((sep = buffer.indexOf("\n\n")) !== -1) {
      const chunk = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      const line = chunk.split("\n").find((l) => l.startsWith("data:"));
      if (!line) continue;
      let event: LocalSetupEvent;
      try {
        event = JSON.parse(line.slice(5).trim());
      } catch {
        continue;
      }
      onEvent(event);
      if (event.phase === "error") {
        sawTerminal = true;
        throw new Error(event.message || "Local setup failed.");
      }
      if (event.phase === "done") sawTerminal = true;
    }
  }
  if (!sawTerminal) throw new Error("Local setup ended unexpectedly.");
}

/* ---- Plain words for the setup box ----------------------------------------
   Blind test r2: the box showed Ollama's own lines ("pulling 5ee4f07...",
   "verifying sha256 digest") and model tags, and said "~150 MB" for a setup
   that also downloads a 1.9 GB model. */

/* The shipped models (server/ollama.mjs). */
export const DEFAULT_LOCAL_CHAT_MODEL = "qwen2.5:3b";
export const DEFAULT_LOCAL_EMBED_MODEL = "nomic-embed-text";

/** The desktop app installs the AI program (Ollama) by itself on a Mac only. */
export function isMacComputer(): boolean {
  if (typeof navigator === "undefined") return false;
  if (navigator.platform) return /^Mac/i.test(navigator.platform);
  return /Macintosh|Mac OS X/.test(navigator.userAgent);
}

/** The main line of the box for one setup step. */
export function setupStepText(e: LocalSetupEvent, embedModel = DEFAULT_LOCAL_EMBED_MODEL): string {
  switch (e.phase) {
    case "installing":
      return "Downloading the AI program for this computer…";
    case "starting":
      return "Starting the AI program…";
    case "pulling":
      return e.model && (e.model === embedModel || e.model === `${embedModel}:latest`)
        ? "Downloading a small search model…"
        : "Downloading the AI model…";
    case "ready":
    case "done":
      return "Local AI is ready.";
    default:
      return e.message || "Working…";
  }
}

/** The small line under it: Ollama's download status in plain words. */
export function setupDetailText(e: LocalSetupEvent): string {
  if (e.phase !== "pulling") return "";
  const status = (e.message ?? "").toLowerCase();
  const percent = typeof e.percent === "number" ? ` ${e.percent}%` : "";
  if (status === "already installed") return "Already on this computer.";
  if (status.startsWith("pulling manifest")) return "Getting ready…";
  if (status.startsWith("pulling") || status.startsWith("downloading")) return `Downloading…${percent}`;
  if (status.startsWith("verifying")) return "Checking the download…";
  if (status.startsWith("writing") || status.startsWith("removing")) return "Finishing…";
  if (status === "success" || status === "ready") return "Done.";
  return "";
}

/** How much the first setup downloads, in words. */
export function setupSizeNote(chatModel: string | undefined, mac: boolean): string {
  const isDefault = !chatModel || chatModel === DEFAULT_LOCAL_CHAT_MODEL;
  if (!isDefault) {
    return mac
      ? "The first setup downloads the AI program and the AI model you picked. This can take several minutes."
      : "The first setup downloads the AI model you picked. This can take several minutes.";
  }
  // The runtime ~0.2 GB (Mac only), the default model 1.9 GB, the search model 0.3 GB.
  return mac
    ? "The first setup downloads about 2.4 GB in all: the AI program and the AI model. This can take several minutes."
    : "The first setup downloads about 2.2 GB: the AI model. This can take several minutes.";
}
