/* Issue 5: quiz answers from a local model were often wrong. NitroAI sent no
   num_ctx, so Ollama used its small default context and cut long notes without
   a word; and it asked for format "json", not for the schema. A false Ollama
   server here keeps every request. */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { generateQuiz } from "../generation";
import type { Note } from "../types";
import { LocalEngine } from "./local";

/* What Ollama used when a request named no num_ctx (4096; 2048 before 0.6). */
const OLLAMA_DEFAULT_CTX = 4096;

interface Sent { messages: { content: string }[]; format?: unknown; options: { num_ctx?: number; num_predict?: number } }

let server: Server;
let url: string;
let sent: Sent[];
let oldServer: boolean;
let largest: number; // the context that this computer has memory for

const quiz = { questions: [{ type: "true_false", topic: "Cells", difficulty: "basic", question: "Cells divide.", options: ["True", "False"], correctIndex: 0, explanation: "They do." }] };

beforeEach(async () => {
  sent = [];
  oldServer = false;
  largest = Infinity;
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      const body = JSON.parse(raw) as Sent & { stream: boolean; model: string };
      sent.push(body);
      if (body.model === "absent") return void res.writeHead(404).end('{"error":"model not found"}');
      // Ollama before 0.5 reads `format` as a string.
      if (oldServer && typeof body.format === "object") {
        return void res.writeHead(400).end('{"error":"json: cannot unmarshal object into Go struct field ChatRequest.format of type string"}');
      }
      if ((body.options.num_ctx ?? 0) > largest) {
        return void res.writeHead(500).end('{"error":"model requires more system memory (9.1 GiB) than is available (6.2 GiB)"}');
      }
      const content = body.stream ? "Notes." : JSON.stringify(quiz);
      res.end(`${JSON.stringify({ message: { content }, done: true, done_reason: "stop" })}\n`);
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => new Promise<void>((ok) => void server.close(() => ok())));

// About 40,000 characters of English: a long lecture.
const long = "The mitochondrion makes ATP for the cell. ".repeat(950);
const note = { id: "n", title: "Cells", blocks: [], sourceText: long } as unknown as Note;
/* A rough real count: English is about 4 characters per token. */
const tokens = (s: Sent) => Math.ceil(s.messages.reduce((n, m) => n + m.content.length, 0) / 4);
const schema = { type: "object", required: ["questions"], properties: { questions: { type: "array" } } };

describe("LocalEngine context size and output format", () => {
  it("asks for a context that holds a long note and the quiz", async () => {
    await generateQuiz(new LocalEngine(url), note, { count: 15 });
    const [req] = sent;
    expect(tokens(req)).toBeGreaterThan(OLLAMA_DEFAULT_CTX); // the default cuts it
    expect(req.options.num_ctx ?? OLLAMA_DEFAULT_CTX).toBeGreaterThanOrEqual(tokens(req) + 3000);
    expect(req.options.num_ctx).toBeLessThanOrEqual(16384);
  });

  it("keeps a short call small and never goes over the top limit", async () => {
    const engine = new LocalEngine(url);
    await engine.complete({ messages: [{ role: "user", content: "hi" }], maxTokens: 1000 });
    await engine.complete({ messages: [{ role: "user", content: "细".repeat(30_000) }], maxTokens: 1000 });
    // Non-Latin text is about one token per character.
    await engine.complete({ messages: [{ role: "user", content: "细".repeat(5000) }], maxTokens: 1000 });
    expect(sent.map((s) => s.options.num_ctx)).toEqual([4096, 32768, 8192]);
  });

  it("sends the schema as the format", async () => {
    await new LocalEngine(url).structured({ messages: [{ role: "user", content: "x" }], schema, schemaName: "quiz" });
    expect(sent[0].format).toEqual(schema);
  });

  it('falls back to "json" on a server that refuses a schema', async () => {
    oldServer = true;
    const out = await new LocalEngine(url).structured({ messages: [{ role: "user", content: "x" }], schema, schemaName: "quiz" });
    expect(out).toEqual(quiz);
    expect(sent.map((s) => s.format)).toEqual([schema, "json"]);
  });

  it("does not ask for the memory of a long note when the note is short", async () => {
    await generateQuiz(new LocalEngine(url), { ...note, sourceText: "Cells divide. ".repeat(20) } as Note, { count: 5 });
    expect(sent[0].options.num_ctx).toBeLessThanOrEqual(8192);
  });

  it("uses the default context on a computer without the memory for a larger one", async () => {
    largest = 4096;
    expect(await generateQuiz(new LocalEngine(url), note, { count: 15 })).toHaveLength(1);
    expect(sent.at(-1)!.options.num_ctx).toBeUndefined();
    const parts: string[] = [];
    await new LocalEngine(url).complete({ messages: [{ role: "user", content: long }], maxTokens: 12_000 }, (t) => void parts.push(t));
    expect(parts.join("")).toBe("Notes.");
  });

  it("does not ask twice when the model is not there", async () => {
    const err = await new LocalEngine(url, "absent").structured({ messages: [{ role: "user", content: "x" }], schema, schemaName: "quiz" }).catch((e) => e);
    expect(err).toMatchObject({ kind: "model_missing" });
    expect(sent).toHaveLength(1);
  });
});
