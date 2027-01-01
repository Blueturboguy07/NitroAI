/* OpenAI-dialect implementation of the Engine interface. Cloud mode.
   Uses the REST API directly via `fetch` — no SDK dependency.

   Two providers share this class:
     • "openai" — the user's own sk- key against https://api.openai.com/v1
       (unchanged behaviour).
     • "publik" — publik API. The renderer never talks to publikhq.com
       itself: `baseUrl` points at the local server's proxy (/api/publik/v1),
       which attaches the machine's pk_ key and streams the answer back. Model
       names are the publik aliases from the credential; 402/429 credit
       answers become `EngineError kind:"credit"`; the x-publik-* headers feed
       the balance line through `onUsage`. */

import type {
  ChatMessage,
  CompletionOptions,
  Engine,
  EngineCapabilities,
  StructuredOptions,
  TokenHandler,
  TranscriptResult,
  TranscriptSegment,
  TtsOptions,
} from "./types";
import { EngineError, cappedToFrom, incompleteError, readPart, truncatedError, unreachableError, wholeAnswer } from "./types";
import { stripRefusal } from "./refusal";
import { UNREADABLE_AUDIO_MESSAGE } from "../ingest/fileTypes";
import { unsupportedMessage, type Task } from "./router";
import { chunkAudioForUpload, uploadFile, type AudioChunk, type AudioDecoder } from "../audio/chunk";
import { APP_HEADER, isLocalApi } from "../localApi";

const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const ALL_CAPS: EngineCapabilities = { chat: true, transcription: true, tts: true, embeddings: true };

/* What the gateway stamps on every metered call (contract §1). Streams settle
   after the headers, so on a stream only `reservedMicros` is meaningful and the
   balance is reconciled from GET /wallet by the caller. */
export interface UsageHeaders {
  chargeMicros?: number;
  balanceMicros?: number;
  reservedMicros?: number;
  weekUsedMicros?: number;
  weekBudgetMicros?: number | null;
  weekResetsAt?: string;
  claimState?: string;
  starterRemainingMicros?: number;
  model?: string;
  streamed: boolean;
}

export interface OpenAIEngineOptions {
  baseUrl?: string;
  provider?: "openai" | "publik";
  models?: { fast: string; strong: string };
  capabilities?: EngineCapabilities;
  onUsage?: (u: UsageHeaders) => void;
  /* Test seam for the audio chunker (no AudioContext under Node). */
  audioDecoder?: AudioDecoder;
}

export class OpenAIEngine implements Engine {
  readonly mode = "cloud" as const;
  readonly provider: "openai" | "publik";
  private readonly baseUrl: string;
  private readonly models: { fast: string; strong: string };
  private readonly caps: EngineCapabilities;
  private readonly onUsage?: (u: UsageHeaders) => void;
  private readonly audioDecoder?: AudioDecoder;

  constructor(
    private readonly apiKey: string,
    private readonly modelOverride?: string,
    opts: OpenAIEngineOptions = {},
  ) {
    this.provider = opts.provider ?? "openai";
    this.baseUrl = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, "");
    this.models = opts.models ?? { fast: "gpt-4o-mini", strong: "gpt-4o" };
    this.caps = opts.capabilities ?? { ...ALL_CAPS };
    this.onUsage = opts.onUsage;
    this.audioDecoder = opts.audioDecoder;
  }

  capabilities(): EngineCapabilities {
    return { ...this.caps };
  }

  async complete(opts: CompletionOptions, onToken?: TokenHandler): Promise<string> {
    const res = await this.post("/chat/completions", {
      model: this.resolveModel(opts.tier),
      messages: buildMessages(opts),
      stream: true,
      ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
      ...(opts.maxTokens !== undefined ? { max_tokens: opts.maxTokens } : {}),
      ...this.reasoningField(opts),
    }, opts.signal, true);

    if (!res.body) throw new EngineError(`${this.label()} returned an empty stream.`, "unknown");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let full = "";
    /* "length" = the answer hit max_tokens. On a reasoning model the
       thinking counts against the same cap, so the text can be cut short or
       be empty; either way the caller must know (truncatedError). */
    let finishReason: string | null = null;
    /* True when the model reported reasoning: reasoning text in the stream,
       or reasoning tokens in the last chunk's usage (publik API sends it). */
    let reasoned = false;
    /* The host that served the answer (OpenRouter names it in each chunk),
       and an error event in the stream (publik API sends one when the model
       provider stops answering). */
    let upstream: string | undefined;
    let streamError: string | null = null;

    while (true) {
      const { done, value } = await readPart(reader, full);
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const data = trimmed.slice(5).trim();
        if (!data || data === "[DONE]") continue;
        try {
          const json = JSON.parse(data);
          const delta: string | undefined = json.choices?.[0]?.delta?.content;
          if (delta) {
            full += delta;
            onToken?.(delta);
          }
          const finish: unknown = json.choices?.[0]?.finish_reason;
          if (typeof finish === "string" && finish) finishReason = finish;
          if (reportsReasoning(json.choices?.[0]?.delta, json.usage)) reasoned = true;
          if (typeof json.provider === "string" && json.provider) upstream = json.provider;
          if (json.error) streamError = typeof json.error?.message === "string" ? json.error.message : "error";
        } catch {
          /* malformed SSE chunk; skip it */
        }
      }
    }
    return finishOrThrow(full, streamError ? "error" : finishReason, reasoned, res, upstream);
  }

  async structured<T>(opts: StructuredOptions<T>): Promise<T> {
    const res = await this.post("/chat/completions", {
      model: this.resolveModel(opts.tier),
      messages: buildMessages(opts),
      stream: false,
      ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
      ...(opts.maxTokens !== undefined ? { max_tokens: opts.maxTokens } : {}),
      ...this.reasoningField(opts),
      response_format: {
        type: "json_schema",
        json_schema: { name: opts.schemaName, schema: opts.schema, strict: true },
      },
    }, opts.signal);

    const json = await wholeAnswer(res.json());
    const choice = json.choices?.[0];
    const content = choice?.message?.content;
    // A cut-off JSON answer is not parseable; say what happened instead of
    // letting "Unexpected end of JSON input" reach the screen. A content
    // filter stop (or OpenAI's `refusal` field) is "incomplete", never JSON.
    const finish: string | null = typeof choice?.finish_reason === "string" && choice.finish_reason ? choice.finish_reason : null;
    const refused = typeof choice?.message?.refusal === "string" && choice.message.refusal ? "content_filter" : null;
    finishOrThrow(
      typeof content === "string" ? content : "",
      refused ?? (json.error ? "error" : finish),
      reportsReasoning(choice?.message, json.usage),
      res,
      typeof json.provider === "string" ? json.provider : undefined,
    );
    if (typeof content !== "string") {
      throw new EngineError(`${this.label()} returned no structured content.`, "unknown");
    }
    try {
      return JSON.parse(content) as T;
    } catch {
      throw new EngineError(`${this.label()} returned an answer that is not complete JSON. Try again.`, "unknown");
    }
  }

  async transcribe(audio: Blob, signal?: AbortSignal): Promise<TranscriptResult> {
    this.assertCap("transcription");
    /* publik API sits behind a 4 MB request cap: chunk client-side. The BYO
       path keeps sending the file whole (OpenAI's own limit is 25 MB and the
       pipeline already guards at 24 MB). */
    let chunks: AudioChunk[];
    try {
      chunks =
        this.provider === "publik"
          ? await chunkAudioForUpload(audio, this.audioDecoder ? { decode: this.audioDecoder } : {})
          : [{ ...(await uploadFile(audio)), offsetSeconds: 0 }];
    } catch (err) {
      // WebAudio's "Unable to decode audio data" never reaches the user.
      console.warn("NitroAI: audio decode failed", err);
      throw new EngineError(UNREADABLE_AUDIO_MESSAGE, "unsupported");
    }

    const texts: string[] = [];
    const segments: TranscriptSegment[] = [];
    let language: string | undefined;
    for (const chunk of chunks) {
      const form = new FormData();
      form.append("file", chunk.blob, chunk.filename);
      form.append("model", "whisper-1");
      form.append("response_format", "verbose_json");

      let res: Response;
      try {
        res = await fetch(`${this.baseUrl}/audio/transcriptions`, {
          method: "POST",
          headers: this.authHeaders(),
          body: form,
          signal,
        });
      } catch (err) {
        throw unreachableError(err, this.label());
      }
      if (!res.ok) {
        const err = await this.mapError(res);
        /* The provider's "Invalid file format. Supported formats: [...]" (or
           "could not be decoded") becomes words. */
        if ((res.status === 400 || res.status === 415) && /file format|supported formats|decod|unsupported|corrupt|not a valid/i.test(err.message)) {
          throw new EngineError(UNREADABLE_AUDIO_MESSAGE, "unsupported");
        }
        throw err;
      }
      this.readUsage(res, false);

      const json = await res.json();
      if (typeof json.text === "string" && json.text.trim()) texts.push(json.text.trim());
      if (Array.isArray(json.segments)) {
        for (const s of json.segments as Array<{ start: number; end: number; text: string }>) {
          segments.push({ start: s.start + chunk.offsetSeconds, end: s.end + chunk.offsetSeconds, text: s.text });
        }
      }
      language ??= json.language;
    }
    return { text: texts.join(" "), segments, language };
  }

  async tts(text: string, opts: TtsOptions): Promise<Blob> {
    this.assertCap("tts");
    /* Try TTS models newest→oldest, falling through ONLY when a model is
       inaccessible to this key/project (needs verification or isn't in the
       project's model limits). Any other failure — auth, quota, network,
       bad input — rethrows immediately since retrying a different model
       won't help. publik's price sheet carries tts-1 / tts-1-hd. */
    const models = this.provider === "publik" ? ["tts-1", "tts-1-hd"] : ["gpt-4o-mini-tts", "tts-1", "tts-1-hd"];
    const tried: string[] = [];
    for (const model of models) {
      try {
        const res = await this.post(
          "/audio/speech",
          {
            model,
            voice: opts.voice,
            input: text,
            ...(opts.format ? { response_format: opts.format } : {}),
          },
          opts.signal,
        );
        return res.blob();
      } catch (e) {
        if (e instanceof EngineError && e.kind === "model_missing") {
          tried.push(model);
          continue;
        }
        throw e;
      }
    }
    /* Every candidate was inaccessible — name them all so the user knows
       exactly which models to enable, not just the last one attempted. */
    if (this.provider === "publik") {
      throw new EngineError(
        `publik API couldn't serve a text-to-speech model (tried ${tried.join(", ")}). Try again later, or add your own OpenAI key in Settings for voices.`,
        "model_missing",
      );
    }
    throw new EngineError(
      `Your OpenAI project can't access any text-to-speech model (tried ${tried.join(
        ", ",
      )}). Enable one at platform.openai.com → Settings → Project → Limits, ` +
        `and if your account is new you may also need to verify your organization there.`,
      "model_missing",
    );
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    this.assertCap("embeddings");
    const res = await this.post("/embeddings", {
      model: "text-embedding-3-small",
      input: texts,
    }, signal);
    const json = await res.json();
    return (json.data ?? []).map((d: { embedding: number[] }) => d.embedding);
  }

  async validate(): Promise<void> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/models`, { method: "GET", headers: this.headers() });
    } catch (err) {
      throw unreachableError(err, this.label());
    }
    if (res.status === 401) {
      const err = await this.mapError(res);
      if (this.provider === "publik") throw err;
      /* A restricted key that may not list the models gets 401 too ("Missing
         scopes: api.model.read"). The key is not wrong. */
      if (/insufficient permissions|missing scopes/i.test(err.message)) throw new EngineError(err.message, "model_missing");
      throw new EngineError("Invalid OpenAI API key.", "auth");
    }
    if (!res.ok) throw await this.mapError(res);
    this.readUsage(res, false);
  }

  private label(): string {
    return this.provider === "publik" ? "publik API" : "OpenAI";
  }

  private assertCap(task: Task): void {
    if (!this.caps[task === "transcription" ? "transcription" : task]) {
      throw new EngineError(unsupportedMessage(task, this.provider), "unsupported");
    }
  }

  /* `reasoning_effort` goes to publik API only: its tiers are reasoning
     models and the gateway forwards the field. OpenAI's own non-reasoning
     models (gpt-4o, the BYO default) answer 400 to it. */
  private reasoningField(opts: CompletionOptions): Record<string, string> {
    return this.provider === "publik" && opts.reasoningEffort ? { reasoning_effort: opts.reasoningEffort } : {};
  }

  private resolveModel(tier?: "fast" | "strong"): string {
    if (this.modelOverride) return this.modelOverride;
    return tier === "strong" ? this.models.strong : this.models.fast;
  }

  /* On the publik path through the local proxy there is no key in the
     renderer — the proxy attaches it. A user-pasted pk_ key (BYO field) rides
     along as Bearer and the proxy honours it. */
  private authHeaders(): Record<string, string> {
    const h: Record<string, string> = this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {};
    // The local proxy refuses a request without the app-only header
    // (server/localGuard.mjs). It never goes to api.openai.com.
    if (isLocalApi(this.baseUrl)) h[APP_HEADER] = "1";
    return h;
  }

  private headers(): Record<string, string> {
    return { "Content-Type": "application/json", ...this.authHeaders() };
  }

  /* Balance line feed: x-publik-* headers (contract §1). Absent on the OpenAI
     path, so `onUsage` only ever fires with real numbers. */
  private readUsage(res: Response, streamed: boolean): void {
    if (!this.onUsage) return;
    const h = (name: string) => res.headers.get(name);
    const num = (name: string) => {
      const v = h(name);
      if (v === null || v === "" || v === "none") return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };
    const model = h("x-publik-model") ?? undefined;
    const balance = num("x-publik-balance") ?? num("x-publik-balance-micros");
    if (model === undefined && balance === undefined && num("x-publik-reserved-micros") === undefined) return;
    this.onUsage({
      streamed,
      model,
      balanceMicros: balance,
      chargeMicros: num("x-publik-charge-micros"),
      reservedMicros: num("x-publik-reserved-micros"),
      weekUsedMicros: num("x-publik-week-used"),
      weekBudgetMicros: h("x-publik-week-budget") === "none" ? null : num("x-publik-week-budget"),
      weekResetsAt: h("x-publik-week-resets-at") ?? undefined,
      claimState: h("x-publik-claim-state") ?? undefined,
      starterRemainingMicros: num("x-publik-starter-remaining"),
    });
  }

  /* Shared POST helper: sends JSON, handles network failure + non-2xx mapping. */
  private async post(
    path: string,
    body: Record<string, unknown>,
    signal?: AbortSignal,
    streamed = false,
  ): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify(body),
        signal,
      });
    } catch (err) {
      throw unreachableError(err, this.label());
    }
    if (!res.ok) throw await this.mapError(res);
    this.readUsage(res, streamed);
    return res;
  }

  private async mapError(res: Response): Promise<EngineError> {
    return mapError(res, this.provider);
  }
}

function buildMessages(opts: CompletionOptions): Array<{ role: string; content: string }> {
  const out: Array<{ role: string; content: string }> = [];
  if (opts.system) out.push({ role: "system", content: opts.system });
  for (const m of opts.messages as ChatMessage[]) {
    out.push({ role: m.role, content: m.content });
  }
  return out;
}

interface ApiErrorBody {
  error?: {
    message?: string;
    code?: string;
    type?: string;
    top_up_url?: string;
    claim_state?: string;
    reprovision?: boolean;
    disconnected?: boolean;
  };
}

async function mapError(res: Response, provider: "openai" | "publik"): Promise<EngineError> {
  let message = res.statusText || `${provider === "publik" ? "publik API" : "OpenAI"} request failed.`;
  let code: string | undefined;
  let type: string | undefined;
  let body: ApiErrorBody | undefined;
  try {
    body = (await res.json()) as ApiErrorBody;
    if (body?.error?.message) message = body.error.message;
    code = body?.error?.code;
    type = body?.error?.type;
  } catch {
    /* body wasn't JSON */
  }

  if (provider === "publik") {
    /* Contract §1. 402 = out of credit (or publik-smart asked for while
       anonymous): the app renders the message plus exactly one link,
       top_up_url. Never retried (resilient() skips "credit"). */
    if (res.status === 402) {
      return new EngineError(message, "credit", {
        topUpUrl: body?.error?.top_up_url ?? null,
        claimState: body?.error?.claim_state,
      });
    }
    if (res.status === 429 && (type === "daily_cap_reached" || type === "week_budget_reached")) {
      return new EngineError(message, "credit", {
        retryAfterSeconds: Number(res.headers.get("retry-after")) || 3600,
        topUpUrl: body?.error?.top_up_url ?? null,
        claimState: body?.error?.claim_state,
      });
    }
    if (res.status === 401) {
      // key_revoked with reprovision:false — the proxy has already marked
      // the install disconnected; the UI shows "publik API is disconnected".
      return new EngineError(message, "auth", {
        disconnected: type === "key_revoked" || body?.error?.disconnected === true,
      });
    }
    if (res.status === 400 && type === "unknown_model") return new EngineError(message, "model_missing");
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      return new EngineError(
        "publik API is unreachable right now. Nothing is being charged. Try again in a minute, or use your own key.",
        "network",
      );
    }
  }

  /* OpenAI returns HTTP 429 for both rate limits and quota exhaustion — check
     the error code first so quota errors aren't misreported as rate_limit. */
  if (code === "insufficient_quota" || type === "insufficient_quota") {
    return new EngineError(message, "quota");
  }
  /* Project-scoped keys can be missing access to specific models (e.g. TTS).
     Surface that as a clear, actionable message rather than a raw API error. */
  if (
    code === "model_not_found" ||
    /does not have access to model|model_not_found|must be verified to use the model/i.test(
      message,
    )
  ) {
    return new EngineError(
      provider === "publik"
        ? message
        : `${message} — enable this model for your OpenAI project at platform.openai.com → Settings → Project → Limits.`,
      "model_missing",
    );
  }
  if (res.status === 401) return new EngineError(message, "auth");
  if (res.status === 429) return new EngineError(message, "rate_limit");
  if (res.status === 403) return new EngineError(message, "model_missing");
  return new EngineError(message, "unknown");
}

/* The end of every chat call. Only a clean "stop" with no provider refusal
   text is a whole answer; it comes back unchanged. Everything else throws:
   "length" → truncated (as before); "content_filter", "error", any other
   reason, or no finish reason at all → incomplete. The partial text in the
   error never carries the provider's refusal message. */
function finishOrThrow(full: string, finishReason: string | null, reasoned: boolean, res: Response, upstream?: string): string {
  const { text, refusal } = stripRefusal(full);
  if (refusal) throw incompleteError(text, "content_filter", upstream);
  if (finishReason === "stop") return full;
  if (finishReason === "length") throw truncatedError(text, cappedToFrom(res.headers.get("x-publik-output-capped")), reasoned);
  throw incompleteError(text, finishReason ?? "none", upstream);
}

/* Did the model report reasoning (thinking)? Reasoning text in a stream
   delta or a message (`reasoning` / `reasoning_content`), or reasoning tokens
   in `usage.completion_tokens_details`. */
function reportsReasoning(part: unknown, usage: unknown): boolean {
  const p = (part ?? {}) as { reasoning?: unknown; reasoning_content?: unknown };
  if ((typeof p.reasoning === "string" && p.reasoning) || (typeof p.reasoning_content === "string" && p.reasoning_content)) return true;
  const n = (usage as { completion_tokens_details?: { reasoning_tokens?: unknown } } | null | undefined)?.completion_tokens_details?.reasoning_tokens;
  return typeof n === "number" && n > 0;
}
