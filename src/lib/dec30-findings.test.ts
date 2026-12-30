import { afterEach, describe, expect, it, vi } from "vitest";
import { capTokens, chunkByTokens, estimateTokens } from "./generation/chunk";
import { generatePodcastScript, tidyExplainerSlides } from "./generation/index";
import { ingestDocx } from "./ingest/docx";
import { AnthropicEngine } from "./engine/anthropic";
import { LocalEngine } from "./engine/local";
import type { Engine } from "./engine/types";
import type { Note } from "./types";

vi.mock("mammoth", () => ({ extractRawText: async () => ({ value: "\n\n  \n" }) }));
afterEach(() => vi.unstubAllGlobals());

const note = { id: "n", title: "t", sourceText: "Water boils.", blocks: [] } as unknown as Note;
const podcastOf = (lines: unknown[]) =>
  generatePodcastScript({ structured: async () => ({ lines }) } as unknown as Engine, note, "short", "English");

describe("podcast", () => {
  it("drops a line with no words", async () => {
    const p = await podcastOf([{ speaker: "host", text: "Hi.", spoken: "Hi." }, { speaker: "guest", text: "  ", spoken: "" }]);
    expect(p.script.map((l) => l.text)).toEqual(["Hi."]);
  });
  it("saves nothing when no line has words", async () => {
    await expect(podcastOf([{ speaker: "host", text: "", spoken: "" }])).rejects.toThrow(/no podcast script/i);
  });
});

it("says that a Word file with only pictures has no text", async () => {
  await expect(ingestDocx(new File(["x"], "scan.docx"))).rejects.toThrow('"scan.docx" has no text');
});

describe("Ollama refuses", () => {
  const ask = () => new LocalEngine(undefined, "llama9").complete({ messages: [{ role: "user", content: "hi" }] });
  it("shows Ollama's own reason", async () => {
    vi.stubGlobal("fetch", async () => new Response('{"error":"model \'llama9\' not found"}', { status: 404 }));
    await expect(ask()).rejects.toThrow("Ollama refused: model 'llama9' not found");
  });
  it("shows a reason that comes inside the stream", async () => {
    vi.stubGlobal("fetch", async () => new Response('{"error":"model requires more system memory"}\n'));
    await expect(ask()).rejects.toThrow("Ollama refused: model requires more system memory");
  });
});

describe("Chinese and Japanese texts", () => {
  const sentence = "光合作用把光能变成化学能。";
  const long = sentence.repeat(2000); // 26,000 characters, about as many tokens
  it("counts one token for each character", () => {
    expect(estimateTokens(sentence)).toBe(sentence.length);
  });
  it("cuts chunks at the end of a sentence and within the budget", () => {
    const chunks = chunkByTokens(long, 6000);
    for (const c of chunks) {
      expect(estimateTokens(c)).toBeLessThanOrEqual(6000);
      expect(c.endsWith("。")).toBe(true);
    }
  });
  it("caps study text at the token limit", () => {
    expect(estimateTokens(capTokens(long, 8000))).toBeLessThanOrEqual(8000);
  });
  it("keeps the budget in a text that is part English and part Chinese, and loses nothing", () => {
    const mixed = "Plants use light to make sugar. ".repeat(4000) + "\n\n" + long;
    const chunks = chunkByTokens(mixed, 6000);
    expect(Math.max(...chunks.map(estimateTokens))).toBeLessThanOrEqual(6000);
    expect(chunks.join("").replace(/\s+/g, "")).toBe(mixed.replace(/\s+/g, ""));
  });
  it("fills the study limit when the text starts in English", () => {
    const study = "Plants use light to make sugar. ".repeat(500) + long;
    expect(estimateTokens(capTokens(study, 8000))).toBe(8000);
  });
  it("puts no space between Chinese sentences", () => {
    expect(chunkByTokens(long, 6000).join("")).toBe(long);
  });
  it("cuts a long explainer narration at a sentence end", () => {
    const [slide] = tidyExplainerSlides([{ title: "题", narration: sentence.repeat(100) }]);
    expect(slide.narration.endsWith("。")).toBe(true);
  });
});

it("notes with an own Claude key do not ask for a model that Anthropic closed", async () => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const { model } = JSON.parse(String(init.body));
    asked.push(model);
    return new Response(JSON.stringify({ type: "error", error: { type: "not_found_error", message: `model: ${model}` } }), { status: 404 });
  });
  await expect(new AnthropicEngine("k").complete({ messages: [{ role: "user", content: "hi" }], tier: "strong", temperature: 0.4 })).rejects.toThrow();
  // platform.claude.com/docs/en/about-claude/model-deprecations: retired are 3.x, Sonnet 4 and 4.5, Opus 4 and 4.1.
  expect(asked[0]).not.toMatch(/claude-(3|sonnet-4(-5|-0|-20)|opus-4(-1|-0|-20))/);
});
