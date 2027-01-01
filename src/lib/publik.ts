/* Renderer side of publik API. Mirrors localSetup.ts: everything goes to the
   local server's /api/publik/* routes with relative URLs, and a non-JSON
   answer means "no desktop shell here" (plain `npm run dev`).

   The renderer never sees the pk_ key. It learns whether publik is
   available / provisioned / disconnected, asks the server to mint AFTER the
   user accepted the disclosure, and keeps a small balance store fed by the
   x-publik-* headers of every call (with GET /wallet as the fallback). */

import { EngineError, type EngineCapabilities } from "./engine/types";
import type { UsageHeaders } from "./engine/openai";
import { cta, settings as copy } from "./publikCopy";
import { localFetch } from "./localApi";

export interface PublikStatus {
  /* Can publik be offered on this machine at all (a build token, a
     credential file, or PUBLIK_API_KEY)? False in forks and dev builds. */
  available: boolean;
  state: "unprovisioned" | "ready" | "disconnected";
  source?: "env" | "file";
  baseUrl: string;
  models?: Record<string, string>;
  dialects?: string[];
  lines?: string[] | null;
  claimUrl?: string | null;
  claimCode?: string | null;
  installId?: string;
  disclosureVersion?: number;
  starterMicros?: number | null;
  balanceMicros?: number | null;
  mintedAt?: string | null;
  /* On the provision answer only. */
  ok?: boolean;
  minted?: boolean;
  reason?: string | null;
}

const NO_SERVER: PublikStatus = { available: false, state: "unprovisioned", baseUrl: "/api/publik/v1", reason: "no_server" };

async function call(path: string, init?: RequestInit, timeoutMs = 12_000): Promise<PublikStatus> {
  try {
    const res = await localFetch(path, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    if (!(res.headers.get("content-type") ?? "").includes("application/json")) return NO_SERVER;
    return (await res.json()) as PublikStatus;
  } catch {
    return { ...NO_SERVER, reason: "network" };
  }
}

export function fetchPublikStatus(): Promise<PublikStatus> {
  return call("/api/publik/status", undefined, 5000);
}

/* Consent precedes mint: call this only from the disclosure's "Continue".
   `force` = an explicit Reconnect after the install was removed. */
export function provisionPublik(disclosureVersion: number, force = false): Promise<PublikStatus> {
  return call(
    "/api/publik/provision",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ disclosure_version: disclosureVersion, force }),
    },
    20_000,
  );
}

export function forgetPublik(): Promise<PublikStatus> {
  return call("/api/publik/forget", { method: "POST" });
}

export function disconnectPublik(): Promise<PublikStatus> {
  return call("/api/publik/disconnect", { method: "POST" });
}

/* GET /wallet (R21 §2.3 shape) — the balance line's fallback and refresh. */
export interface PublikWallet {
  balance_micros: number;
  claim_state?: "anonymous" | "claimed";
  starter?: { remaining_micros: number; expires_at?: string };
  plan?: { id: string; label: string; monthly_micros: number; kind?: string };
  /* Extra credit that was bought, on top of a plan. */
  pack?: { remaining_micros?: number };
  week?: { used_micros: number; budget_micros: number | null; resets_at: string };
  daily_cap_micros?: number;
  spent_today_micros?: number;
  claim_url?: string | null;
  add_credit_url?: string | null;
  /* A claimed wallet names its publik account (blind test r2, problem 42). */
  account?: { handle?: string | null } | null;
}

/* The wallet refresh gives up after this long (the answer and its body). */
export const WALLET_TIMEOUT_MS = 6000;

/* A refresh that failed or timed out: the last known balance stays, with no
   "updating…" after it. Before, the stale mark of a streamed call stayed
   until a restart (blind test r2: "updating..." for 14 to 73 s). */
function dropStale(): null {
  if (balance.stale) setBalance({ stale: false });
  return null;
}

export async function fetchPublikWallet(): Promise<PublikWallet | null> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(new DOMException("The balance refresh timed out.", "TimeoutError")), WALLET_TIMEOUT_MS);
  try {
    const res = await localFetch("/api/publik/wallet", { signal: stop.signal });
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("application/json")) return dropStale();
    const w = (await res.json()) as PublikWallet;
    if (typeof w.balance_micros !== "number") return dropStale();
    setBalance({
      balanceMicros: w.balance_micros,
      claimState: w.claim_state,
      starterRemainingMicros: w.starter?.remaining_micros,
      weekUsedMicros: w.week?.used_micros,
      weekBudgetMicros: w.week?.budget_micros ?? null,
      weekResetsAt: w.week?.resets_at,
      dailyCapMicros: w.daily_cap_micros,
      spentTodayMicros: w.spent_today_micros,
      onPlan: w.plan?.kind === "plan",
      extraCredit: (w.pack?.remaining_micros ?? 0) > 0,
      claimUrl: publikUrl(w.claim_url) ?? undefined,
      addCreditUrl: publikUrl(w.add_credit_url) ?? undefined,
      handle: typeof w.account?.handle === "string" && w.account.handle ? w.account.handle : undefined,
      source: "wallet",
      // The wallet has the settled balance: the line is up to date now.
      stale: false,
    });
    return w;
  } catch {
    return dropStale();
  } finally {
    clearTimeout(timer);
  }
}

/* ---- Balance store (tiny event emitter, no prop drilling) ---------------- */

export interface PublikBalance {
  balanceMicros?: number;
  claimState?: string;
  starterRemainingMicros?: number;
  weekUsedMicros?: number;
  weekBudgetMicros?: number | null;
  weekResetsAt?: string;
  dailyCapMicros?: number;
  spentTodayMicros?: number;
  onPlan?: boolean;
  extraCredit?: boolean;
  lastChargeMicros?: number;
  lastReservedMicros?: number;
  claimUrl?: string;
  addCreditUrl?: string;
  /* The publik account's handle, when this computer is linked (problem 42). */
  handle?: string;
  /* The starter grant from the mint reply (status.starterMicros) — the
     denominator of the "below 20%" banner. Never hardcoded. */
  starterMicros?: number;
  /* The last 402 (contract §12.3): the server's own message plus exactly one
     link, top_up_url. Cleared by the next successful metered call. */
  creditNotice?: { message: string; url: string; claimState?: string; at: number } | null;
  /* "headers" after a metered call, "wallet" after GET /wallet. Streams
     settle after their headers, so a streamed call marks the balance stale
     until the next wallet refresh. */
  source?: "headers" | "wallet";
  stale?: boolean;
  updatedAt?: number;
}

let balance: PublikBalance = {};
const listeners = new Set<(b: PublikBalance) => void>();

export function getBalance(): PublikBalance {
  return balance;
}

export function setBalance(patch: PublikBalance): void {
  balance = { ...balance, ...patch, updatedAt: Date.now() };
  for (const l of listeners) l(balance);
}

export function resetBalance(): void {
  balance = {};
  for (const l of listeners) l(balance);
}

export function subscribeBalance(fn: (b: PublikBalance) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/* The engine's onUsage hook → the store. */
export function usageToBalance(u: UsageHeaders): void {
  setBalance({
    ...(u.balanceMicros !== undefined ? { balanceMicros: u.balanceMicros } : {}),
    ...(u.claimState !== undefined ? { claimState: u.claimState } : {}),
    ...(u.starterRemainingMicros !== undefined ? { starterRemainingMicros: u.starterRemainingMicros } : {}),
    ...(u.weekUsedMicros !== undefined ? { weekUsedMicros: u.weekUsedMicros } : {}),
    ...(u.weekBudgetMicros !== undefined ? { weekBudgetMicros: u.weekBudgetMicros } : {}),
    ...(u.weekResetsAt !== undefined ? { weekResetsAt: u.weekResetsAt } : {}),
    ...(u.chargeMicros !== undefined ? { lastChargeMicros: u.chargeMicros } : {}),
    ...(u.reservedMicros !== undefined ? { lastReservedMicros: u.reservedMicros } : {}),
    source: "headers",
    stale: u.streamed,
    creditNotice: null,
  });
}

/* Status → store: the starter grant and the claim link travel with the
   credential, not with the wallet, so buildEngine() seeds them from here. */
export function statusToBalance(s: PublikStatus): void {
  const patch: PublikBalance = {};
  if (typeof s.starterMicros === "number") patch.starterMicros = s.starterMicros;
  const claimUrl = publikUrl(s.claimUrl);
  if (claimUrl) patch.claimUrl = claimUrl;
  if (Object.keys(patch).length) setBalance(patch);
}

/* Contract §12.3 / task item 3: a 402 (or a spend cap with a link) becomes a
   non-blocking banner. Called from describeError(), i.e. by every surface
   that already shows the inline error, so nothing new has to be wired. */
export function noteCreditError(e: unknown): void {
  const action = creditAction(e);
  if (!action || !(e instanceof EngineError)) return;
  setBalance({
    creditNotice: { message: e.message, url: action.url, claimState: e.detail.claimState, at: Date.now() },
    ...(e.detail.claimState !== undefined ? { claimState: e.detail.claimState } : {}),
  });
}

export function clearCreditNotice(): void {
  if (balance.creditNotice) setBalance({ creditNotice: null });
}

/* The starter is "low" below 20% of the grant while the install is still
   anonymous (contract §12; task item 3). Both numbers come from the server.
   Since migration 0059 a new install is minted at $0.00 (starterMicros 0) and
   the one free grant lands at link time, when the install is already
   claimed, so this fires only for an install minted before 0059 that still
   has part of its old starter. */
export const LOW_STARTER_FRACTION = 0.2;
export function starterIsLow(b: PublikBalance): boolean {
  if ((b.claimState ?? "anonymous") === "claimed") return false;
  if (typeof b.starterRemainingMicros !== "number" || typeof b.starterMicros !== "number" || b.starterMicros <= 0) return false;
  return b.starterRemainingMicros < b.starterMicros * LOW_STARTER_FRACTION;
}

/* ---- Formatting ---------------------------------------------------------- */

export function dollars(micros: number): string {
  const d = micros / 1_000_000;
  if (micros !== 0 && Math.abs(micros) < 10_000) return `$${d.toFixed(4)}`;
  return `$${d.toFixed(2)}`;
}

/* No plan: "$4.87 left", the money that was bought. With a plan: the share of
   the plan, never an amount (owner, Dec 31 2026). Only a plan has a budget. */
export function balanceLine(b: PublikBalance): string {
  const budget = b.weekBudgetMicros ?? 0;
  if (b.onPlan || budget > 0) {
    if (budget > 0) {
      const pct = Math.min(100, Math.max(0, Math.round(((b.weekUsedMicros ?? 0) / budget) * 100)));
      return `${pct}% of your plan used${b.extraCredit ? ", and you have extra credit" : ""}`;
    }
    return `Your publik plan is active${b.extraCredit ? ", and you have extra credit" : ""}`;
  }
  return b.balanceMicros === undefined ? "" : `${dollars(b.balanceMicros)} left`;
}

/* Capability bits: the gateway carries every line (contract §3.1); an
   optional per-install `lines` list can narrow them without an app release. */
export function linesToCapabilities(lines: string[] | null | undefined): EngineCapabilities {
  if (!Array.isArray(lines)) return { chat: true, transcription: true, tts: true, embeddings: true };
  return {
    chat: lines.includes("chat"),
    transcription: lines.includes("audio") || lines.includes("transcription"),
    tts: lines.includes("tts") || lines.includes("speech"),
    embeddings: lines.includes("embeddings"),
  };
}

/* Contract §11.4: claim_url / add_credit_url / plans_url are always on
   https://publikhq.com/…; anything else is dropped before it can be opened. */
export function publikUrl(u: unknown): string | null {
  return typeof u === "string" && /^https:\/\/publikhq\.com\//.test(u) ? u : null;
}

/* ---- Errors → what the UI shows ------------------------------------------ */

export interface CreditAction {
  label: string;
  url: string;
}

/* A 402 renders the message plus EXACTLY ONE link: top_up_url. */
export function creditAction(e: unknown): CreditAction | null {
  if (e instanceof EngineError && e.kind === "credit") {
    const url = publikUrl(e.detail.topUpUrl);
    if (url) {
      return {
        label: e.detail.claimState === "claimed" ? copy.addPlanLabel : cta.linkLabel,
        url,
      };
    }
  }
  return null;
}

/* The message to show for a publik engine error (R21 §4.1 states). */
export function publikErrorMessage(e: unknown): string | null {
  if (!(e instanceof EngineError)) return null;
  if (e.kind === "credit") {
    if (e.detail.retryAfterSeconds && !e.detail.topUpUrl) return e.message;
    // Contract §12.3: the gateway's message already carries the justification
    // and says what the link does — render it as is. The local copy is only
    // for a reply with no usable message.
    if (e.message.trim()) return e.message;
    return e.detail.claimState === "claimed" ? copy.exhaustedClaimed : copy.exhaustedAnonymous;
  }
  if (e.kind === "auth" && e.detail.disconnected) return copy.disconnected;
  return null;
}

export function openExternal(url: string): void {
  window.open(url, "_blank", "noopener");
}

/* One shape for every error surface: the text to show and, for a publik 402,
   the single link to render next to it. */
export interface ShownError {
  message: string;
  action: CreditAction | null;
}

export function describeError(e: unknown, fallback = "Something went wrong."): ShownError {
  const message = publikErrorMessage(e) ?? (e instanceof Error ? e.message : fallback);
  noteCreditError(e);
  globalThis.PublikReport?.note(message); // "Messages" of Report a Bug
  return { message, action: creditAction(e) };
}
