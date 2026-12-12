// @vitest-environment jsdom
/* Blind test r2 (v0.2.12), small screen problems:
   29 "Export PDF" opened the Print box; now the desktop app saves a file.
   31 dashboard "Create new notes" cards cut their titles ("Blank doc...").
   33 the tool icons on the left of a note had no labels.
   54 the podcast put "Generate audio" at the very bottom of a long script.
   16 long jobs showed only a spinner for minutes in local mode. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { Note } from "../lib/types";

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (window as { nitroDesktop?: unknown }).nitroDesktop;
});

function note(): Note {
  const t = Date.now();
  return {
    id: "note-r2",
    title: "Cellular Respiration: Stages",
    sourceKind: "text",
    sourceText: "Cells make ATP.",
    blocks: [{ id: "b1", type: "paragraph", text: "Cells make ATP from glucose." }],
    createdAt: t,
    updatedAt: t,
    lastOpenedAt: t,
  };
}

async function renderNote(view = "editor") {
  const { AppProvider, getRepo } = await import("../lib/app");
  const { default: NoteView } = await import("../pages/NoteView");
  const repo = await getRepo();
  await repo.putNote(note());
  render(
    <MemoryRouter initialEntries={[`/notes/note-r2/${view}`]}>
      <AppProvider>
        <Routes>
          <Route path="/notes/:id/:view" element={<NoteView />} />
        </Routes>
      </AppProvider>
    </MemoryRouter>,
  );
  return repo;
}

describe("31: dashboard cards show their whole title", () => {
  it('the card text may wrap to two lines; it is not cut to one line ("Blank doc...")', async () => {
    const { AppProvider } = await import("../lib/app");
    const { default: Dashboard } = await import("../pages/Dashboard");
    render(
      <MemoryRouter>
        <AppProvider>
          <Dashboard />
        </AppProvider>
      </MemoryRouter>,
    );
    for (const text of ["Blank document", "Start from scratch", "Document upload", "PDF, Word (.docx), .txt or .md"]) {
      const el = await screen.findByText(text);
      expect(el).not.toHaveClass("truncate");
      expect(el).toHaveClass("line-clamp-2");
    }
  });
});

describe("33: the note's tool icons have labels", () => {
  it("each tool on the left shows a word under its icon", async () => {
    await renderNote();
    await screen.findByDisplayValue("Cellular Respiration: Stages");
    const rail = screen.getByRole("navigation", { name: "Note tools" });
    for (const [name, word] of [
      ["Editor", "Editor"],
      ["Chat", "Chat"],
      ["Podcast", "Podcast"],
      ["Explainer video", "Video"],
      ["Flashcards", "Flashcards"],
      ["Quiz", "Quiz"],
    ]) {
      const link = within(rail).getByRole("link", { name });
      expect(link).toHaveTextContent(word);
    }
  });
});

describe("29: Export PDF in the note's menu", () => {
  it("the desktop app saves the PDF and says where; no print window", async () => {
    const savePdf = vi.fn(async () => ({ ok: true, path: "/Users/me/Documents/Cellular Respiration Stages.pdf" }));
    (window as { nitroDesktop?: unknown }).nitroDesktop = { savePdf };
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const user = userEvent.setup();
    await renderNote();
    await screen.findByDisplayValue("Cellular Respiration: Stages");
    await user.click(screen.getByRole("button", { name: "More" }));
    await user.click(screen.getByRole("button", { name: "Export PDF" }));
    expect(savePdf).toHaveBeenCalledTimes(1);
    expect((savePdf.mock.calls[0] as unknown as [string, string])[1]).toBe("Cellular Respiration Stages.pdf");
    expect(open).not.toHaveBeenCalled();
    expect(await screen.findByRole("status")).toHaveTextContent("Saved Cellular Respiration Stages.pdf");
  });

  it("an error from the desktop app shows in plain words", async () => {
    (window as { nitroDesktop?: unknown }).nitroDesktop = { savePdf: vi.fn(async () => ({ ok: false, error: "NitroAI could not save the PDF. Please try again." })) };
    const user = userEvent.setup();
    await renderNote();
    await screen.findByDisplayValue("Cellular Respiration: Stages");
    await user.click(screen.getByRole("button", { name: "More" }));
    await user.click(screen.getByRole("button", { name: "Export PDF" }));
    expect(await screen.findByRole("status")).toHaveTextContent("NitroAI could not save the PDF. Please try again.");
  });
});

describe("54: the podcast's Generate audio is at the top of the script", () => {
  it("the Audio box comes before the first line of the script", async () => {
    const { AppProvider, getRepo } = await import("../lib/app");
    const { default: PodcastPanel } = await import("./PodcastPanel");
    const repo = await getRepo();
    const n = note();
    await repo.putNote(n);
    const script = Array.from({ length: 30 }, (_, i) => ({ speaker: i % 2 ? "guest" : "host", text: `Line ${i + 1} of the script.`, spoken: `Line ${i + 1}.` })) as never;
    await repo.putPodcast({ id: "p1", noteId: n.id, length: "short", script, createdAt: Date.now() } as never);
    render(
      <MemoryRouter>
        <AppProvider>
          <PodcastPanel note={n} />
        </AppProvider>
      </MemoryRouter>,
    );
    const first = await screen.findByText("Line 1 of the script.");
    const audio = screen.getByRole("heading", { name: "Audio" });
    expect(audio.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("16: long jobs show the time that has passed", () => {
  it("formatElapsed gives m:ss", async () => {
    const { formatElapsed } = await import("./WaitTime");
    expect(formatElapsed(0)).toBe("0:00");
    expect(formatElapsed(72_000)).toBe("1:12");
    expect(formatElapsed(3_725_000)).toBe("62:05");
  });

  it("the counter goes up each second", async () => {
    vi.useFakeTimers();
    const { Elapsed, LocalSlowNote } = await import("./WaitTime");
    render(
      <>
        <Elapsed since={Date.now()} />
        <LocalSlowNote />
      </>,
    );
    expect(screen.getByText("0:00")).toBeInTheDocument();
    expect(screen.getByText("Local mode can take several minutes on this computer.")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(72_000));
    expect(screen.getByText("1:12")).toBeInTheDocument();
  });

  it('the notes job: "Processing <file>..." has the counter; local mode adds the one line, cloud does not', async () => {
    const { JobOverlay } = await import("../pages/Dashboard");
    const t = Date.now();
    const job = { id: "j1", label: "Notes", stage: "ingest", status: "running", progress: 0, message: "Processing Lecture 9.pdf…", createdAt: t, updatedAt: t } as const;
    const { rerender } = render(<JobOverlay job={{ ...job }} local />);
    expect(screen.getByRole("heading")).toHaveTextContent(/^Processing Lecture 9\.pdf… 0:0\d$/);
    expect(screen.getByText("Local mode can take several minutes on this computer.")).toBeInTheDocument();
    rerender(<JobOverlay job={{ ...job }} local={false} />);
    expect(screen.queryByText(/Local mode can take/)).not.toBeInTheDocument();
  });

  it('flashcards in local mode: "Building flashcards..." has the counter and the local-mode line', async () => {
    localStorage.setItem("nitroai.prefs", JSON.stringify({ mode: "local", onboarded: true, language: "English" }));
    // The local AI never answers in this test: the job stays running.
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const { AppProvider, getRepo } = await import("../lib/app");
    const { default: FlashcardsView } = await import("./FlashcardsView");
    const repo = await getRepo();
    const n = note();
    await repo.putNote(n);
    const user = userEvent.setup();
    render(
      <AppProvider>
        <FlashcardsView note={n} />
      </AppProvider>,
    );
    await user.click(await screen.findByRole("button", { name: "Generate flashcards" }));
    const button = await screen.findByRole("button", { name: /Building flashcards/ });
    expect(button).toHaveTextContent(/Building flashcards… 0:0\d/);
    expect(screen.getByText("Local mode can take several minutes on this computer.")).toBeInTheDocument();
  });
});
