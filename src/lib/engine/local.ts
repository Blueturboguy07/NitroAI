/* Local implementation of the Engine interface, backed by Ollama
   (https://ollama.com) running on the user's machine. No API key, no
   network egress — this is the fully-offline path.

   Speech-to-text and text-to-speech have no local backend wired up yet
   (whisper.cpp / Kokoro are future work), so those throw a "model_missing"
   EngineError with actionable guidance instead of silently failing. */

import type {
  ChatMessage,
  CompletionOptions,
  Engine,
  EngineCapabilities,
  StructuredOptions,
  TokenHandler,
  TranscriptResult,
  TtsOptions,
} from "./types";
import { EngineError, incompleteError, readPart, truncatedError, wholeAnswer } from "./types";

const DEFAULT_BASE_URL = "http://localhost:11434";
/* qwen2.5:3b — a ~1.9 GB download that runs on modest laptops and is
   reliably good at JSON structured output. Chosen as the default because it's
   the friendliest first-run experience for a non-technical user who picks the
   local engine; power users can point at a larger model in Settings. */
const DEFAULT_MODEL = "qwen2.5:3b";
/* Without num_ctx Ollama uses a small default context and cuts a longer
   prompt without a word. Only a long text in a script such as Chinese needs
   the top limit; a computer that cannot hold it gets the default (see post).
   The answer limits of the app are made for cloud models: a real answer fits
   in ANSWER_ROOM, so a short note does not ask for the memory of a long one. */
const MIN_CONTEXT = 4096;
const MAX_CONTEXT = 32768;
const ANSWER_ROOM = 4096;

export class LocalEngine implements Engine {
  readonly mode = "local" as const;

  private readonly baseUrl: string;
  private readonly model: string;

  constructor(baseUrl?: string, model?: string) {
    this.baseUrl = (baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, "");
    this.model = model ?? DEFAULT_MODEL;
  }

  capabilities(): EngineCapabilities {
    return { chat: true, transcription: false, tts: false, embeddings: true };
  }

  async complete(opts: CompletionOptions, onToken?: TokenHandler): Promise<string> {
    const messages = buildMessages(opts);
    const res = await this.post("/api/chat", {
      model: this.model,
      messages,
      stream: true,
      options: buildOptions(opts, messages),
    }, opts.signal);

    if (!res.body) throw new EngineError("Ollama returned an empty stream.", "unknown");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let full = "";
    let doneReason: string | null = null;
    // Ollama ends a whole answer with {done: true}. A stream that stops
    // without it was cut (Ollama quit, or the connection dropped).
    let finished = false;
    // A thinking model (qwen3, deepseek-r1 …) streams its thinking apart.
    let reasoned = false;
    // Why Ollama stopped, when it says so inside the stream.
    let refusal = "";

    while (true) {
      const { done, value } = await readPart(reader, full);
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const json = JSON.parse(trimmed);
          const delta: string | undefined = json.message?.content;
          if (delta) {
            full += delta;
            onToken?.(delta);
          }
          if (typeof json.message?.thinking === "string" && json.message.thinking) reasoned = true;
          if (typeof json.error === "string") refusal = json.error;
          if (json.done === true) finished = true;
          if (json.done === true && typeof json.done_reason === "string") doneReason = json.done_reason;
        } catch {
          /* malformed line; skip it */
        }
      }
    }
    if (refusal && !full) throw refused(refusal);
    // num_predict reached (Ollama's finish_reason "length").
    if (doneReason === "length") throw truncatedError(full, undefined, reasoned);
    if (!finished) throw incompleteError(full, "none");
    if (doneReason && doneReason !== "stop") throw incompleteError(full, doneReason);
    return full;
  }

  async structured<T>(opts: StructuredOptions<T>): Promise<T> {
    const schemaInstruction =
      `Respond ONLY with a single JSON object that satisfies this JSON Schema ` +
      `(no prose, no markdown fences, no explanation):\n${JSON.stringify(opts.schema)}`;
    const system = opts.system ? `${opts.system}\n\n${schemaInstruction}` : schemaInstruction;

    const messages = [
      { role: "system", content: system },
      ...(opts.messages as ChatMessage[])
        .filter((m) => m.role !== "system")
        .map((m) => ({ role: m.role, content: m.content })),
    ];

    const res = await this.post("/api/chat", {
      model: this.model,
      messages,
      stream: false,
      format: Object.keys(opts.schema).length ? opts.schema : "json",
      options: buildOptions(opts, messages),
    }, opts.signal);

    const json = await wholeAnswer(res.json());
    const content: string | undefined = json.message?.content;
    /* num_predict reached: the JSON is cut and cannot be parsed. Say so the
       same way the cloud engines do (generation turns it into "The AI
       reached its length limit before it finished the quiz …"), instead of
       a raw "SyntaxError: Unterminated string in JSON". */
    if (json.done_reason === "length") {
      const thought = typeof json.message?.thinking === "string" && json.message.thinking !== "";
      throw truncatedError(content ?? "", undefined, thought);
    }
    if (!content) {
      throw new EngineError("Ollama returned no content for structured output.", "unknown");
    }
    try {
      return JSON.parse(content) as T;
    } catch {
      throw new EngineError("The local AI model gave an answer that NitroAI cannot use (it is not complete JSON), so nothing was saved. Try again. If this happens again, choose a larger model in Settings: small models often fail here.", "unknown");
    }
  }

  async transcribe(_audio: Blob, _signal?: AbortSignal): Promise<TranscriptResult> {
    // whisper.cpp isn't wired up yet, and there's no setting anywhere to
    // point NitroAI at a self-hosted Whisper server — don't suggest one.
    throw new EngineError(
      "Local mode can't transcribe audio yet. Add an OpenAI key in Settings — NitroAI uses OpenAI's Whisper API automatically, nothing else to connect.",
      "model_missing",
    );
  }

  async tts(_text: string, _opts: TtsOptions): Promise<Blob> {
    throw new EngineError("Local text-to-speech (Kokoro) not installed yet.", "model_missing");
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    const results: number[][] = [];
    for (const text of texts) {
      const res = await this.post("/api/embeddings", { model: "nomic-embed-text", prompt: text }, signal);
      const json = await res.json();
      results.push(json.embedding as number[]);
    }
    return results;
  }

  async validate(): Promise<void> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/api/tags`, { method: "GET" });
    } catch {
      throw unreachable(this.baseUrl);
    }
    if (!res.ok) throw unreachable(this.baseUrl);
  }

  private async post(path: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") throw err;
      throw unreachable(this.baseUrl);
    }
    if (!res.ok) {
      if ([400, 422, 500].includes(res.status)) {
        // Ollama before 0.5 takes only "json" as the format, not a schema. A
        // computer without the memory for num_ctx still runs the default.
        if (typeof body.format === "object") return this.post(path, { ...body, format: "json" }, signal);
        const { num_ctx, ...options } = (body.options ?? {}) as Record<string, number>;
        if (num_ctx) return this.post(path, { ...body, options }, signal);
      }
      // Ollama answered, so it runs: show its own reason (no such model, not
      // enough memory, ...), not "not reachable".
      const reason = await res.text().then((t) => String(JSON.parse(t).error ?? "")).catch(() => "");
      if (reason.trim()) throw refused(reason, res.status === 404);
      throw unreachable(this.baseUrl);
    }
    return res;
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

/* Room for the real input plus the answer, in doubling steps: Ollama loads
   the model again each time num_ctx changes. English is about 4 characters
   per token (3 here, for a margin); other scripts can be 1 per token. */
function contextSize(messages: Array<{ content: string }>, answerTokens = 2048): number {
  const text = messages.map((m) => m.content).join("\n");
  const other = text.replace(/[\x00-\x7f]/g, "").length;
  const need = Math.ceil((text.length - other) / 3) + other + Math.min(answerTokens, ANSWER_ROOM);
  let size = MIN_CONTEXT;
  while (size < need && size < MAX_CONTEXT) size *= 2;
  return size;
}

function buildOptions(opts: CompletionOptions, messages: Array<{ content: string }>): Record<string, number> {
  const options: Record<string, number> = { num_ctx: contextSize(messages, opts.maxTokens) };
  if (opts.temperature !== undefined) options.temperature = opts.temperature;
  if (opts.maxTokens !== undefined) options.num_predict = opts.maxTokens;
  return options;
}

function refused(reason: string, modelMissing = false): EngineError {
  const advice = modelMissing
    ? " Open Settings and choose Local again: NitroAI then downloads the model."
    : /memory/i.test(reason)
      ? " Close other programs, or choose a smaller model in Settings, then try again."
      : "";
  return new EngineError(`Ollama refused: ${reason.trim().slice(0, 300).replace(/\.?$/, ".")}${advice}`, modelMissing ? "model_missing" : "unknown");
}

function unreachable(baseUrl: string): EngineError {
  return new EngineError(
    `NitroAI can't reach Ollama, the AI program on this computer (${baseUrl}). Open Settings and choose Local again: NitroAI then starts it. Or start Ollama yourself, then try again.`,
    "model_missing",
  );
}
