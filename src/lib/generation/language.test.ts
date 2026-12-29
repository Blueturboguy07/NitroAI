// @vitest-environment jsdom
/* Report 5e31256e: a French document became an English note, because the
   language setting was "English" for everybody and nobody could change it.
   Every generator now follows the setting; the start value is the language
   of the document. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CompletionOptions, Engine, StructuredOptions } from "../engine/types";
import { Repo } from "../db";
import { memoryStore } from "../db/memory";
import { getEnginePrefs, updateEnginePrefs } from "../prefs";
import type { Note } from "../types";
import {
  chatAnswer,
  generateExplainerScript,
  generateFlashcards,
  generateNoteBody,
  generatePodcastScript,
  generateQuiz,
} from "./index";
import { createNoteFromSources } from "./pipeline";

const FRENCH = "La photosynthèse est le processus par lequel les plantes fabriquent leur nourriture.";

function recorder() {
  const systems: string[] = [];
  const engine: Engine = {
    mode: "cloud",
    capabilities: () => ({ chat: true, transcription: true, tts: true, embeddings: true }),
    async complete(opts: CompletionOptions) {
      systems.push(opts.system ?? "");
      return "# Titre\n\nTexte.";
    },
    async structured<T>(opts: StructuredOptions<T>) {
      systems.push(opts.system ?? "");
      return {
        topics: ["Lumière"],
        cards: [],
        questions: [{ type: "true_false", question: "Vrai ?", options: ["True", "False"], correctIndex: 0 }],
        lines: [],
        slides: [{ title: "Titre", bullets: [], narration: "Texte." }],
      } as T;
    },
    validate: async () => {},
    transcribe: vi.fn(),
    tts: vi.fn(),
    embed: vi.fn(),
  };
  return { engine, systems };
}

const note: Note = {
  id: "n1",
  title: "Photosynthèse",
  sourceKind: "text",
  sourceText: FRENCH,
  // An old note: written in English from a French document.
  blocks: [{ id: "b1", type: "paragraph", text: "Plants make their food." }],
  createdAt: 0,
  updatedAt: 0,
  lastOpenedAt: 0,
};

async function everyGenerator(engine: Engine) {
  await createNoteFromSources({ repo: new Repo(memoryStore()), engine, inputs: [{ kind: "text", text: FRENCH }] });
  await generateFlashcards(engine, note);
  await generateQuiz(engine, note);
  await chatAnswer(engine, note, [], "?");
  await generatePodcastScript(engine, note);
  await generateExplainerScript(engine, note);
}

beforeEach(() => localStorage.clear());

describe("the language of everything that is generated", () => {
  it("start value: a French source never gets 'Write in English'; every prompt asks for the document's language", async () => {
    const { engine, systems } = recorder();
    await everyGenerator(engine);
    // note, title, topics, cards, quiz, chat, podcast, explainer
    expect(systems).toHaveLength(8);
    for (const s of systems) {
      expect(s).not.toMatch(/write in English/i);
      expect(s).toContain("main language of the source material");
    }
  });

  it("the three note prompts follow the setting on a long document", async () => {
    const { engine, systems } = recorder();
    await generateNoteBody(engine, `${FRENCH}\n\n`.repeat(500));
    expect(systems.length).toBeGreaterThan(2);
    for (const s of systems) expect(s).toContain("main language of the source material");
  });

  it("a chosen language is asked for by every generator, also English", async () => {
    for (const language of ["German", "English"]) {
      updateEnginePrefs({ language, languageChosen: true } as never);
      const { engine, systems } = recorder();
      await everyGenerator(engine);
      expect(systems).toHaveLength(8);
      for (const s of systems) expect(s).toContain(`in ${language}`);
    }
  });

  it("chat answers in the language of the question first", async () => {
    const { engine, systems } = recorder();
    await chatAnswer(engine, note, [], "¿Qué es la fotosíntesis?");
    expect(systems[0]).toContain("language of the person's question");
  });

  it("study tools of an old note see a sample of the original document", async () => {
    const { engine, systems } = recorder();
    await generateFlashcards(engine, note);
    for (const s of systems) expect(s).toContain(FRENCH);
  });

  it("the quiz keeps True and False in English, in that order, in every language", async () => {
    const { engine, systems } = recorder();
    await generateQuiz(engine, note);
    expect(systems[0]).toContain('["True","False"], in this order and in English');
  });
});

describe("the stored setting", () => {
  it("an old stored 'English' (nobody could choose it) becomes 'Same as the document'; a later real choice stays", () => {
    localStorage.setItem("nitroai.prefs", JSON.stringify({ mode: "local", onboarded: true, language: "English" }));
    expect(getEnginePrefs().language).toBe("auto");
    updateEnginePrefs({ language: "English", languageChosen: true } as never);
    expect(getEnginePrefs().language).toBe("English");
    expect(getEnginePrefs().mode).toBe("local");
  });
});
