import { afterEach, describe, expect, it, vi } from "vitest";
import { capTokens, chunkByTokens, estimateTokens } from "./generation/chunk";
import { generatePodcastScript, tidyExplainerSlides } from "./generation/index";
import { ingestDocx } from "./ingest/docx";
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
  it("cuts a long explainer narration at a sentence end", () => {
    const [slide] = tidyExplainerSlides([{ title: "题", narration: sentence.repeat(100) }]);
    expect(slide.narration.endsWith("。")).toBe(true);
  });
});
