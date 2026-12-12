/* Blind test r2:
   48 on a Mac the first "Local" setup failed after about 20 s with "Ollama
      started but isn't responding. Try reopening NitroAI."; "Try again" then
      worked. The first start of the AI program can take longer than 20 s.
   15 the hint on Linux and Windows said "then reopen NitroAI (or use a cloud
      key instead)"; after a manual install, "Try again" is the way on.
   Ollama itself is never started here: fetch is stubbed, and the one program
   started is Node itself, which stops at once. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { ensureServing, MANUAL_INSTALL_HINT, OLLAMA_URL, START_WAIT_MS, waitUntilServing } from "./ollama.mjs";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/* Ollama answers /api/tags only after `readyAfterMs`. */
function stubSlowStart(readyAfterMs) {
  const t0 = Date.now();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url) => {
      if (String(url) !== `${OLLAMA_URL}/api/tags`) throw new Error(`unexpected fetch ${url}`);
      if (Date.now() - t0 < readyAfterMs) throw new TypeError("fetch failed");
      return { ok: true, status: 200, json: async () => ({ models: [] }) };
    }),
  );
}

describe("48: the first start of the local AI program may take longer than 20 s", () => {
  it("waits at least 60 s by default", () => {
    expect(START_WAIT_MS).toBeGreaterThanOrEqual(60_000);
  });

  it("a runtime that answers after 35 s is ready, not an error", async () => {
    vi.useFakeTimers();
    stubSlowStart(35_000);
    const result = waitUntilServing();
    await vi.advanceTimersByTimeAsync(40_000);
    expect(await result).toBe(true);
  });

  it("a runtime that stopped at once fails at once, not after the full wait", async () => {
    vi.useFakeTimers();
    stubSlowStart(Infinity);
    const result = waitUntilServing(START_WAIT_MS, () => true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await result).toBe(false);
  });

  it("a program that stops right after its start is reported in plain words, quickly", async () => {
    stubSlowStart(Infinity);
    // Node with the argument "serve" stops at once (no such script).
    const started = Date.now();
    await expect(ensureServing(process.execPath, "http://127.0.0.1:1")).rejects.toThrow(
      "The local AI program (Ollama) stopped right after it started. Press Try again.",
    );
    expect(Date.now() - started).toBeLessThan(15_000);
  }, 20_000);
});

describe("15: the manual-install hint", () => {
  it('points to the download page and to "Try again", not to a reopen or a cloud key', () => {
    expect(MANUAL_INSTALL_HINT).toContain("https://ollama.com/download");
    expect(MANUAL_INSTALL_HINT).toMatch(/press Try again/);
    expect(MANUAL_INSTALL_HINT).not.toMatch(/reopen|cloud key/i);
  });
});
