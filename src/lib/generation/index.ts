/* Generation tasks. Each takes an Engine (cloud or local — identical interface)
   and returns domain objects. Persistence is the caller's job. */

import { normalizeQuiz } from "../study/quiz";
import type { Engine, ChatMessage, CompletionOptions, StructuredOptions, TokenHandler } from "../engine/types";
import { EngineError, isFiltered, isIncomplete } from "../engine/types";
import type {
  Block,
  ChatTurn,
  ExplainerSlide,
  Flashcard,
  Note,
  Podcast,
  QuizQuestion,
  QuizType,
} from "../types";
import { uuid, now } from "../ids";
import { markdownToBlocks, plainText, stripFence } from "../markdown";
import { newCardState } from "../study/fsrs";
import { capTokens, chunkByTokens, estimateTokens } from "./chunk";
import { SAME_LANGUAGE, detectLanguage, languageReminder } from "../language";
import { getEnginePrefs } from "../prefs";
import {
  chatSystem,
  explainerSchema,
  explainerSystem,
  flashcardsSchema,
  flashcardsSystem,
  noteReduceSystem,
  noteSectionSystem,
  noteSystem,
  noteUser,
  podcastSchema,
  podcastSystem,
  quizSchema,
  quizSystem,
  titleSystem,
  titleUser,
  topicsSchema,
  topicsSystem,
} from "../prompts";

/* Token budgets. Sized so a single request stays well under a low 30k-TPM
   free-tier key even after the model's own output. The engine layer adds 429
   backoff on top, so bigger docs just take longer — they never hard-fail. */
const NOTE_CHUNK_TOKENS = 6000; // input per map request
const STUDY_TOKENS = 8000; // grounding cap for cards/quiz/chat/podcast

/* Output caps. publik's tiers are reasoning models, and the thinking counts
   against the SAME cap as the answer. Measured on NitroAI's own publik
   traffic (Sep 19 - Nov 2 2026, 196 note-sized calls on publik-balanced,
   served by xiaomi/mimo-v2.6-pro): the notes themselves were up to 5,169
   tokens at p90 and 8,048 at most; the thinking before them was 250 at the
   median, 2,440 at p90 and 8,198 at most (14 calls over 4,000). The old caps
   (4,000 per section, 6,000 merge, 8,000 single pass, 30 for a title, the
   gateway's 8,192 for flashcards / quiz / podcast / chat) left no room for
   that: on 2026-09-30 both sections of one paying user's note came back with
   4,000 tokens of thinking and no text, and the app saved a note made from
   nothing. A cap costs nothing unless it is used, and publik lowers it to fit
   a small balance (x-publik-output-capped). */
export const NOTE_MAX_TOKENS = 16000; // single pass and the merge step
export const SECTION_MAX_TOKENS = 12000; // one section of a long document
export const STUDY_MAX_TOKENS = 16000; // flashcards and quiz (JSON)
/* The podcast script goes to the FAST tier (round 9). On publik-balanced
   (xiaomi/mimo-v2.6-pro) a "Short" script on 2026-11-05 thought for 7,946
   tokens although reasoning_effort was "low": 10,163 output tokens, $0.125
   and 3.5 minutes for 2,217 tokens of script. Rewriting notes as a dialogue
   needs no long thinking, and publik-fast (z-ai/glm-5.3-flash) thinks for
   about 30 tokens at most. The caps leave about 2.5 times the measured
   script length (short = 12 turns ≈ 2,200 tokens). */
export const PODCAST_MAX_TOKENS = { short: 6000, medium: 10000, long: 16000 } as const;
/* The explainer video's script: 5 to 8 slides of a title, 2 to 4 bullets and
   at most 70 words of voice, about 1,600 tokens of JSON. The cap leaves
   2.5 times that, as for the podcast. */
export const EXPLAINER_MAX_TOKENS = 4000;
/* What one explainer may hold, whatever the model returns. The voice is
   paid per character, so narrationChars × slides is the most one video's
   voice can cost: 8 × 600 = 4,800 characters. */
export const EXPLAINER_LIMITS = { slides: 8, bullets: 4, titleChars: 80, bulletChars: 120, narrationChars: 600 } as const;
export const CHAT_MAX_TOKENS = 12000;
export const TITLE_MAX_TOKENS = 1000;
/* Think briefly, then write. The gateway's default on publik-balanced is
   "medium"; a study note gains little from long thinking. Only the publik
   engine sends it (engine/openai.ts). */
export const REASONING_EFFORT = "low" as const;

const isTruncated = (e: unknown): e is EngineError => e instanceof EngineError && e.kind === "truncated";
/* A call that did not end with a clean "stop": the length limit
   ("truncated"), or a content filter, a provider error, or a stream with no
   end ("incomplete"). */
const isCut = (e: unknown): e is EngineError => isTruncated(e) || isIncomplete(e);

/* The other tier: another model, and on publik API another provider
   (publik-balanced = xiaomi/mimo-v2.6-pro, publik-fast = z-ai/glm-5.3-flash).
   A content filter is the provider's own; the other one may not stop. */
const otherTier = (tier: CompletionOptions["tier"]): "fast" | "strong" => (tier === "fast" ? "strong" : "fast");

/* What one call that may end early gave back: the text, and the error when
   the text is not whole (null when it is). `retried`: the call already had
   its second try, on the other tier. */
export interface Fitted {
  text: string;
  cut: EngineError | null;
  retried?: boolean;
}

/* A completion that never ends empty without the caller knowing.
   - Text back: done. Text cut at the cap keeps its text plus `cut`.
   - NO text (the model thought until the cap, or answered nothing): one more
     try on the fast tier at the same cap. Its model barely thinks (NitroAI's
     publik-fast calls: 30 reasoning tokens at most), so the cap goes to the
     answer.
   - Still nothing: { text: "" } with the reason in `cut`. Callers turn that
     into an honest message; nothing empty is ever saved.
   - INCOMPLETE (the provider's content filter stopped it, the provider
     reported an error, or the stream ended with no finish reason): one more
     try on the other tier, so another model and another provider. If that
     one is whole, it is the answer. If it also stops early, the longer
     partial text comes back with its reason, `retried: true`. The partial
     text never carries the provider's refusal message (engine/refusal.ts).
   `onRestart` runs before a second try, so a caller that shows the stream
   can clear the first try's text. */
export async function completeToFit(
  engine: Engine,
  opts: CompletionOptions,
  onToken?: TokenHandler,
  onRestart?: () => void,
): Promise<Fitted> {
  const once = async (o: CompletionOptions): Promise<Fitted> => {
    try {
      const text = await engine.complete(o, onToken);
      return { text, cut: null };
    } catch (e) {
      if (!isCut(e)) throw e;
      return { text: e.detail.partialText ?? "", cut: e };
    }
  };
  const first = await once(opts);
  if (isIncomplete(first.cut) && engine.mode === "cloud") {
    logStop(first.cut!, opts.tier);
    onRestart?.();
    const second = await once({ ...opts, tier: otherTier(opts.tier) });
    if (!second.cut) return second;
    const best = second.text.trim().length > first.text.trim().length ? second : first;
    return { ...best, retried: true };
  }
  if (first.text.trim()) return first;
  if (engine.mode !== "cloud" || opts.tier === "fast") return first;
  onRestart?.();
  const second = await once({ ...opts, tier: "fast" });
  if (second.text.trim()) return second;
  // Both empty. Keep "it thought" when either try reported reasoning.
  let cut = second.cut ?? first.cut;
  if (cut && !cut.detail.reasoning && (first.cut?.detail.reasoning || second.cut?.detail.reasoning)) {
    cut = new EngineError(cut.message, cut.kind, { ...cut.detail, reasoning: true });
  }
  return { text: "", cut };
}

/* The JSON twin of completeToFit: a cut JSON answer cannot be used, so a
   cut on the strong tier gets one more try on the fast tier; a second cut is
   reported in words, never as a JSON parse error. An incomplete answer
   (content filter, provider error) on either tier gets one more try on the
   other tier; if that one stops early too, nothing is saved and the words say
   which step stopped and why. */
export async function structuredToFit<T>(engine: Engine, opts: StructuredOptions<T>, what: string): Promise<T> {
  try {
    return await engine.structured<T>(opts);
  } catch (e) {
    if (!isCut(e)) throw e;
    if (isIncomplete(e)) {
      if (engine.mode !== "cloud") throw studyStopError(what, e, false);
      logStop(e, opts.tier);
      try {
        return await engine.structured<T>({ ...opts, tier: otherTier(opts.tier) });
      } catch (e2) {
        if (!isCut(e2)) throw e2;
        throw isIncomplete(e2) ? studyStopError(what, e2, true) : studyCutError(what, e2);
      }
    }
    if (engine.mode === "cloud" && opts.tier !== "fast") {
      try {
        return await engine.structured<T>({ ...opts, tier: "fast" });
      } catch (e2) {
        if (!isTruncated(e2)) throw e2;
        throw studyCutError(what, e2);
      }
    }
    throw studyCutError(what, e);
  }
}

function cappedSentence(e: EngineError | null): string {
  return e?.detail.cappedTo
    ? " publik API lowered the length limit to fit your balance; add a plan or pack in Settings to give it the full limit."
    : "";
}

function studyCutError(what: string, e: EngineError): EngineError {
  return new EngineError(
    `The AI reached its length limit before it finished the ${what}, so nothing was saved. Try again.${cappedSentence(e)}`,
    "truncated",
    e.detail,
  );
}

/* One line in the console for support: which finish reason and which host
   stopped the call, and that it goes again on the other tier. */
function logStop(e: EngineError, tier: CompletionOptions["tier"]): void {
  console.warn(
    `NitroAI: the answer stopped early (finish_reason ${e.detail.finishReason ?? "?"}, provider ${e.detail.upstreamProvider ?? "?"}, tier ${tier ?? "fast"}); trying the ${otherTier(tier)} tier once.`,
  );
}

/* Why an incomplete call stopped, in words for the user. */
function stopReason(e: EngineError, retried: boolean): string {
  const both = retried ? ", also on a second AI model" : "";
  if (isFiltered(e)) return `the AI provider's safety filter stopped it${both}`;
  if (e.detail.finishReason === "none") return `the connection to the AI ended before it was finished${both}`;
  return `the AI stopped with an error before it was finished${both}`;
}

function studyStopError(what: string, e: EngineError, retried: boolean): EngineError {
  return new EngineError(
    `No ${what} was saved: ${stopReason(e, retried)}. Try again. If it stops again, try a different note.`,
    "incomplete",
    e.detail,
  );
}

/* An open ``` or $$ block would swallow the notice appended after a cut,
   and a cut in the middle of **bold** leaves a bare "**" on the screen. */
export function closeOpenFences(md: string): string {
  const lines = md.split("\n");
  const fences = lines.filter((l) => /^\s*```/.test(l)).length;
  const math = lines.filter((l) => /^\s*\$\$\s*$/.test(l)).length;
  let out = md.replace(/\s+$/, "");
  // Inside an open code or math block "**" is literal text: leave it.
  if (fences % 2 === 0 && math % 2 === 0) out = closeOpenBold(out);
  if (fences % 2 === 1) out += "\n```";
  if (math % 2 === 1) out += "\n$$";
  return out;
}

/* Bold cannot cross a blank line, so only the last paragraph can hold the
   "**" that the cut left open. Code spans and thematic breaks ("***") do not
   count. An odd count gets a closing "**"; a "**" with nothing after it yet
   is dropped instead. */
function closeOpenBold(md: string): string {
  const lines = md.split("\n");
  let start = lines.length;
  while (start > 0 && lines[start - 1].trim() !== "" && !/^\s*(```|\$\$)/.test(lines[start - 1])) start--;
  const paragraph = lines
    .slice(start)
    .filter((l) => !/^\s{0,3}([*_-])(\s*\1){2,}\s*$/.test(l))
    .join("\n")
    .replace(/`[^`\n]*`/g, "");
  const marks = paragraph.match(/\*\*/g)?.length ?? 0;
  if (marks % 2 === 0) return md;
  if (md.endsWith("**")) return md.slice(0, -2).replace(/\s+$/, "");
  return `${md}**`;
}

/* Shown inside the note, where the text stops. `where`: "Section 2 of 3"
   when the note was written in sections. */
export function cutNotice(e: EngineError | null, retried = false, where?: string): string {
  if (e && isIncomplete(e)) {
    return `> [!warning] ${where ?? "These notes"} ${where ? "stops" : "stop"} early: ${stopReason(e, retried)}. The rest of ${where ? "this section" : "the notes"} is missing. Create the note again to get it.`;
  }
  return `> [!warning] These notes stop early: the AI reached its length limit while writing this part. Create the note again, or split the source into smaller parts, to get the rest.${cappedSentence(e)}`;
}

/* Shown at the TOP of a note that is not whole because a call stopped early
   (not the length limit, which has its own notice where the text stops):
   the user sees at once which part is missing and why. */
export function incompleteNoteNotice(parts: string[]): string {
  return `> [!warning] This note is not complete. ${parts.join(" ")} Look for the warning in the note.`;
}

/* Why a call gave no text. "Thinking" only when the model reported
   reasoning tokens; a cut with no reasoning just stopped at the length
   limit; no cut at all means the model sent back nothing. */
const NO_TEXT_WORDS = {
  notes: ["notes for it", "notes for it"],
  text: ["text", "any text"],
  answer: ["answer", "an answer"],
} as const;

function noTextReason(e: EngineError | null, what: keyof typeof NO_TEXT_WORDS, retried = false): string {
  const [no, any] = NO_TEXT_WORDS[what];
  if (e && isIncomplete(e)) return `${stopReason(e, retried)}, and it wrote no ${no}`;
  if (e?.detail.reasoning) return `the AI used its whole length limit on thinking and wrote no ${no}`;
  if (e) return `the AI stopped at its length limit before it wrote ${any}`;
  return `the AI wrote no ${no}`;
}

export function missingSectionNotice(part: number, total: number, e: EngineError | null, retried = false): string {
  return `> [!warning] Section ${part} of ${total} is missing: ${noTextReason(e, "notes", retried)}. Create the note again to fill it in.${cappedSentence(e)}`;
}

/* Every section came back empty (or the one pass did): nothing is saved. */
export function emptyNoteError(e: EngineError | null, retried = false): EngineError {
  return new EngineError(
    `No note was saved: ${noTextReason(e, "text", retried)}. Try again in a minute. A shorter source also helps.${cappedSentence(e)}`,
    e && isIncomplete(e) ? "incomplete" : "truncated",
    e?.detail ?? { partialText: "" },
  );
}

function withNotice(fitted: Fitted, where?: string): string {
  const md = stripFence(fitted.text).trim();
  return fitted.cut ? `${closeOpenFences(md)}\n\n${cutNotice(fitted.cut, fitted.retried, where)}` : md;
}

/* The top-of-note line for one part that stopped early, or null. */
function incompletePart(fitted: Fitted, where: string): string | null {
  if (!fitted.cut || !isIncomplete(fitted.cut)) return null;
  return fitted.text.trim()
    ? `${where} stops early: ${stopReason(fitted.cut, !!fitted.retried)}.`
    : `${where} is missing: ${stopReason(fitted.cut, !!fitted.retried)}.`;
}

/* Study tools are generated from the *notes* (like Turbo), which are far smaller
   than a raw transcript; fall back to raw source only for a note with no body. */
export function studyContent(note: Note): string {
  const body = plainText(note.blocks);
  const base = body.trim() ? body : note.sourceText;
  return capTokens(base, STUDY_TOKENS);
}

/* The text used to ground generation: prefer the raw source; fall back to the
   note body (e.g. a blank note the user wrote by hand). */
export function contentFor(note: Note): string {
  return note.sourceText?.trim() ? note.sourceText : plainText(note.blocks);
}

/* The language setting, read when a generator starts. */
const chosenLanguage = (): string => getEnginePrefs().language;

/* "Same as the document" becomes the document's own language when the app
   knows it. */
function languageOf(setting: string, original: string): string {
  return setting === SAME_LANGUAGE ? detectLanguage(original) ?? setting : setting;
}

/* Three pieces of the original document (a cover page, a quote or a code
   listing can be in another language). */
function sampleOf(original: string): string {
  const text = original.trim();
  if (text.length <= 600) return text;
  return [0.25, 0.5, 0.75].map((at) => text.slice(text.length * at - 100, text.length * at + 100)).join(" … ");
}

/* What a study tool sends: the notes, then the language. An older note is in
   English whatever the document was, so the language is the document's. */
function studyRequest(note: Note, setting: string): { language: string; content: string } {
  const original = contentFor(note);
  const notes = studyContent(note);
  const language = languageOf(setting, original);
  return {
    language,
    content: `${notes}\n\n---\n${languageReminder(language, notes, sampleOf(original))}\nKeep the JSON field names as they are in the schema.`,
  };
}

/* The model's title line without markdown or a "Title:" label: "# Partial
   notes" → "Partial notes", "**Calvin Cycle**" → "Calvin Cycle". "" when
   nothing is left (generateTitle then fails and the pipeline uses the file
   name or the first heading). */
function cleanTitle(raw: string): string {
  const first = raw.split("\n").map((l) => l.trim()).find((l) => l) ?? "";
  const line = first
    .replace(/^#{1,6}\s*/, "")
    .replace(/\*\*|__/g, "")
    .replace(/^title\s*:\s*/i, "")
    .replace(/["\u201c\u201d]/g, "")
    .trim();
  // A short line stays whole: Vietnamese writes a space after each syllable, French one before ":".
  const words = line.length <= 60 ? line : line.split(/\s+/).slice(0, 8).join(" ");
  return words.replace(/[\s.,:;]+$/, "").trim();
}

/* ---- Notes -------------------------------------------------------------- */

export async function generateNoteBody(
  engine: Engine,
  sourceText: string,
  setting = chosenLanguage(),
  onToken?: TokenHandler,
): Promise<Block[]> {
  const chunks = chunkByTokens(sourceText, NOTE_CHUNK_TOKENS, 150);
  // Of the whole document: one section can be in another language.
  const language = languageOf(setting, sourceText);
  const sample = chunks.length > 1 ? sampleOf(sourceText) : "";
  const withReminder = (material: string) => `${material}\n\n---\n${languageReminder(language, material, sample)}`;

  // Small document: one streaming pass.
  if (chunks.length <= 1) {
    const fitted = await completeToFit(
      engine,
      {
        system: noteSystem(language),
        messages: [{ role: "user", content: withReminder(noteUser(sourceText)) }],
        tier: "strong",
        temperature: 0.4,
        maxTokens: NOTE_MAX_TOKENS,
        reasoningEffort: REASONING_EFFORT,
      },
      onToken,
    );
    if (!fitted.text.trim()) throw emptyNoteError(fitted.cut, !!fitted.retried);
    const part = incompletePart(fitted, "The end of the notes");
    const body = withNotice(fitted);
    return markdownToBlocks(part ? `${incompleteNoteNotice([part])}\n\n${body}` : body);
  }

  // Large document: MAP — notes per section (sequential to respect TPM limits).
  // A section that comes back with no text is never passed on as "": it
  // becomes a visible "missing" notice, and the merge step is skipped.
  const parts: string[] = [];
  let written = 0;
  let whole = true;
  let lastCut: EngineError | null = null;
  let lastRetried = false;
  const stopped: string[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const where = `Section ${i + 1} of ${chunks.length}`;
    let fitted: Fitted;
    try {
      fitted = await completeToFit(engine, {
        system: noteSectionSystem(language, i + 1, chunks.length),
        messages: [{ role: "user", content: withReminder(noteUser(chunks[i])) }],
        tier: "strong",
        temperature: 0.4,
        maxTokens: SECTION_MAX_TOKENS,
        reasoningEffort: REASONING_EFFORT,
      });
    } catch (e) {
      /* Ollama quit, or the internet went away: no more answers come, but the
         sections that are ready took minutes. They stay, with the reason. */
      if (!written || !(e instanceof EngineError) || (engine.mode === "cloud" && e.kind !== "network")) throw e;
      const rest = `${i + 1 < chunks.length ? `Sections ${i + 1} to ${chunks.length} are` : `${where} is`} missing: ${e.message.replace(/\s+/g, " ")}`;
      whole = false;
      stopped.push(rest);
      parts.push(`> [!warning] ${rest} Create the note again to get the rest.`);
      break;
    }
    if (fitted.cut) {
      whole = false;
      lastCut = fitted.cut;
      lastRetried = !!fitted.retried;
    }
    const part = incompletePart(fitted, where);
    if (part) stopped.push(part);
    if (fitted.text.trim()) {
      written++;
      parts.push(withNotice(fitted, where));
      onToken?.(fitted.text);
    } else {
      whole = false;
      parts.push(missingSectionNotice(i + 1, chunks.length, fitted.cut, !!fitted.retried));
    }
  }
  if (written === 0) throw emptyNoteError(lastCut, lastRetried);

  // REDUCE — merge into one coherent note only when every section came back
  // whole and the combined notes fit a request; otherwise keep the section
  // notes as they are (complete, just longer, notices included).
  let combined = parts.join("\n\n");
  if (whole && estimateTokens(combined) <= NOTE_CHUNK_TOKENS) {
    try {
      // A merge that stops early (content filter, error) gets one more try
      // on the other tier, like every call (completeToFit).
      const merged = await completeToFit(engine, {
        system: noteReduceSystem(language),
        messages: [{ role: "user", content: withReminder(combined) }],
        tier: "strong",
        temperature: 0.3,
        maxTokens: NOTE_MAX_TOKENS,
        reasoningEffort: REASONING_EFFORT,
      });
      // Only a whole merge replaces the sections. A cut, stopped or empty
      // merge would lose notes (on 2026-11-05 a filtered merge lost the end
      // of the lecture): the whole section notes are kept instead.
      if (!merged.cut && merged.text.trim()) combined = stripFence(merged.text);
    } catch {
      /* keep the mapped section notes as-is */
    }
  }
  if (stopped.length) combined = `${incompleteNoteNotice(stopped)}\n\n${combined}`;
  return markdownToBlocks(combined);
}

export async function generateTitle(
  engine: Engine,
  text: string,
  setting = chosenLanguage(),
): Promise<string> {
  const reminder = languageReminder(languageOf(setting, text)).replace("your whole answer", "the title");
  // 30 tokens used to be the cap: a fast-tier model that thought for 30
  // tokens returned no title (3 of 5 capped title calls in prod).
  const { text: title, cut } = await completeToFit(engine, {
    system: titleSystem,
    messages: [{ role: "user", content: `${titleUser(text)}\n\n---\n${reminder}` }],
    tier: "fast",
    temperature: 0.3,
    maxTokens: TITLE_MAX_TOKENS,
    reasoningEffort: REASONING_EFFORT,
  });
  if (!title.trim()) throw cut ?? new EngineError("The AI wrote no title.", "unknown");
  // A cut title is part of a title ("# Partial notes" was saved this way).
  if (cut) throw cut;
  const clean = cleanTitle(title);
  if (!clean) throw new EngineError("The AI wrote no title.", "unknown");
  return clean;
}

/* ---- Flashcards (two-phase: topics, then cards) ------------------------- */

export async function generateFlashcards(
  engine: Engine,
  note: Note,
  setting = chosenLanguage(),
): Promise<Flashcard[]> {
  const { language, content } = studyRequest(note, setting);
  const { topics } = await structuredToFit<{ topics: string[] }>(
    engine,
    {
      system: topicsSystem(language),
      messages: [{ role: "user", content }],
      schema: topicsSchema as unknown as Record<string, unknown>,
      schemaName: "topics",
      tier: "fast",
      maxTokens: STUDY_MAX_TOKENS,
      reasoningEffort: REASONING_EFFORT,
    },
    "flashcard topics",
  );
  const { cards } = await structuredToFit<{
    cards: { front: string; back: string; topic: string }[];
  }>(
    engine,
    {
      system: flashcardsSystem(topics?.length ? topics : ["General"], language),
      messages: [{ role: "user", content }],
      schema: flashcardsSchema as unknown as Record<string, unknown>,
      schemaName: "flashcards",
      tier: "strong",
      maxTokens: STUDY_MAX_TOKENS,
      reasoningEffort: REASONING_EFFORT,
    },
    "flashcards",
  );
  return cards.map((c) => ({
    id: uuid(),
    noteId: note.id,
    front: c.front,
    back: c.back,
    topic: c.topic || "General",
    ...newCardState(),
  }));
}

/* ---- Quiz --------------------------------------------------------------- */

export interface QuizOptions {
  count?: number;
  difficulty?: "basic" | "intermediate" | "exam";
  types?: QuizType[];
  language?: string;
}

export async function generateQuiz(
  engine: Engine,
  note: Note,
  opts: QuizOptions = {},
): Promise<QuizQuestion[]> {
  const count = opts.count ?? 8;
  const difficulty = opts.difficulty ?? "intermediate";
  const types = opts.types ?? ["mcq", "true_false", "fill_blank"];
  const { language, content } = studyRequest(note, opts.language ?? chosenLanguage());
  /* Blind test r2, problem 7: a small local model can return questions the
     screen cannot show (a true_false with no options crashed the Quiz tab).
     Every question is checked and made whole here; what cannot be fixed is
     dropped. One more try when nothing usable came back. */
  for (let attempt = 1; ; attempt++) {
    const { questions } = await structuredToFit<{ questions: unknown }>(
      engine,
      {
        system: quizSystem({ count, difficulty, types, language }),
        messages: [{ role: "user", content }],
        schema: quizSchema as unknown as Record<string, unknown>,
        schemaName: "quiz",
        tier: "strong",
        maxTokens: STUDY_MAX_TOKENS,
        reasoningEffort: REASONING_EFFORT,
      },
      "quiz",
    );
    const usable = normalizeQuiz(questions);
    if (usable.length) return usable.map((q, i) => ({ ...q, order: i, id: uuid(), noteId: note.id }));
    if (attempt >= 2) {
      throw new EngineError(
        "The AI model returned no question that the app can show. Press Generate quiz to try again.",
        "unknown",
      );
    }
  }
}

/* ---- Chat --------------------------------------------------------------- */

export async function chatAnswer(
  engine: Engine,
  note: Note,
  history: ChatTurn[],
  question: string,
  onToken?: TokenHandler,
  onRestart?: () => void,
  setting = chosenLanguage(),
): Promise<string> {
  const original = contentFor(note);
  const language = languageOf(setting, original);
  /* "ATP", "1830", "C4 ?": the question has no language of its own, and a
     small model then answers in English. */
  const bare = !history.length && language !== SAME_LANGUAGE &&
    !/[^\P{L}\p{Script=Latin}]/u.test(question) && (question.match(/\p{L}{2,}/gu) ?? []).length < 2;
  const hint = bare ? `\n\n(A name, number or formula has no language: then answer in ${language}.)` : "";
  const messages: ChatMessage[] = [
    ...history.map((h) => ({ role: h.role, content: h.content })),
    { role: "user" as const, content: question + hint },
  ];
  const { text, cut, retried } = await completeToFit(
    engine,
    {
      system: chatSystem(note.title, studyContent(note), language, sampleOf(original)),
      messages,
      tier: "strong",
      temperature: 0.3,
      maxTokens: CHAT_MAX_TOKENS,
      reasoningEffort: REASONING_EFFORT,
    },
    onToken,
    onRestart,
  );
  if (!text.trim()) {
    // Never save an empty answer as if it were one.
    const why = noTextReason(cut, "answer", !!retried);
    throw new EngineError(
      `${why.charAt(0).toUpperCase()}${why.slice(1)}. Ask again, or ask a shorter question.${cappedSentence(cut)}`,
      cut && isIncomplete(cut) ? "incomplete" : "truncated",
      cut?.detail ?? { partialText: "" },
    );
  }
  if (!cut) return text;
  const tail = isIncomplete(cut)
    ? `\n\n_This answer stops early: ${stopReason(cut, !!retried)}._`
    : "\n\n_The answer stopped at the AI's length limit. Ask me to continue._";
  onToken?.(tail);
  return `${closeOpenFences(text)}${tail}`;
}

/* ---- Podcast ------------------------------------------------------------ */

export async function generatePodcastScript(
  engine: Engine,
  note: Note,
  length: "short" | "medium" | "long" = "short",
  setting = chosenLanguage(),
): Promise<Podcast> {
  const { language, content } = studyRequest(note, setting);
  const { lines } = await structuredToFit<{
    lines: { speaker: "host" | "guest"; text: string; spoken: string }[];
  }>(
    engine,
    {
      system: podcastSystem(length, language),
      messages: [{ role: "user", content }],
      schema: podcastSchema as unknown as Record<string, unknown>,
      schemaName: "podcast",
      tier: "fast",
      maxTokens: PODCAST_MAX_TOKENS[length],
      reasoningEffort: REASONING_EFFORT,
    },
    "podcast script",
  );
  // A line with no words showed as an empty bubble.
  const script = (lines ?? []).filter((l) => String(l?.text ?? "").trim());
  if (!script.length) throw new EngineError("The AI wrote no podcast script, so nothing was saved. Try again.", "unknown");
  return { id: uuid(), noteId: note.id, length, script, createdAt: now() };
}

export const DEFAULT_VOICES = { host: "alloy", guest: "nova" } as const;

/* Synthesize each line with its speaker's voice and concatenate to one clip.
   Throws EngineError (kind "unsupported"/"model_missing") if the active engine
   has no TTS — the UI surfaces that cleanly. */
export async function synthesizePodcastAudio(
  engine: Engine,
  podcast: Podcast,
  voices: { host: string; guest: string } = DEFAULT_VOICES,
  signal?: AbortSignal,
): Promise<Blob> {
  const parts: Blob[] = [];
  for (const line of podcast.script) {
    const blob = await engine.tts(line.spoken || line.text, {
      voice: voices[line.speaker],
      format: "mp3",
      signal,
    });
    parts.push(blob);
  }
  return new Blob(parts, { type: "audio/mpeg" });
}

/* ---- Explainer video ----------------------------------------------------- */

function oneLine(value: unknown): string {
  return typeof value === "string" ? value.replace(/[*_`#]+/g, "").replace(/\s+/g, " ").trim() : "";
}

/* `text` cut to `max` characters at the end of a sentence (else of a word). */
function cutAt(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const sentence = Math.max(...[". ", "? ", "! ", "。", "！", "？"].map((end) => head.lastIndexOf(end)));
  if (sentence > max * 0.5) return head.slice(0, sentence + 1);
  const word = head.lastIndexOf(" ");
  return `${head.slice(0, word > 0 ? word : max).replace(/[,;:]$/, "")}…`;
}

/* The model's slides, held to EXPLAINER_LIMITS. A slide with no title or no
   narration is dropped. */
export function tidyExplainerSlides(raw: unknown): ExplainerSlide[] {
  const out: ExplainerSlide[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    if (out.length >= EXPLAINER_LIMITS.slides) break;
    const s = (item ?? {}) as { title?: unknown; bullets?: unknown; narration?: unknown };
    const title = cutAt(oneLine(s.title), EXPLAINER_LIMITS.titleChars);
    const narration = cutAt(oneLine(s.narration), EXPLAINER_LIMITS.narrationChars);
    if (!title || !narration) continue;
    const bullets = (Array.isArray(s.bullets) ? s.bullets : [])
      .map((b) => cutAt(oneLine(b), EXPLAINER_LIMITS.bulletChars))
      .filter(Boolean)
      .slice(0, EXPLAINER_LIMITS.bullets);
    out.push({ title, bullets, narration });
  }
  return out;
}

/* The script of a short explainer video, from the note: one call on the
   FAST tier. */
export async function generateExplainerScript(
  engine: Engine,
  note: Note,
  setting = chosenLanguage(),
): Promise<ExplainerSlide[]> {
  const { language, content } = studyRequest(note, setting);
  const { slides } = await structuredToFit<{ slides: ExplainerSlide[] }>(
    engine,
    {
      system: explainerSystem(language),
      messages: [{ role: "user", content }],
      schema: explainerSchema as unknown as Record<string, unknown>,
      schemaName: "explainer",
      tier: "fast",
      maxTokens: EXPLAINER_MAX_TOKENS,
      reasoningEffort: REASONING_EFFORT,
    },
    "explainer script",
  );
  const tidy = tidyExplainerSlides(slides);
  if (tidy.length === 0) throw new EngineError("The model returned no slides. Try again.", "unknown");
  return tidy;
}

/* How many characters the voice will read (text-to-speech is paid per character). */
export function explainerVoiceChars(slides: ExplainerSlide[]): number {
  return slides.reduce((n, s) => n + s.narration.length, 0);
}

/* One voice clip per slide, with the same text-to-speech call as the
   podcast (engine.tts: tts-1 on publik API). */
export async function synthesizeExplainerAudio(
  engine: Engine,
  slides: ExplainerSlide[],
  opts: { voice?: string; signal?: AbortSignal; onSlide?: (done: number, total: number) => void } = {},
): Promise<Blob[]> {
  const clips: Blob[] = [];
  for (const slide of slides) {
    opts.onSlide?.(clips.length, slides.length);
    clips.push(await engine.tts(slide.narration, { voice: opts.voice ?? DEFAULT_VOICES.host, format: "mp3", signal: opts.signal }));
  }
  return clips;
}
