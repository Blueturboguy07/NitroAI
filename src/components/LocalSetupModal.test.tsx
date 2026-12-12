// @vitest-environment jsdom
/* Blind test r2, the "Setting up local AI" box:
   15 Linux/Windows: the Ollama address was plain text, the box had no Cancel
      and Escape did nothing; "Use a cloud key instead" only closed the box;
      "Nothing to install by hand" was false where the automatic setup is
      Mac only.
   47 technical words: "pulling 5ee4f07...", "verifying sha256 digest", model
      tags such as "qwen2.5:3b".
   48 the box said "~150 MB" but also downloads the 1.9 GB model. */
import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { LocalSetupEvent } from "../lib/localSetup";

const setup = vi.hoisted(() => ({ run: null as null | ((onEvent: (e: LocalSetupEvent) => void) => Promise<void>) }));
vi.mock("../lib/localSetup", async (original) => ({
  ...(await original<typeof import("../lib/localSetup")>()),
  runLocalSetup: (onEvent: (e: LocalSetupEvent) => void) => setup.run!(onEvent),
}));

import LocalSetupModal from "./LocalSetupModal";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function onPlatform(platform: string) {
  vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
}

const LINUX_ERROR =
  "Automatic Ollama setup isn't available on this platform yet. Install Ollama from https://ollama.com/download, then press Try again.";

describe("15: the error box on Linux and Windows", () => {
  it("the Ollama address is a link that opens in the browser", async () => {
    onPlatform("Linux x86_64");
    setup.run = async () => { throw new Error(LINUX_ERROR); };
    render(<LocalSetupModal onDone={vi.fn()} onCancel={vi.fn()} />);
    const link = await screen.findByRole("link", { name: "https://ollama.com/download" });
    expect(link).toHaveAttribute("href", "https://ollama.com/download");
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.getByText(/then press Try again\./)).toBeInTheDocument();
  });

  it('has a Cancel button, and no "Use a cloud key instead" that only closes the box', async () => {
    onPlatform("Linux x86_64");
    setup.run = async () => { throw new Error(LINUX_ERROR); };
    const onCancel = vi.fn();
    const user = userEvent.setup();
    render(<LocalSetupModal onDone={vi.fn()} onCancel={onCancel} />);
    await screen.findByText("Couldn't set up local AI");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Use a cloud key instead/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("Escape closes the box, in the error and while it works", async () => {
    onPlatform("Win32");
    setup.run = async () => { throw new Error(LINUX_ERROR); };
    const onCancel = vi.fn();
    const user = userEvent.setup();
    const { unmount } = render(<LocalSetupModal onDone={vi.fn()} onCancel={onCancel} />);
    await screen.findByText("Couldn't set up local AI");
    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
    unmount();

    setup.run = () => new Promise(() => {});
    render(<LocalSetupModal onDone={vi.fn()} onCancel={onCancel} />);
    await screen.findByText("Setting up local AI");
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it('does not say "Nothing to install by hand" where the automatic setup is Mac only', async () => {
    onPlatform("Win32");
    setup.run = () => new Promise(() => {});
    render(<LocalSetupModal onDone={vi.fn()} onCancel={vi.fn()} />);
    await screen.findByText("Setting up local AI");
    expect(screen.queryByText(/Nothing to install by hand/)).not.toBeInTheDocument();
  });

  it('on a Mac it still says "Nothing to install by hand" (the app installs it)', async () => {
    onPlatform("MacIntel");
    setup.run = () => new Promise(() => {});
    render(<LocalSetupModal onDone={vi.fn()} onCancel={vi.fn()} />);
    expect(await screen.findByText(/Nothing to install by hand/)).toBeInTheDocument();
  });
});

describe("47: plain words while it downloads", () => {
  it('shows "Downloading the AI model..." and a percent, not "pulling 5ee4f07..." or the model tag', async () => {
    onPlatform("MacIntel");
    let send: (e: LocalSetupEvent) => void = () => {};
    setup.run = (onEvent) => {
      send = onEvent;
      return new Promise(() => {});
    };
    render(<LocalSetupModal onDone={vi.fn()} onCancel={vi.fn()} />);
    await screen.findByText("Setting up local AI");
    act(() => send({ phase: "pulling", model: "qwen2.5:3b", message: "pulling 5ee4f07cdb9b", percent: 45 }));
    expect(screen.getByText("Downloading the AI model…")).toBeInTheDocument();
    expect(screen.getByText("Downloading… 45%")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/pulling|5ee4f07|qwen2\.5/);

    act(() => send({ phase: "pulling", model: "qwen2.5:3b", message: "verifying sha256 digest", percent: 100 }));
    expect(screen.getByText("Checking the download…")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/sha256|digest/);

    act(() => send({ phase: "pulling", model: "nomic-embed-text", message: "pulling 970aa74c0a90", percent: 10 }));
    expect(screen.getByText("Downloading a small search model…")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/nomic/);
  });
});

describe("48: the box states the full download size", () => {
  it("Mac, default model: about 2.4 GB in all, not only the ~150 MB runtime", async () => {
    onPlatform("MacIntel");
    setup.run = () => new Promise(() => {});
    render(<LocalSetupModal onDone={vi.fn()} onCancel={vi.fn()} />);
    expect(await screen.findByText(/about 2\.4 GB in all/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/150 MB/);
  });

  it("Windows and Linux (the AI program is installed by hand): about 2.2 GB", async () => {
    onPlatform("Linux x86_64");
    setup.run = () => new Promise(() => {});
    render(<LocalSetupModal onDone={vi.fn()} onCancel={vi.fn()} />);
    expect(await screen.findByText(/about 2\.2 GB/)).toBeInTheDocument();
  });

  it("another model: no size it cannot know", async () => {
    onPlatform("MacIntel");
    setup.run = () => new Promise(() => {});
    render(<LocalSetupModal models={{ chatModel: "llama3.1:8b" }} onDone={vi.fn()} onCancel={vi.fn()} />);
    expect(await screen.findByText(/the AI model you picked/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/2\.4 GB/);
  });
});
