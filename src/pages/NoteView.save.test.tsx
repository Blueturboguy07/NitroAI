// @vitest-environment jsdom
/* Report 90912324: an edit made just before the window closes must be saved.
   The editor saved blocks 400 ms after the last key, and the title only when the field lost focus. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
});
afterEach(cleanup);

async function open() {
  const { AppProvider, getRepo } = await import("../lib/app");
  const { default: NoteView } = await import("./NoteView");
  const repo = await getRepo();
  const t = Date.now();
  await repo.putNote({ id: "n1", title: "Old title", sourceKind: "blank", sourceText: "", blocks: [], createdAt: t, updatedAt: t, lastOpenedAt: t });
  const view = render(
    <MemoryRouter initialEntries={["/notes/n1/editor"]}>
      <AppProvider>
        <Routes>
          <Route path="/notes/:id/:view" element={<NoteView />} />
        </Routes>
      </AppProvider>
    </MemoryRouter>,
  );
  const title = await screen.findByDisplayValue("Old title");
  return { repo, view, title };
}

describe("an edit made just before the close is saved", () => {
  it("the title, with the field still focused, when the window closes", async () => {
    const { repo, title } = await open();
    fireEvent.change(title, { target: { value: "New title" } });
    fireEvent(window, new Event("beforeunload"));
    await waitFor(async () => expect((await repo.getNote("n1"))?.title).toBe("New title"), { timeout: 200 });
  });

  it("the text, when the editor closes less than 400 ms after the last key", async () => {
    const { repo, view } = await open();
    const user = userEvent.setup();
    await user.click(screen.getByText("Type / for command menu", { exact: false }));
    await user.keyboard("last words");
    view.unmount();
    await waitFor(async () => expect(JSON.stringify((await repo.getNote("n1"))?.blocks)).toContain("last words"), { timeout: 200 });
  });
});
