// @vitest-environment jsdom
/* Blind test r2, problem 14: "Your publik balance is too low" offered only
   paid ways (the trial needs a card) and an own key. All three testers with
   no money found the free local mode only with help. A 402 notice now also
   points to it, as an in-app link (the one external link stays top_up_url). */
import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ErrorNotice } from "./PublikNotice";

afterEach(cleanup);

const CREDIT = {
  message: "Your publik balance is too low for this request. Start the 7-day free trial or add a plan at the link below, or use your own key.",
  action: { label: "Add a plan or pack", url: "https://publikhq.com/wallet" },
};

describe("ErrorNotice for a 402", () => {
  it("names the free local mode with an in-app link to Settings", () => {
    render(
      <MemoryRouter>
        <ErrorNotice err={CREDIT} />
      </MemoryRouter>,
    );
    const free = screen.getByRole("link", { name: /Run NitroAI free on this computer/ });
    expect(free).toHaveAttribute("href", "/settings");
    // Still exactly one external link: the top-up button.
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("other errors get no local-mode line", () => {
    render(
      <MemoryRouter>
        <ErrorNotice err={{ message: "Something went wrong.", action: null }} />
      </MemoryRouter>,
    );
    expect(screen.queryByText(/free on this computer/)).not.toBeInTheDocument();
  });

  it("outside a router it still renders (plain text, no link)", () => {
    render(<ErrorNotice err={CREDIT} />);
    expect(screen.getByText(/Run NitroAI free on this computer/)).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
