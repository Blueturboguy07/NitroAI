// @vitest-environment jsdom
/* Report 5e31256e: the Language field showed a pencil and did nothing. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("not found", { status: 404 })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("the language can be chosen and is stored", async () => {
  localStorage.setItem("nitroai.prefs", JSON.stringify({ mode: "local", onboarded: true, language: "English" }));
  const { AppProvider } = await import("../lib/app");
  const { default: Settings } = await import("./Settings");
  render(
    <MemoryRouter>
      <AppProvider>
        <Settings />
      </AppProvider>
    </MemoryRouter>,
  );
  const field = screen.getByRole("combobox", { name: "Language of your notes" });
  expect(field).toHaveDisplayValue("Same as the document");
  await userEvent.setup().selectOptions(field, "French (Français)");
  expect(field).toHaveValue("French");
  const { getEnginePrefs } = await import("../lib/prefs");
  expect(getEnginePrefs().language).toBe("French");
});
