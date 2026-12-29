/* Quiz data checks: pure functions, no I/O.

   A model (most of all a small local one) does not always keep to the quiz
   schema: Ollama gets `format: "json"`, not the schema. Blind test r2,
   problem 7: qwen2.5:3b gave a true_false question with no "options", and
   the Quiz screen crashed to a white window each time it opened. Problem 22:
   a fill_blank came with 4 options and correctIndex 3, and the check used
   options[0]. Every quiz goes through normalizeQuiz before it is saved, and
   again when it is loaded (old saved quizzes can hold the same faults). */

import type { QuizQuestion, QuizType } from "../types";

const TYPES: QuizType[] = ["mcq", "true_false", "fill_blank"];
const DIFFICULTIES: QuizQuestion["difficulty"][] = ["basic", "intermediate", "exam"];

/* "False" in the languages of lib/language.ts. A model that translates the two
   options can also turn them round, and then the key would be wrong. */
const FALSE_WORD =
  /^(false|falso|faux|falsch|onwaar|niet waar|fałsz|fals|yanlış|ложь|неверно|хибно|неправда|خطأ|خاطئ|غلط|לא נכון|गलत|असत्य|মিথ্যা|ভুল|salah|sai|ผิด|เท็จ|错误?|錯誤?|假|偽|誤り|間違い|거짓)$/i;

const text = (v: unknown): string | null =>
  typeof v === "string" ? v.trim() || null : typeof v === "number" && Number.isFinite(v) ? String(v) : null;

function asIndex(v: unknown): number | null {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isInteger(n) ? n : null;
}

/* One question as the screen can show it, or null when it cannot be made
   whole. Never throws. */
export function normalizeQuestion(raw: unknown): Omit<QuizQuestion, "id" | "noteId"> | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const question = text(r.question);
  if (!question) return null;
  const rawOptions = Array.isArray(r.options) ? r.options.map(text) : [];
  const options = rawOptions.filter((o): o is string => o !== null);
  let correctIndex = asIndex(r.correctIndex);
  // An index into the raw list must still point at the same option after empty ones are dropped.
  if (correctIndex !== null && rawOptions[correctIndex] != null) {
    correctIndex = options.indexOf(rawOptions[correctIndex] as string);
  } else if (correctIndex !== null) {
    correctIndex = null;
  }
  if (correctIndex === null) {
    // Some models give the answer as text ("answer": "Air") instead of an index.
    const a = text(r.answer)?.toLowerCase();
    const at = a ? options.findIndex((o) => o.toLowerCase() === a) : -1;
    if (at >= 0) correctIndex = at;
  }
  let type = TYPES.includes(r.type as QuizType) ? (r.type as QuizType) : null;
  if (!type) type = options.length === 1 ? "fill_blank" : options.length > 1 ? "mcq" : null;
  if (!type) return null;

  let out: { options: string[]; correctIndex: number };
  if (type === "true_false") {
    // Always ["True", "False"]; the index of the right one is all that matters.
    let i = correctIndex !== null && options.length === 2 ? correctIndex : asIndex(r.correctIndex);
    if (i === null) {
      const a = text(r.answer)?.toLowerCase();
      i = a === "true" ? 0 : a === "false" ? 1 : null;
    }
    if (i !== 0 && i !== 1) return null;
    if (options.length === 2 && FALSE_WORD.test(options[0])) i = i === 0 ? 1 : 0;
    out = { options: ["True", "False"], correctIndex: i };
  } else if (type === "fill_blank") {
    // One answer, stored as options[0] (the rule in types.ts).
    const answer = correctIndex !== null ? options[correctIndex] : options.length === 1 ? options[0] : text(r.answer);
    if (!answer) return null;
    out = { options: [answer], correctIndex: 0 };
  } else {
    // mcq: at least 2 different options and an index that points at one.
    const seen = new Set<string>();
    if (options.some((o) => (seen.has(o.toLowerCase()) ? true : (seen.add(o.toLowerCase()), false)))) return null;
    if (options.length < 2 || correctIndex === null || correctIndex < 0 || correctIndex >= options.length) return null;
    out = { options, correctIndex };
  }

  return {
    type,
    topic: text(r.topic) ?? "General",
    difficulty: DIFFICULTIES.includes(r.difficulty as QuizQuestion["difficulty"])
      ? (r.difficulty as QuizQuestion["difficulty"])
      : "intermediate",
    question,
    ...out,
    explanation: text(r.explanation) ?? "",
    ...(typeof r.order === "number" ? { order: r.order } : {}),
  };
}

/* The usable questions of a quiz, in quiz order, with no repeated question. */
export function normalizeQuiz<T extends { id?: unknown; noteId?: unknown }>(
  raw: unknown,
): Array<Omit<QuizQuestion, "id" | "noteId"> & Partial<Pick<QuizQuestion, "id" | "noteId">>> {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Array<Omit<QuizQuestion, "id" | "noteId"> & Partial<Pick<QuizQuestion, "id" | "noteId">>> = [];
  raw.forEach((item: T, i) => {
    const q = normalizeQuestion(item);
    if (!q) return;
    const key = q.question.toLowerCase().replace(/\s+/g, " ");
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      ...q,
      ...(typeof item?.id === "string" ? { id: item.id } : {}),
      ...(typeof item?.noteId === "string" ? { noteId: item.noteId } : {}),
      order: q.order ?? i,
    });
  });
  return out.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

/* Saved questions as the view shows them: usable ones only, in quiz order. */
export function loadableQuiz(saved: QuizQuestion[]): QuizQuestion[] {
  return normalizeQuiz(saved).filter((q): q is QuizQuestion => typeof q.id === "string" && typeof q.noteId === "string");
}

/* ---- fill-in answers (problem 22) --------------------------------------- */

/* A few words that a student may write for a formula, and back. */
const SAME: string[][] = [
  ["o2", "oxygen", "oxygen gas"],
  ["co2", "carbon dioxide"],
  ["h2o", "water"],
  ["h+", "hydrogen ion", "hydrogen ions", "proton", "protons"],
  ["atp", "adenosine triphosphate"],
  ["adp", "adenosine diphosphate"],
  ["nadh", "nad h"],
  ["fadh2", "fadh 2"],
  ["c6h12o6", "glucose"],
];

function plain(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[₀-₉]/g, (d) => String(d.charCodeAt(0) - 0x2080)) // ₂ -> 2
    .toLowerCase()
    .replace(/^l['’]/, "")
    .replace(/[“”"'`.,;:!?()[\]{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    // The article, also of the other languages ("la chlorophylle" = "chlorophylle").
    // Not "o" and "i": "O antigen" and "I band" are names.
    .replace(/^(the|an?|les?|la|une?|des|du|el|los|las|una|uno|il|lo|gli|os|as|uma?|der|die|das|den|dem|ein|eine|de|het|een) (?=\p{L})/u, "");
}

function forms(answer: string): Set<string> {
  const out = new Set<string>();
  // "oxygen (O2)", "oxygen / O2", "oxygen or O2": each part is a right answer too.
  const parts = [answer, ...answer.split(/\s*(?:\/|\bor\b|\(|\))\s*/i)];
  for (const p of parts) {
    const f = plain(p);
    if (!f) continue;
    out.add(f);
    out.add(f.replace(/ /g, ""));
    for (const group of SAME) if (group.includes(f) || group.includes(f.replace(/ /g, ""))) group.forEach((g) => out.add(g));
  }
  return out;
}

/* True when a typed answer means the expected one: no case, no punctuation,
   no leading article, a formula or its name, any part of "x (y)". */
export function fillBlankMatches(typed: string, expected: string): boolean {
  const t = plain(typed);
  if (!t) return false;
  const ok = forms(expected);
  return ok.has(t) || ok.has(t.replace(/ /g, ""));
}
