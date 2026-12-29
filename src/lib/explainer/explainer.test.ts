/* The explainer video on the page's side: where the text of a slide goes
   (pure: the text measure is a stand-in), and the call that sends the slides
   and the voice to the local server. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SLIDE, drawSlide, layoutSlide, wrapLines, type Measure } from "./slides";
import { buildExplainerVideo, forgetVoiceClips, hasVoiceClips, NO_VIDEO_SERVER_MESSAGE } from "./video";
import type { Engine } from "../engine/types";

afterEach(() => vi.unstubAllGlobals());

/* Every character is half as wide as the font is tall; bold is 10% wider. */
const measure: Measure = (text, px, bold) => text.length * px * 0.5 * (bold ? 1.1 : 1);

describe("wrapLines", () => {
  const m = (t: string) => t.length * 10;
  it("breaks at spaces so that no line is wider than the limit", () => {
    expect(wrapLines("the value a function gets close to", 120, m)).toEqual(["the value a", "function", "gets close", "to"]);
    expect(wrapLines("short", 120, m)).toEqual(["short"]);
    expect(wrapLines("  many   spaces\nhere ", 1000, m)).toEqual(["many spaces here"]);
    expect(wrapLines("", 120, m)).toEqual([]);
  });
  it("a word that is too wide gets its own line and is not dropped", () => {
    expect(wrapLines("a pneumonoultramicroscopic word", 100, m)).toEqual(["a", "pneumonoultramicroscopic", "word"]);
  });
});

describe("drawSlide", () => {
  it("an Arabic slide starts at the right side, an English slide at the left (report 5e31256e)", () => {
    const titleOf = (title: string) => {
      const drawn: { text: string; x: number; direction: string }[] = [];
      const ctx = {
        direction: "", fillRect() {}, beginPath() {}, arc() {}, fill() {},
        measureText: (t: string) => ({ width: t.length * 10 }),
        fillText(text: string, x: number) { drawn.push({ text, x, direction: this.direction }); },
      };
      drawSlide(ctx as unknown as CanvasRenderingContext2D, { title, bullets: [], narration: "" }, 0, 3);
      return drawn[0];
    };
    expect(titleOf("Light")).toMatchObject({ x: SLIDE.margin, direction: "ltr" });
    expect(titleOf("الضوء")).toMatchObject({ x: SLIDE.width - SLIDE.margin, direction: "rtl" });
  });
});

describe("layoutSlide", () => {
  const width = SLIDE.width - 2 * SLIDE.margin;

  it("a short slide uses the full size; every line fits the width", () => {
    const l = layoutSlide({ title: "What is a limit?", bullets: ["The value a function gets close to", "It need not equal the value at the point"], narration: "" }, measure);
    expect(l.title.px).toBe(60);
    expect(l.bulletPx).toBe(36);
    expect(l.title.lines).toEqual(["What is a limit?"]);
    expect(l.bullets.map((b) => b.lines.length)).toEqual([1, 1]);
    expect(l.bullets[1].y).toBeGreaterThan(l.bullets[0].y);
    for (const line of l.title.lines) expect(measure(line, l.title.px, true)).toBeLessThanOrEqual(width);
  });

  it("a full slide (the longest the script may hold) gets smaller text and still ends above the footer", () => {
    const l = layoutSlide({ title: "T".repeat(8) + " word".repeat(14), bullets: Array.from({ length: 4 }, () => "bullet words ".repeat(9).trim()), narration: "" }, measure);
    expect(l.bulletPx).toBeLessThan(36);
    const last = l.bullets[l.bullets.length - 1];
    expect(last.y + last.lines.length * l.bulletLineHeight).toBeLessThanOrEqual(SLIDE.height - 88);
    for (const b of l.bullets) for (const line of b.lines) expect(measure(line, l.bulletPx, false)).toBeLessThanOrEqual(width - 40);
  });

  it("no bullets: only the title", () => {
    expect(layoutSlide({ title: "Summary", bullets: [], narration: "" }, measure).bullets).toEqual([]);
  });
});

describe("buildExplainerVideo", () => {
  const slides = [
    { title: "One", bullets: ["a", "b"], narration: "First words." },
    { title: "Two", bullets: ["c", "d"], narration: "Second words." },
  ];
  const draw = async (_s: unknown, i: number) => new Blob([`png:${i}`]);
  const b64 = (t: string) => btoa(t);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const ID = "a".repeat(32);

  /* text-to-speech that counts its (paid) calls */
  let said: string[];
  const engine = { tts: async (text: string) => (said.push(text), new Blob([`mp3:${text}`])) } as unknown as Engine;

  /* The local server: each route answers from `routes` (default: ffmpeg is
     here, prepare is ok, the render makes a video). Every call is kept. */
  type Seen = { path: string; method?: string; app: string | null; type: string | null; body: unknown };
  function server(routes: Record<string, () => Response> = {}): Seen[] {
    const seen: Seen[] = [];
    const answers: Record<string, () => Response> = {
      "/api/explainer/status": () => json({ ffmpeg: true, canDownload: true, downloadBytes: 0 }),
      "/api/explainer/prepare": () => json({ ok: true }),
      "/api/explainer/render": () => json({ id: ID, seconds: 41.2 }),
      ...routes,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path: string, init?: RequestInit) => {
        const h = new Headers(init?.headers);
        seen.push({ path, method: init?.method, app: h.get("x-nitroai-app"), type: h.get("content-type"), body: init?.body ? JSON.parse(String(init.body)) : undefined });
        return (answers[path] ?? (() => json({ error: "unknown endpoint" }, 404)))();
      }),
    );
    return seen;
  }

  beforeEach(() => {
    said = [];
    forgetVoiceClips();
  });

  it("asks the server for the video tool first, then sends each slide's PNG and voice as base64 JSON with the app header", async () => {
    const seen = server();
    const lines: string[] = [];
    const made = await buildExplainerVideo(engine, slides, { draw, onProgress: (m) => lines.push(m) });
    expect(made).toEqual({ id: ID, seconds: 41.2 });
    expect(seen.map((s) => `${s.method} ${s.path} app=${s.app}`)).toEqual([
      "GET /api/explainer/status app=1",
      "POST /api/explainer/prepare app=1",
      "POST /api/explainer/render app=1",
    ]);
    expect(seen[2]).toMatchObject({
      type: "application/json",
      body: { slides: [{ png: b64("png:0"), audio: b64("mp3:First words.") }, { png: b64("png:1"), audio: b64("mp3:Second words.") }] },
    });
    // ffmpeg is here already: no "getting the video tool" line.
    expect(lines).toEqual(["Recording the voice… 1 of 2", "Recording the voice… 2 of 2", "Drawing the slides…", "Building the video…"]);
    expect(said).toEqual(["First words.", "Second words."]);
  });

  it("no ffmpeg yet: says it gets the video tool (with its size) before the voice", async () => {
    server({ "/api/explainer/status": () => json({ ffmpeg: false, canDownload: true, downloadBytes: 19_246_198 }) });
    const lines: string[] = [];
    await buildExplainerVideo(engine, slides, { draw, onProgress: (m) => lines.push(m) });
    expect(lines[0]).toBe("Getting the video tool (one time, about 19 MB)…");
    expect(lines[1]).toBe("Recording the voice… 1 of 2");
  });

  it("repro (blind test, v0.2.12): with no ffmpeg on the computer, no text-to-speech call is made", async () => {
    const eight = Array.from({ length: 8 }, (_, i) => ({ title: `S${i}`, bullets: [], narration: `Words ${i}.` }));
    const needs = { error: "Making a video needs ffmpeg on this computer.", code: "needs_ffmpeg" };
    const seen = server({
      "/api/explainer/status": () => json({ ffmpeg: false, canDownload: false }),
      "/api/explainer/prepare": () => json({ ok: false, ...needs }, 503),
      "/api/explainer/render": () => json(needs, 503),
    });
    await expect(buildExplainerVideo(engine, eight, { draw })).rejects.toThrow("Making a video needs ffmpeg on this computer.");
    expect(said).toEqual([]);
    expect(seen.map((s) => s.path)).not.toContain("/api/explainer/render");
  });

  it("a failed download of the video tool: its words reach the user, and no text-to-speech call is made", async () => {
    server({
      "/api/explainer/status": () => json({ ffmpeg: false, canDownload: true, downloadBytes: 19_246_198 }),
      "/api/explainer/prepare": () => json({ ok: false, error: "NitroAI could not get the video tool (ffmpeg): the server answered 503. Check your internet connection, then try again.", code: "ffmpeg_download" }, 502),
    });
    await expect(buildExplainerVideo(engine, slides, { draw })).rejects.toThrow(/could not get the video tool/);
    expect(said).toEqual([]);
  });

  it("a static site (no local server): says the desktop app is needed, before any voice", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html></html>", { headers: { "content-type": "text/html" } })));
    await expect(buildExplainerVideo(engine, slides, { draw })).rejects.toThrow(NO_VIDEO_SERVER_MESSAGE);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await expect(buildExplainerVideo(engine, slides, { draw })).rejects.toThrow(NO_VIDEO_SERVER_MESSAGE);
    expect(said).toEqual([]);
  });

  it("a failed render: its words reach the user; the retry uses the recorded clips and pays for no voice again", async () => {
    let renders = 0;
    const seen = server({
      "/api/explainer/render": () => (++renders === 1 ? json({ error: "ffmpeg could not make the video: out of disk space" }, 502) : json({ id: ID, seconds: 9 })),
    });
    expect(hasVoiceClips(slides)).toBe(false);
    await expect(buildExplainerVideo(engine, slides, { draw })).rejects.toThrow("ffmpeg could not make the video: out of disk space");
    expect(said).toEqual(["First words.", "Second words."]);
    expect(hasVoiceClips(slides)).toBe(true);

    const lines: string[] = [];
    expect(await buildExplainerVideo(engine, slides, { draw, onProgress: (m) => lines.push(m) })).toEqual({ id: ID, seconds: 9 });
    expect(said).toEqual(["First words.", "Second words."]); // still two paid calls
    expect(lines).toEqual(["Drawing the slides…", "Building the video…"]);
    const bodies = seen.filter((s) => s.path === "/api/explainer/render").map((s) => s.body);
    expect(bodies[1]).toEqual(bodies[0]); // the same voice bytes
  });

  it("a changed slide records only that slide; an older script's clips are dropped", async () => {
    server();
    await buildExplainerVideo(engine, slides, { draw });
    const edited = [slides[0], { ...slides[1], narration: "Other words." }];
    await buildExplainerVideo(engine, edited, { draw });
    expect(said).toEqual(["First words.", "Second words.", "Other words."]);
    // "Second words." belonged to the older script: it is not kept.
    expect(hasVoiceClips(slides)).toBe(false);
    expect(hasVoiceClips(edited)).toBe(true);
  });

  it("a voice that fails stops the job before the render, and keeps the clips it paid for", async () => {
    const seen = server();
    let calls = 0;
    const flaky = { tts: async (text: string) => { if (++calls === 2) throw new Error("no voice"); said.push(text); return new Blob([`mp3:${text}`]); } } as unknown as Engine;
    await expect(buildExplainerVideo(flaky, slides, { draw })).rejects.toThrow("no voice");
    expect(seen.map((s) => s.path)).not.toContain("/api/explainer/render");
    await buildExplainerVideo(flaky, slides, { draw });
    expect(said).toEqual(["First words.", "Second words."]); // the first slide was not paid twice
  });
});

/* Slides now come in the language of the document; Chinese, Japanese and Thai
   have no spaces, so a whole sentence was one line that left the slide. */
describe("wrapLines without spaces", () => {
  const m = (t: string) => t.length * 10;
  it("breaks Chinese, Japanese and Thai text between characters and drops nothing", () => {
    for (const text of ["光合作用是植物制造食物的过程", "光合成は植物が食べ物を作る仕組みです", "การสังเคราะห์ด้วยแสงของพืช"]) {
      const lines = wrapLines(text, 60, m);
      expect(lines.length).toBeGreaterThan(1);
      for (const line of lines) expect(m(line)).toBeLessThanOrEqual(60);
      expect(lines.join("")).toBe(text);
      // A mark stays with its letter.
      for (const line of lines) expect(line).not.toMatch(/^\p{M}/u);
    }
  });
});
