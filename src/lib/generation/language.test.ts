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
  generateTitle,
} from "./index";
import { createNoteFromSources } from "./pipeline";

// One sentence: too short for the app to be sure of the language.
const FRENCH = "La photosynthèse est le processus par lequel les plantes fabriquent leur nourriture.";
const LONG_FRENCH = `${FRENCH} Les feuilles sont vertes et elles ont besoin de lumière dans la journée.\n\n`.repeat(4);

/* `requests`: all that the model reads (system and messages); `last`: the
   last message only. */
function recorder() {
  const requests: string[] = [];
  const last: string[] = [];
  const record = (opts: Pick<CompletionOptions, "system" | "messages">) => {
    requests.push([opts.system, ...opts.messages.map((m) => m.content)].join("\n"));
    last.push(opts.messages.at(-1)!.content);
  };
  const engine: Engine = {
    mode: "cloud",
    capabilities: () => ({ chat: true, transcription: true, tts: true, embeddings: true }),
    async complete(opts: CompletionOptions) {
      record(opts);
      return "# Titre\n\nTexte.";
    },
    async structured<T>(opts: StructuredOptions<T>) {
      record(opts);
      return {
        topics: ["Lumière"],
        cards: [],
        questions: [{ type: "true_false", question: "Vrai ?", options: ["True", "False"], correctIndex: 0 }],
        lines: [{ speaker: "host", text: "Bonjour.", spoken: "Bonjour." }],
        slides: [{ title: "Titre", bullets: [], narration: "Texte." }],
      } as T;
    },
    validate: async () => {},
    transcribe: vi.fn(),
    tts: vi.fn(),
    embed: vi.fn(),
  };
  return { engine, requests, last };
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

async function everyGenerator(engine: Engine, sourceText = FRENCH) {
  const old = { ...note, sourceText };
  await createNoteFromSources({ repo: new Repo(memoryStore()), engine, inputs: [{ kind: "text", text: sourceText }] });
  await generateFlashcards(engine, old);
  await generateQuiz(engine, old);
  await chatAnswer(engine, old, [], "?");
  await generatePodcastScript(engine, old);
  await generateExplainerScript(engine, old);
}

beforeEach(() => localStorage.clear());

describe("the language of everything that is generated", () => {
  it("start value: every request names the language of the document, also for an old English note", async () => {
    const { engine, last } = recorder();
    await everyGenerator(engine, LONG_FRENCH);
    // note, title, topics, cards, quiz, chat, podcast, explainer
    expect(last).toHaveLength(8);
    for (const l of last) expect(l).toMatch(/(Write (your whole answer|the title)|answer) in French\./);
  });

  it("start value, language not clear: every request asks for the document's language, never for English", async () => {
    const { engine, requests } = recorder();
    await everyGenerator(engine);
    expect(requests).toHaveLength(8);
    for (const r of requests) {
      expect(r).not.toMatch(/in English(?!, in every language)/i);
      expect(r).toContain("the main language of");
      expect(r).toContain(FRENCH); // the study tools of an old English note see the document too
    }
  });

  it("a long document has one language: also in an English section, and when the sections become one", async () => {
    const { engine, last } = recorder();
    const english = "The leaf is green and it needs the light of the sun for this process.\n\n".repeat(700);
    await generateNoteBody(engine, LONG_FRENCH.repeat(300) + english + LONG_FRENCH.repeat(300));
    expect(last.length).toBeGreaterThan(3);
    expect(last.some((l) => l.includes("The leaf") && !l.includes("photosynthèse"))).toBe(true);
    for (const l of last) expect(l).toMatch(/Write your whole answer in French(\.|: translate everything\.)$/);
  });

  it("a chosen language is asked for by every generator, also English", async () => {
    for (const language of ["German", "English"]) {
      updateEnginePrefs({ language, languageChosen: true } as never);
      const { engine, last } = recorder();
      await everyGenerator(engine, LONG_FRENCH);
      expect(last).toHaveLength(8);
      for (const l of last) expect(l).toMatch(new RegExp(`in ${language}[.:]`));
      // qwen2.5:3b leaves the language of the material only when it must "translate".
      expect(last[0]).toContain(`The material above is in French. Write your whole answer in ${language}: translate everything.`);
    }
  });

  it("chat answers in the language of the question; a bare name or formula gets the document's", async () => {
    const french = { ...note, sourceText: LONG_FRENCH };
    const { engine, requests, last } = recorder();
    await chatAnswer(engine, french, [], "¿Qué es la fotosíntesis?");
    await chatAnswer(engine, french, [], "ATP");
    await chatAnswer(engine, french, [{ id: "m1", noteId: "n1", role: "user", content: "What is it?", at: 0 }], "ATP");
    await chatAnswer(engine, french, [], "什么是光合作用");
    expect(requests[0]).toContain("language of the person's question");
    expect(requests[0]).toContain("or else French.");
    expect(last[0]).toBe("¿Qué es la fotosíntesis?");
    expect(last[1]).toMatch(/^ATP\n\n\(.*answer in French\.\)$/);
    expect(last.slice(2)).toEqual(["ATP", "什么是光合作用"]);
  });

  it("the quiz keeps True and False in English, in that order, in every language", async () => {
    const { engine, requests } = recorder();
    await generateQuiz(engine, note);
    expect(requests[0]).toContain('["True","False"], in this order and in English');
  });

  it("a short title stays whole: French writes a space before ':'", async () => {
    const { engine } = recorder();
    const title = "La photosynthèse : de la lumière à la matière";
    expect(await generateTitle({ ...engine, complete: async () => title }, FRENCH)).toBe(title);
  });

  it("a small model that leaves the topics out still makes cards", async () => {
    const { engine } = recorder();
    const noTopics = { ...engine, structured: async () => ({ cards: [{ topic: "T", front: "Q", back: "R" }] }) } as unknown as Engine;
    expect(await generateFlashcards(noTopics, note)).toHaveLength(1);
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
