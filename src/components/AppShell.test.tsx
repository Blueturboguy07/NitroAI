// @vitest-environment jsdom
/* Blind test r2, problem 42: the corner showed "You" and "N" for every
   account. A linked computer shows the publik handle. */
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

vi.mock("../lib/localApi", () => ({ localFetch: async () => new Response("{}", { status: 401, headers: { "content-type": "application/json" } }) }));
const { default: AppShell } = await import("./AppShell");
const { resetBalance, setBalance } = await import("../lib/publik");

const shell = () =>
  render(
    <MemoryRouter>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/" element={<p>home</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

afterEach(() => {
  cleanup();
  resetBalance();
});

describe("the account in the corner", () => {
  it("not linked: You", () => {
    shell();
    expect(screen.getByText("You")).toBeInTheDocument();
  });
  it("linked: the publik handle and its first letter", () => {
    shell();
    act(() => setBalance({ handle: "mann" }));
    expect(screen.getByText("@mann")).toBeInTheDocument();
    expect(screen.getByText("M")).toBeInTheDocument();
  });
});
