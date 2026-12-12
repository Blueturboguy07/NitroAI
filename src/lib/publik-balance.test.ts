/* Blind test r2, problem 45: Settings' balance line stayed on "updating..."
   for 14 to 73 s, also after a press on Refresh; only a restart cleared it.
   A streamed call marks the balance stale, and the wallet refresh never
   cleared that mark. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchPublikWallet, getBalance, resetBalance, usageToBalance } from "./publik";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetBalance();
});

function walletResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

describe('45: the balance line does not stay on "updating..."', () => {
  it("a wallet refresh after a streamed call clears the stale mark", async () => {
    usageToBalance({ balanceMicros: 8_150_000, chargeMicros: 20_000, streamed: true });
    expect(getBalance().stale).toBe(true);
    vi.stubGlobal("fetch", vi.fn(async () => walletResponse({ balance_micros: 8_130_000, week: { used_micros: 1_870_000, budget_micros: null, resets_at: "2026-12-14T00:00:00Z" } })));
    await fetchPublikWallet();
    expect(getBalance().balanceMicros).toBe(8_130_000);
    expect(getBalance().stale).toBe(false);
  });

  it("a refresh that fails also drops the stale mark: the last known balance shows, with no endless 'updating...'", async () => {
    usageToBalance({ balanceMicros: 8_150_000, streamed: true });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    expect(await fetchPublikWallet()).toBeNull();
    expect(getBalance().balanceMicros).toBe(8_150_000);
    expect(getBalance().stale).toBe(false);
  });

  it("a refresh that never answers times out, then drops the stale mark", async () => {
    vi.useFakeTimers();
    usageToBalance({ balanceMicros: 8_150_000, streamed: true });
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)))),
    );
    const pending = fetchPublikWallet();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await pending).toBeNull();
    expect(getBalance().stale).toBe(false);
  });
});
