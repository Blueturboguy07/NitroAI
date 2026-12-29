/* normalizeQuiz / fillBlankMatches (blind test r2, problems 7, 22, 40). */
import { describe, expect, it } from "vitest";
import { fillBlankMatches, normalizeQuestion, normalizeQuiz } from "./quiz";
import qwenRun2 from "../../components/fixtures/quiz-qwen2.5-3b-run2.json";

const base = { topic: "T", difficulty: "basic", explanation: "e" };

describe("normalizeQuiz", () => {
  it("keeps all 10 questions qwen2.5:3b made, and makes each one whole", () => {
    const qs = normalizeQuiz(qwenRun2);
    expect(qs).toHaveLength(10);
    const tf = qs.find((q) => q.type === "true_false")!;
    expect(tf.options).toEqual(["True", "False"]);
    expect(tf.correctIndex).toBe(1);
    const fb = qs.find((q) => q.question.startsWith("Each pyruvate"))!;
    expect(fb.options).toEqual(["CO2"]);
    expect(fb.correctIndex).toBe(0);
    expect(qs.map((q) => q.order)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("drops what cannot be shown; never throws", () => {
    const bad = [
      null,
      "text",
      { ...base, type: "mcq", question: { a: 1 }, options: ["a", "b"], correctIndex: 0 },
      { ...base, type: "mcq", question: "No options?", options: "a, b", correctIndex: 0 },
      { ...base, type: "mcq", question: "Out of range?", options: ["a", "b"], correctIndex: 4 },
      { ...base, type: "mcq", question: "Same twice?", options: ["a", "A"], correctIndex: 0 },
      { ...base, type: "true_false", question: "No index?", options: ["True", "False"] },
      { ...base, type: "fill_blank", question: "No answer ___?", options: [] },
    ];
    expect(() => normalizeQuiz(bad)).not.toThrow();
    expect(normalizeQuiz(bad)).toEqual([]);
    expect(normalizeQuiz({ questions: [] })).toEqual([]);
  });

  it("drops a repeated question (problem 40)", () => {
    const q = { ...base, type: "mcq", question: "What is ATP?", options: ["a", "b"], correctIndex: 0 };
    expect(normalizeQuiz([q, { ...q, question: "what is  ATP?" }])).toHaveLength(1);
  });

  it("true_false from an answer word, and from a reversed option list", () => {
    expect(normalizeQuestion({ ...base, type: "true_false", question: "Q?", answer: "False" })).toMatchObject({ options: ["True", "False"], correctIndex: 1 });
    expect(normalizeQuestion({ ...base, type: "true_false", question: "Q?", options: ["False", "True"], correctIndex: 1 })).toMatchObject({ correctIndex: 0 });
  });

  it("true_false with translated options: also when the model turns them round (report 5e31256e)", () => {
    const tf = (options: string[], correctIndex: number) => normalizeQuestion({ ...base, type: "true_false", question: "Q?", options, correctIndex });
    expect(tf(["Vrai", "Faux"], 0)).toMatchObject({ options: ["True", "False"], correctIndex: 0 });
    expect(tf(["Faux", "Vrai"], 0)).toMatchObject({ options: ["True", "False"], correctIndex: 1 });
    expect(tf(["Falso", "Verdadero"], 1)).toMatchObject({ options: ["True", "False"], correctIndex: 0 });
  });

  it("an answer given as text instead of an index", () => {
    expect(normalizeQuestion({ ...base, type: "mcq", question: "What rises?", options: ["Air", "Wax"], answer: "air" })).toMatchObject({ correctIndex: 0 });
  });

  it("numbers become text; a missing topic becomes General", () => {
    expect(normalizeQuestion({ type: "mcq", question: "How many ATP?", options: [2, 4, 36], correctIndex: "1" })).toMatchObject({ options: ["2", "4", "36"], correctIndex: 1, topic: "General", difficulty: "intermediate" });
  });
});

describe("fillBlankMatches (problem 22)", () => {
  it("an article of another language is not a mistake; a name is not an article", () => {
    expect(fillBlankMatches("chlorophylle", "la chlorophylle")).toBe(true);
    expect(fillBlankMatches("l’oxygène", "oxygène")).toBe(true);
    expect(fillBlankMatches("Die Zelle", "Zelle")).toBe(true);
    expect(fillBlankMatches("I band", "A band")).toBe(false);
    expect(fillBlankMatches("el", "la")).toBe(false);
  });

  it.each([
    ["oxygen", "O2"],
    ["O2", "oxygen"],
    ["O₂", "oxygen"],
    ["Oxygen", "oxygen (O2)"],
    ["o2", "oxygen (O2)"],
    ["the ATP synthase.", "ATP synthase"],
    ["carbon dioxide", "CO2"],
    ["CO 2", "CO2"],
    ["lactic acid", "lactic acid / lactate"],
    ["lactate", "lactic acid / lactate"],
  ])("%s = %s", (typed, expected) => expect(fillBlankMatches(typed, expected)).toBe(true));

  it.each([
    ["water", "O2"],
    ["", "O2"],
    ["glucose", "CO2"],
  ])("%s != %s", (typed, expected) => expect(fillBlankMatches(typed, expected)).toBe(false));
});
