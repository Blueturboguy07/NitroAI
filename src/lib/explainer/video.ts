/* The explainer video of a note: script → voice → slides → one .mp4.

   Cheap path only: the script is ONE call on the fast tier
   (generateExplainerScript), the voice is the app's text-to-speech call
   (the same one as the podcast), the slides are drawn in this window, and
   the local server's ffmpeg joins them (POST /api/explainer/render).

   The voice is paid per character, so two rules (blind test of v0.2.12:
   users paid for the voice, the render then failed for want of ffmpeg, and
   they paid again on each retry):
   - The local server gets ffmpeg FIRST (POST /api/explainer/prepare). When
     it cannot, the job stops before any text-to-speech call.
   - The clips of the last script stay in memory for the session, so a retry
     after a failed render does not record (and pay for) them again. */

import type { Engine } from "../engine/types";
import type { ExplainerSlide } from "../types";
import { DEFAULT_VOICES, synthesizeExplainerAudio } from "../generation";
import { localFetch } from "../localApi";
import { videoToolText } from "../ingest/lecture";
import { slideToPng } from "./slides";

export const NO_VIDEO_SERVER_MESSAGE =
  "Making a video needs the NitroAI desktop app (or `npm run preview`). This page has no local server to build the video.";

const VOICE = DEFAULT_VOICES.host;
const FORMAT = "mp3";

/* Recorded clips. Key: the exact text sent to text-to-speech + the voice
   settings. Only the clips of the last script are kept (at most 12). */
const clips = new Map<string, Blob>();

function clipKey(slide: ExplainerSlide): string {
  return JSON.stringify([slide.narration, VOICE, FORMAT]);
}

/* True when every slide of this script has its voice already: a new try
   does not pay for the voice again. */
export function hasVoiceClips(slides: ExplainerSlide[]): boolean {
  return slides.length > 0 && slides.every((s) => clips.has(clipKey(s)));
}

/* Tests: forget every clip. */
export function forgetVoiceClips(): void {
  clips.clear();
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export interface BuildHooks {
  onProgress?: (message: string) => void;
  signal?: AbortSignal;
  /* Tests: a stand-in for the canvas. */
  draw?: (slide: ExplainerSlide, index: number, total: number) => Promise<Blob>;
}

/* JSON from the local server, or null when the answer is not the local
   server's (a static site answers with its HTML page). */
async function localJson<T>(path: string, init: RequestInit, signal?: AbortSignal): Promise<{ res: Response; body: T } | null> {
  let res: Response;
  try {
    res = await localFetch(path, { ...init, signal });
  } catch (err) {
    if (signal?.aborted) throw err;
    return null;
  }
  if (!(res.headers.get("content-type") ?? "").includes("application/json")) return null;
  return { res, body: (await res.json()) as T };
}

/* Make sure the local server has ffmpeg: it downloads it once when this
   computer has none. Throws in words when it cannot. No paid call here. */
export async function prepareVideoTool(hooks: Pick<BuildHooks, "onProgress" | "signal"> = {}): Promise<void> {
  const status = await localJson<{ ffmpeg?: boolean; canDownload?: boolean; downloadBytes?: number }>("/api/explainer/status", {}, hooks.signal);
  if (!status || !status.res.ok) throw new Error(NO_VIDEO_SERVER_MESSAGE);
  if (status.body.ffmpeg !== true && status.body.canDownload === true) hooks.onProgress?.(videoToolText(status.body.downloadBytes));
  const prepared = await localJson<{ ok?: boolean; error?: string }>("/api/explainer/prepare", { method: "POST" }, hooks.signal);
  if (!prepared) throw new Error(NO_VIDEO_SERVER_MESSAGE);
  if (!prepared.res.ok || prepared.body.ok !== true) {
    throw new Error(prepared.body.error || "NitroAI could not get the video tool (ffmpeg). Try again.");
  }
}

/* One clip per slide. A clip this session already paid for is used again. */
async function recordVoice(engine: Engine, slides: ExplainerSlide[], hooks: BuildHooks): Promise<Blob[]> {
  const keys = slides.map(clipKey);
  // An older script's clips are not needed any more.
  for (const key of [...clips.keys()]) if (!keys.includes(key)) clips.delete(key);
  const out: Blob[] = [];
  for (let i = 0; i < slides.length; i++) {
    let clip = clips.get(keys[i]);
    if (!clip) {
      hooks.onProgress?.(`Recording the voice… ${i + 1} of ${slides.length}`);
      [clip] = await synthesizeExplainerAudio(engine, [slides[i]], { voice: VOICE, signal: hooks.signal });
      clips.set(keys[i], clip);
    }
    out.push(clip);
  }
  return out;
}

/* Get the video tool, record the voice, draw the slides, and have the local
   server join them. Returns the video's id on the local server and its
   length. */
export async function buildExplainerVideo(engine: Engine, slides: ExplainerSlide[], hooks: BuildHooks = {}): Promise<{ id: string; seconds: number }> {
  const draw = hooks.draw ?? slideToPng;
  // First: no text-to-speech call when the video cannot be made here.
  await prepareVideoTool(hooks);
  hooks.signal?.throwIfAborted();
  const voice = await recordVoice(engine, slides, hooks);
  hooks.onProgress?.("Drawing the slides…");
  const body: { slides: { png: string; audio: string }[] } = { slides: [] };
  for (let i = 0; i < slides.length; i++) {
    body.slides.push({ png: await toBase64(await draw(slides[i], i, slides.length)), audio: await toBase64(voice[i]) });
  }
  hooks.signal?.throwIfAborted();

  hooks.onProgress?.("Building the video…");
  const made = await localJson<{ id?: string; seconds?: number; error?: string }>("/api/explainer/render", { method: "POST", body: JSON.stringify(body) }, hooks.signal);
  if (!made) throw new Error(NO_VIDEO_SERVER_MESSAGE);
  if (!made.res.ok || !made.body.id) throw new Error(made.body.error || "The video could not be made.");
  return { id: made.body.id, seconds: Number(made.body.seconds) || 0 };
}
