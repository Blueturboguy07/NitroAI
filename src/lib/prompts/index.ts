/* Versioned prompt templates + JSON schemas for all generation tasks.
   Structured tasks (flashcards, quiz, podcast) use strict JSON-schema output;
   free-form tasks (notes, chat, title) stream markdown/text. No source citations
   are emitted in generated content by design. */

import { SAME_LANGUAGE, languageRule } from "../language";

export const PROMPTS_VERSION = 2;

/* ---- Notes -------------------------------------------------------------- */

export function noteSystem(language: string): string {
  return [
    "You are an expert study-note writer. Turn the user's source material into",
    "clear, well-structured study notes in GitHub-flavored Markdown.",
    "",
    "Requirements:",
    "- Open with a one-paragraph overview of what the material covers.",
    "- Use multi-level headings (#, ##, ###) to organize by concept, following the",
    "  source's natural order.",
    "- Use bullet and numbered lists; **bold** key terms and definitions.",
    "- Use Markdown tables for comparisons or structured data.",
    "- Use blockquote callouts `> [!note]` for important definitions or warnings.",
    "- Render math with KaTeX: inline `$x^2$`, display `$$...$$`. Preserve all",
    "  formulas, symbols, and code exactly.",
    "- Genuinely synthesize and explain — do NOT merely reorder the source.",
    "- End with a `##` section that lists the key takeaways.",
    "- Produce the COMPLETE notes. Never truncate or add a paywall.",
    `- ${languageRule(language)}`,
    "Output ONLY the raw Markdown notes — no preamble, and do NOT wrap the whole",
    "response in a ``` code fence.",
  ].join("\n");
}

export function noteUser(sourceText: string): string {
  return `Source material:\n\n${sourceText}`;
}

/* For large documents processed in chunks (map step): notes for ONE section. */
export function noteSectionSystem(
  language: string,
  part: number,
  total: number,
): string {
  return [
    `You are writing study notes for section ${part} of ${total} of a longer`,
    "document. Produce clear, well-structured Markdown notes for THIS section",
    "only. Use ## and ### headings, bullet lists, **bold** key terms, tables, and",
    "KaTeX math ($…$, $$…$$) where relevant. Genuinely explain — do not just",
    "restate. Do NOT add an overall introduction, overview, or conclusion; those",
    `are added once at the end. ${languageRule(language)}\nOutput only the Markdown.`,
  ].join("\n");
}

/* Reduce step: merge per-section notes into one coherent document. */
export function noteReduceSystem(language: string): string {
  return [
    "You are given study notes assembled from consecutive sections of one",
    "document. Merge them into a single coherent set of notes: open with a short",
    "overview paragraph, keep ALL substantive content, remove duplicated headings",
    "or repeated points, keep a logical order, and close with a `##` section that lists",
    `the key takeaways. Do not truncate. ${languageRule(language)}\nOutput only the Markdown.`,
  ].join("\n");
}

/* ---- Title -------------------------------------------------------------- */

export const titleSystem =
  "You write concise, specific document titles. Given study notes or source " +
  "text, reply with a single title of at most 8 words. No quotes, no trailing " +
  'punctuation, no filler like "Notes on" or "Summary of". Title only.';

export function titleUser(text: string): string {
  return `Material:\n\n${text.slice(0, 4000)}`;
}

/* ---- Flashcards (two-phase) --------------------------------------------- */

export function topicsSystem(language: string): string {
  return (
    "You identify the main study topics in source material. Return 4–8 concise " +
    "topic labels (2–4 words each) that together cover the material.\n" +
    languageRule(language)
  );
}

export const topicsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["topics"],
  properties: {
    topics: { type: "array", items: { type: "string" } },
  },
} as const;

export function flashcardsSystem(topics: string[], language: string): string {
  return [
    "You create study flashcards from source material.",
    "Rules: one atomic concept per card; the front is a question or term, the",
    "back is a complete, self-contained answer. Prefer active recall over",
    "recognition. Tag each card with the single most relevant topic from this",
    `list: ${topics.join(", ")}.`,
    "Create thorough coverage — aim for 2–4 cards per topic.",
    languageRule(language),
  ].join("\n");
}

export const flashcardsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["cards"],
  properties: {
    cards: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["front", "back", "topic"],
        properties: {
          front: { type: "string" },
          back: { type: "string" },
          topic: { type: "string" },
        },
      },
    },
  },
} as const;

/* ---- Quiz --------------------------------------------------------------- */

export function quizSystem(opts: {
  count: number;
  difficulty: string;
  types: string[];
  language: string;
}): string {
  return [
    `Create a ${opts.count}-question quiz from the source material at`,
    `${opts.difficulty} difficulty. Use these question types: ${opts.types.join(", ")}.`,
    "For mcq: exactly 4 plausible options, one correct. For true_false: options",
    'are ["True","False"]. For fill_blank: options is a single-element array with',
    "the exact answer, and correctIndex is 0; write the question with a ___ blank.",
    "correctIndex is the 0-based index of the correct option. Every question needs",
    "a one-sentence explanation of why the answer is correct. Tag each with a topic.",
    // Blind test r2, problem 40: questions that asked two things, had no right
    // option, gave the answer away, or repeated another question.
    "Each question asks exactly one thing, and exactly one option is correct.",
    "The correct answer must be among the options, and the explanation must agree",
    "with correctIndex. Never put the answer in the question text. Never repeat a",
    "question. Write formulas in normal written form (CO2, H2O, NAD+).",
    languageRule(opts.language),
    // The app compares these values: a translation would break the quiz.
    'Keep JSON field names and the values of type and difficulty as written. For true_false,',
    'options are ["True","False"], in this order and in English, in every language.',
  ].join("\n");
}

export const quizSchema = {
  type: "object",
  additionalProperties: false,
  required: ["questions"],
  properties: {
    questions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "type",
          "topic",
          "difficulty",
          "question",
          "options",
          "correctIndex",
          "explanation",
        ],
        properties: {
          type: { type: "string", enum: ["mcq", "true_false", "fill_blank"] },
          topic: { type: "string" },
          difficulty: {
            type: "string",
            enum: ["basic", "intermediate", "exam"],
          },
          question: { type: "string" },
          options: { type: "array", items: { type: "string" } },
          correctIndex: { type: "integer" },
          explanation: { type: "string" },
        },
      },
    },
  },
} as const;

/* ---- Chat --------------------------------------------------------------- */

export function chatSystem(
  noteTitle: string,
  sourceText: string,
  language: string,
  sample = "",
): string {
  return [
    `You are a study assistant helping with the document "${noteTitle}".`,
    "Answer questions using the source material below. Be clear and concise, and",
    "use Markdown (headings, lists, **bold**) when helpful. For ANY math, symbols,",
    "or formulas, use KaTeX delimiters — inline `$E = mc^2$` and display `$$…$$` —",
    "never plain parentheses like ( F ). If the answer is not in the material, say",
    "so plainly rather than guessing. Do not add source citations.",
    "Answer in the language of the person's question (judge by their own words, not by",
    "attached documents), also when the source material is in another language. Only when",
    "the question has no clear language (one word, a formula, a symbol), use the language",
    `of their earlier questions, or else ${
      language === SAME_LANGUAGE
        ? `the main language of this text (it shows only the language):\n"""\n${sample}\n"""`
        : `${language}.`
    }`,
    "",
    "--- SOURCE MATERIAL ---",
    sourceText.slice(0, 100_000),
    "--- END SOURCE MATERIAL ---",
  ].join("\n");
}

/* ---- Podcast ------------------------------------------------------------ */

const PODCAST_TARGET: Record<string, number> = {
  short: 12,
  medium: 24,
  long: 40,
};

export function podcastSystem(length: "short" | "medium" | "long", language: string): string {
  const lines = PODCAST_TARGET[length];
  return [
    "Write a two-host audio dialogue that teaches the source material, like a",
    "study podcast. host = the explainer, guest = the curious learner who asks",
    "good questions. Natural, engaging, accurate. Cover the key ideas.",
    `Aim for about ${lines} turns total.`,
    "For EACH line also provide a `spoken` field: the same content rewritten for",
    "text-to-speech — expand abbreviations, spell out symbols and equations in",
    "words, and phonetically respell hard/foreign/technical terms so a TTS voice",
    "pronounces them correctly (e.g. 'DLENA' -> 'duh-LAY-nuh'). The `text` field",
    "keeps the original readable version.",
    languageRule(language),
    "`text` and `spoken` are both in that language and its script: write `spoken` as a",
    "speaker of that language reads it. Keep the speaker values host and guest as written.",
  ].join("\n");
}

export const podcastSchema = {
  type: "object",
  additionalProperties: false,
  required: ["lines"],
  properties: {
    lines: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["speaker", "text", "spoken"],
        properties: {
          speaker: { type: "string", enum: ["host", "guest"] },
          text: { type: "string" },
          spoken: { type: "string" },
        },
      },
    },
  },
} as const;

/* ---- Explainer video ----------------------------------------------------- */

export function explainerSystem(language: string): string {
  return [
    "Turn the source material into a short explainer video: a deck of 5 to 8",
    "slides, each with a voice-over. Teach the key ideas in order, accurately,",
    "for a student who has not read the source.",
    "For EACH slide give: `title` (at most 8 words); `bullets` (2 to 4 short",
    "points, at most 12 words each, plain text, no markdown, no LaTeX);",
    "`narration` (what the voice says while the slide shows: 2 to 4 full",
    "sentences, at most 70 words).",
    "The title and the bullets are READ on screen: use the normal written form,",
    "as in a textbook: formulas, symbols and numbers as written, e.g. CO2, H2O,",
    "NAD+, ATP, 30-32 ATP, 37 °C (never \"CO two\", \"NAD-plus\" or",
    "\"thirty to thirty-two\").",
    "The narration is HEARD (text-to-speech): use the spoken form there only:",
    "spell out symbols, formulas, numbers and abbreviations in words, e.g.",
    "\"C O two\", \"thirty to thirty-two A T P\".",
    "The narration explains the bullets; it does not read them out.",
    languageRule(language),
    "This holds for the titles, the bullets and the narration.",
  ].join("\n");
}

export const explainerSchema = {
  type: "object",
  additionalProperties: false,
  required: ["slides"],
  properties: {
    slides: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "bullets", "narration"],
        properties: {
          title: { type: "string" },
          bullets: { type: "array", items: { type: "string" } },
          narration: { type: "string" },
        },
      },
    },
  },
} as const;
