// @vitest-environment jsdom
/* Blind test r2, quiz rows (v0.2.12).
   - 7 (sev 3): in local mode the Quiz screen turned the whole window white,
     every time. Repro: the real v0.2.12 generateQuiz + LocalEngine against
     Ollama qwen2.5:3b on a clean Ubuntu 24.04 cloud machine. Run 2 of 2 gave a
     true_false question with no "options" (fixtures/quiz-qwen2.5-3b-run2.json,
     question 6). QuizView called q.options.map on it: a render error, and
     React removes the whole tree (white window). The data is saved, so each
     open of the Quiz tab crashed again.
   - 22 (sev 2): a right fill-in answer marked wrong. The same model output has
     a fill_blank with 4 options and correctIndex 3 ("CO2"); the check compared
     the typed text with options[0] ("glucose"), and showed no expected answer.
   - 13 (sev 2): after a restart the quiz came back in a new order with no
     answers and "0 / 10 correct", while Mastery kept the old scores.
   - 21 (sev 2): a quiz build that runs while the person opens another tab
     was lost: the tab showed only "Generate quiz" on return.
   - 58 (sev 1): long topic names were cut in "Mastery by topic". */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Note, QuizAttempt, QuizQuestion } from "../lib/types";
import qwenRun2 from "./fixtures/quiz-qwen2.5-3b-run2.json";

const state = vi.hoisted(() => ({
  questions: [] as unknown[],
  attempts: [] as unknown[],
  generate: null as null | (() => Promise<unknown>),
}));

vi.mock("../lib/app", () => {
  // One repo and one engine for every render, as in the app (a new object per
  // render would re-run the load effect without end).
  const app = {
    repo: {
      questionsFor: async () => state.questions,
      attemptsFor: async () => state.attempts,
      putQuestions: async (qs: unknown[]) => void state.questions.push(...qs),
      replaceQuestions: async (_noteId: string, qs: unknown[]) => void (state.questions = [...qs]),
      putAttempt: async (a: unknown) => void state.attempts.push(a),
      resetQuiz: async () => void (state.attempts = []),
    },
    engine: {},
  };
  return { useApp: () => app };
});

vi.mock("../lib/generation", async (orig) => {
  const real = await orig<typeof import("../lib/generation")>();
  return {
    ...real,
    generateQuiz: (...args: unknown[]) =>
      state.generate ? state.generate() : (real.generateQuiz as (...a: unknown[]) => unknown)(...args),
  };
});

const { default: QuizView } = await import("./QuizView");

const note: Note = {
  id: "n1",
  title: "BIOL 111 Lecture 9 - Cellular Respiration",
  sourceKind: "pdf",
  sourceText: "Cellular respiration: glycolysis, pyruvate oxidation, citric acid cycle, oxidative phosphorylation.",
  blocks: [{ id: "b1", type: "paragraph", text: "Cellular respiration." }],
  createdAt: 0,
  updatedAt: 0,
  lastOpenedAt: 0,
} as unknown as Note;

beforeEach(() => {
  state.questions = JSON.parse(JSON.stringify(qwenRun2));
  state.attempts = [];
  state.generate = null;
});
afterEach(() => cleanup());

const card = (text: RegExp) => screen.getByText(text).closest(".rounded-card") as HTMLElement;

describe("QuizView with the quiz qwen2.5:3b made (problem 7)", () => {
  it("shows every question; the true/false question with no options gets True and False", async () => {
    render(<QuizView note={note} />);
    expect(await screen.findByText("0 / 10 correct")).toBeInTheDocument();
    const tf = card(/Fermentation makes more ATP than aerobic respiration/);
    expect(within(tf).getByRole("button", { name: "True" })).toBeInTheDocument();
    expect(within(tf).getByRole("button", { name: "False" })).toBeInTheDocument();
    await userEvent.click(within(tf).getByRole("button", { name: "False" }));
    expect(await screen.findByText("1 / 10 correct")).toBeInTheDocument();
  });

  it("saved data that cannot be shown never turns the screen white", async () => {
    state.questions = [
      { id: "x1", noteId: "n1", type: "mcq", topic: "T", difficulty: "basic", question: { text: "an object" }, options: "abc", correctIndex: 0, explanation: "" },
      { id: "x2", noteId: "n1", type: "mcq", topic: "T", difficulty: "basic", question: "Two options and an index out of range?", options: ["a", "b"], correctIndex: 5, explanation: "" },
    ];
    render(<QuizView note={note} />);
    // Nothing usable: the person gets the Generate form again, not a white window.
    expect(await screen.findByRole("button", { name: /generate quiz/i })).toBeInTheDocument();
  });
});

describe("fill-in answers (problem 22)", () => {
  it("checks against the option at correctIndex, and shows the expected answer on a wrong mark", async () => {
    render(<QuizView note={note} />);
    await screen.findByText("0 / 10 correct");
    const q = card(/Each pyruvate loses one carbon as ___/);
    await userEvent.type(within(q).getByPlaceholderText(/type your answer/i), "co2");
    await userEvent.click(within(q).getByRole("button", { name: "Check" }));
    expect(await screen.findByText("1 / 10 correct")).toBeInTheDocument();

    const q2 = card(/Muscle cells and some bacteria use lactic acid fermentation/);
    await userEvent.type(within(q2).getByPlaceholderText(/type your answer/i), "photosynthesis");
    await userEvent.click(within(q2).getByRole("button", { name: "Check" }));
    expect(await within(q2).findByText(/^Answer:/)).toBeInTheDocument();
  });

  it("accepts oxygen for O2, any case, with or without 'the'", async () => {
    state.questions = [
      { id: "f1", noteId: "n1", type: "fill_blank", topic: "ETC", difficulty: "basic", question: "The final electron acceptor is ___.", options: ["O2"], correctIndex: 0, explanation: "Oxygen accepts the electrons." },
      { id: "f2", noteId: "n1", type: "fill_blank", topic: "ETC", difficulty: "basic", question: "The enzyme that makes ATP is ___.", options: ["ATP synthase"], correctIndex: 0, explanation: "" },
    ];
    render(<QuizView note={note} />);
    await screen.findByText("0 / 2 correct");
    const q = card(/final electron acceptor/);
    await userEvent.type(within(q).getByPlaceholderText(/type your answer/i), "Oxygen");
    await userEvent.click(within(q).getByRole("button", { name: "Check" }));
    const q2 = card(/enzyme that makes ATP/);
    await userEvent.type(within(q2).getByPlaceholderText(/type your answer/i), "the atp synthase.");
    await userEvent.click(within(q2).getByRole("button", { name: "Check" }));
    expect(await screen.findByText("2 / 2 correct")).toBeInTheDocument();
  });
});

describe("a restart keeps the quiz (problem 13)", () => {
  it("shows the saved order and the saved answers", async () => {
    const qs: QuizQuestion[] = [
      { id: "zz", noteId: "n1", type: "mcq", topic: "A", difficulty: "basic", question: "First question?", options: ["a", "b"], correctIndex: 0, explanation: "", order: 0 },
      { id: "aa", noteId: "n1", type: "mcq", topic: "A", difficulty: "basic", question: "Second question?", options: ["c", "d"], correctIndex: 1, explanation: "", order: 1 },
    ];
    // The store returns rows in key order (aa before zz), not in quiz order.
    state.questions = [qs[1], qs[0]];
    const attempt: QuizAttempt = { id: "t1", noteId: "n1", questionId: "zz", topic: "A", correct: true, at: 1, chosen: 0 };
    state.attempts = [attempt];
    render(<QuizView note={note} />);
    expect(await screen.findByText("1 / 2 correct")).toBeInTheDocument();
    const texts = screen.getAllByText(/question\?$/).map((n) => n.textContent);
    expect(texts[0]).toMatch(/First question/);
    expect(within(card(/First question/)).getByRole("button", { name: "a" })).toBeDisabled();
  });

  it("Reset quiz clears the marks and the score together", async () => {
    state.attempts = [{ id: "t1", noteId: "n1", questionId: (qwenRun2 as QuizQuestion[])[0].id, topic: "Glycolysis", correct: true, at: 1, chosen: (qwenRun2 as QuizQuestion[])[0].correctIndex }];
    render(<QuizView note={note} />);
    expect(await screen.findByText("1 / 10 correct")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /reset quiz/i }));
    expect(await screen.findByText("0 / 10 correct")).toBeInTheDocument();
  });
});

describe("a quiz build survives a tab change (problem 21)", () => {
  it("shows the running build on return, then the quiz", async () => {
    state.questions = [];
    let finish!: (v: unknown) => void;
    state.generate = () => new Promise((r) => (finish = r));
    const first = render(<QuizView note={note} />);
    await userEvent.click(await screen.findByRole("button", { name: /generate quiz/i }));
    expect(screen.getByText(/building your quiz/i)).toBeInTheDocument();
    first.unmount(); // the person opens Flashcards

    render(<QuizView note={note} />); // and comes back
    expect(await screen.findByText(/building your quiz/i)).toBeInTheDocument();
    await act(async () => finish(JSON.parse(JSON.stringify(qwenRun2))));
    expect(await screen.findByText("0 / 10 correct")).toBeInTheDocument();
  });

  it("names the cause when the build fails", async () => {
    state.questions = [];
    state.generate = () => Promise.reject(new Error("Ollama is not running"));
    render(<QuizView note={note} />);
    await userEvent.click(await screen.findByRole("button", { name: /generate quiz/i }));
    await waitFor(() => expect(screen.getByText(/Ollama is not running/)).toBeInTheDocument());
  });
});

describe("Mastery by topic (problem 58)", () => {
  it("does not cut long topic names", async () => {
    state.questions = [{ id: "m1", noteId: "n1", type: "mcq", topic: "Oxidative phosphorylation — chemiosmosis and the proton gradient", difficulty: "basic", question: "Q?", options: ["a", "b"], correctIndex: 0, explanation: "" }];
    render(<QuizView note={note} />);
    const name = await screen.findByText("Oxidative phosphorylation — chemiosmosis and the proton gradient");
    expect(name.className).not.toMatch(/\btruncate\b/);
  });
});
