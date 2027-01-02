// @vitest-environment jsdom
/* GitHub issue 5: "I uploaded a file and it said not working, try again". A
   good file must work, and every other file must say why not and what to do. */
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Repo } from "./db";
import { memoryStore } from "./db/memory";
import { LocalEngine } from "./engine/local";
import { OpenAIEngine } from "./engine/openai";
import type { Engine } from "./engine/types";
import { generateNoteBody, generateQuiz } from "./generation";
import { createNoteFromSources } from "./generation/pipeline";
import { ingest } from "./ingest";
import { renderRichInline } from "./markdown";
import { documentFileProblem } from "./ingest/fileTypes";
import type { Note } from "./types";

/* The real PDF reader. In Node it reads the character maps from the disk. */
vi.mock("pdfjs-dist", async () => {
  const real = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const getDocument = (o: { data: ArrayBuffer; cMapUrl?: string }) =>
    real.getDocument({ ...o, cMapUrl: o.cMapUrl && path.join(process.cwd(), o.cMapUrl), data: new Uint8Array(o.data), verbosity: 0 });
  return { GlobalWorkerOptions: real.GlobalWorkerOptions, getDocument };
});
vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({
  default: pathToFileURL(path.resolve("node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs")).href,
}));
afterEach(() => vi.unstubAllGlobals());

const CHINESE = "光合作用是植物把光能变成化学能的过程";
const hex = [...CHINESE].map((c) => c.charCodeAt(0).toString(16).padStart(4, "0")).join("");
const LATIN = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
/* The font is only named, as many Chinese programs do it. */
const SONG =
  "<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light " +
  "/CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> /DW 1000 /FontDescriptor << /Type /FontDescriptor /FontName /STSong-Light /Flags 6 /FontBBox [-25 -254 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 93 >> >>] >>";

/* A PDF with one page and one line of text. */
function pdf(name: string, font: string, text: string): File {
  const show = `BT /F1 12 Tf 50 750 Td ${text} Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${show.length} >>\nstream\n${show}\nendstream`,
    font,
  ];
  let body = "%PDF-1.4\n";
  const at = objects.map((o, i) => {
    const start = body.length;
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return `${String(start).padStart(10, "0")} 00000 n \n`;
  });
  const xref = body.length;
  body += `xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.join("")}trailer << /Size ${at.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new File([body], name);
}

/* A file that the computer does not give: in the cloud, or changed after the pick. */
function unreadable(name: string): File {
  const f = new File(["x"], name);
  const no = () => Promise.reject(new DOMException("The requested file could not be read", "NotReadableError"));
  Object.defineProperty(f, "arrayBuffer", { value: no });
  Object.defineProperty(f, "slice", { value: () => ({ arrayBuffer: no }) });
  return f;
}

const read = (file: File, kind: "pdf" | "docx" | "text" | "audio" = "pdf") => ingest({ kind, file, filename: file.name });

describe("a good file works", () => {
  it("reads a Chinese PDF that does not carry its font", async () => {
    expect((await read(pdf("zh.pdf", SONG, `<${hex}>`))).text.replace(/\s/g, "")).toBe(CHINESE);
  });
});

describe("a file that cannot work says why and what to do", () => {
  it.each(["a.pdf", "a.docx", "a.txt", "a.doc"])("the computer does not give %s: the upload window says so", async (name) => {
    expect(await documentFileProblem(unreadable(name))).toMatch(new RegExp(`couldn't open "${name}".*cloud.*choose that copy`));
  });

  it.each([["a.pdf", "pdf"], ["a.docx", "docx"], ["a.txt", "text"], ["a.mp3", "audio"]] as const)("%s changed after it was picked", async (name, kind) => {
    await expect(read(unreadable(name), kind)).rejects.toThrow(`couldn't open "${name}"`);
  });

  it.each(["a.pdf", "a.docx", "a.txt"])("an empty %s", async (name) => {
    expect(await documentFileProblem(new File([], name))).toMatch(/is empty \(0 bytes\).*upload it/);
  });

  it("a Word file with a password", async () => {
    const b = new Uint8Array(4096);
    b.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    [..."EncryptedPackage"].forEach((c, i) => (b[1664 + 2 * i] = c.charCodeAt(0)));
    expect(await documentFileProblem(new File([b], "exam.docx"))).toMatch(/protected with a password.*remove the password/);
  });

  it.each([["a.png", /picture.*OCR/], ["a.epub", /e-book.*PDF/], ["a.odt", /save or export it as Word/], ["a.zip", /archive.*upload the files/], ["a.mp3", /"Upload audio"/], ["a.pptx", /slides, save them as PDF/]])("%s", async (name, words) => {
    expect(await documentFileProblem(new File(["x"], name))).toMatch(words);
  });
});

const NOTE = '{"message":{"content":"# Notes"},"done":true,"done_reason":"stop"}\n';
const note = { id: "n", title: "t", sourceText: "Water boils.", blocks: [] } as unknown as Note;

/* An answer that starts and then loses its connection. */
function dropped(start = ""): Response {
  return new Response(new ReadableStream({
    start: (c) => { if (start) c.enqueue(new TextEncoder().encode(start)); },
    pull: (c) => c.error(new TypeError("network error")),
  }));
}

describe("the note", () => {
  async function make(inputs: File[]) {
    vi.stubGlobal("fetch", async () => new Response(NOTE));
    const repo = new Repo(memoryStore());
    const id = await createNoteFromSources({ repo, engine: new LocalEngine(), inputs: inputs.map((f) => ({ kind: f.name.endsWith("pdf") ? "pdf" : "text", file: f, filename: f.name })) });
    return (await repo.getNote(id))!;
  }

  it("says at its top which of the files is not in it, and why", async () => {
    const n = await make([new File(["Water boils."], "a.txt"), pdf("scan.pdf", LATIN, "()")]);
    expect(n.blocks[0]).toMatchObject({ type: "callout", text: expect.stringMatching(/not complete\. "scan\.pdf" holds pictures of its pages/) });
  });

  it("has no warning when every file was read", async () => {
    expect((await make([new File(["Water boils."], "a.txt")])).blocks[0].type).toBe("heading1");
  });

  it("a file with no words", async () => {
    await expect(make([new File([" \n "], "blank.txt")])).rejects.toThrow('found no words in "blank.txt"');
  });
});

describe("the AI stops", () => {
  const ollama = (answer: () => Response | Promise<Response>): Engine => {
    vi.stubGlobal("fetch", async () => answer());
    return new LocalEngine();
  };

  it("Ollama quits before the first word", async () => {
    await expect(generateNoteBody(ollama(() => dropped()), "Water boils.", "English")).rejects.toThrow(/No note was saved: the connection to the AI ended/);
  });

  it("Ollama quits in the middle: the text so far stays, with a warning", async () => {
    const blocks = await generateNoteBody(ollama(() => dropped('{"message":{"content":"# Water"}}\n')), "Water boils.", "English");
    expect(blocks.map((b) => b.text).join("\n")).toMatch(/not complete[^]*Water/);
  });

  it.each([
    ["is gone", () => { throw new TypeError("Failed to fetch"); }, /Sections 2 to \d+ are missing: NitroAI can't reach Ollama/],
    ["has no model process any more", () => new Response('{"error":"llama runner process has terminated"}', { status: 500 }), /Sections 2 to \d+ are missing: Ollama refused: llama runner/],
  ])("Ollama %s during a long document: the sections that are ready stay", async (_, answer, words) => {
    let calls = 0;
    const blocks = await generateNoteBody(ollama(() => (++calls === 1 ? new Response(NOTE) : answer())), "Water boils at sea level. ".repeat(9000), "English");
    expect(blocks[0]).toMatchObject({ type: "callout", text: expect.stringMatching(words) });
    expect(blocks.map((b) => b.type)).toEqual(["callout", "heading1", "callout"]);
  });

  it("Ollama is gone before the first section: an error, no note", async () => {
    await expect(generateNoteBody(ollama(() => { throw new TypeError("Failed to fetch"); }), "Water boils at sea level. ".repeat(9000), "English")).rejects.toThrow("NitroAI can't reach Ollama");
  });

  it("Ollama quits during a quiz", async () => {
    await expect(generateQuiz(ollama(() => dropped()), note, { language: "English" })).rejects.toThrow(/No quiz was saved: the connection to the AI ended/);
  });

  it.each([
    [404, "model 'x' not found", /choose Local again: NitroAI then downloads the model/],
    [500, "model requires more system memory", /Close other programs, or choose a smaller model/],
  ])("Ollama answers %i: what to do", async (status, error, words) => {
    await expect(generateNoteBody(ollama(() => new Response(JSON.stringify({ error }), { status })), "Water boils.", "English")).rejects.toThrow(words);
  });

  it("a small model gives broken JSON", async () => {
    await expect(generateQuiz(ollama(() => new Response('{"message":{"content":"{\\"questions\\": ["},"done":true}')), note, { language: "English" })).rejects.toThrow(/not complete JSON.*choose a larger model/);
  });

  it("no internet", async () => {
    vi.stubGlobal("fetch", async () => { throw new TypeError("Failed to fetch"); });
    await expect(new OpenAIEngine("sk-x").complete({ messages: [{ role: "user", content: "hi" }] })).rejects.toThrow("NitroAI can't reach OpenAI. Check your internet connection");
  });
});

/* A PDF with one line of Latin text on each page. */
function pdfPages(name: string, lines: string[]): File {
  const kids = lines.map((_l, i) => `${4 + i * 2} 0 R`).join(" ");
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${kids}] /Count ${lines.length} >>`, LATIN];
  lines.forEach((line, i) => {
    const show = line ? `BT /F1 12 Tf 50 750 Td (${line}) Tj ET` : "";
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`);
    objects.push(`<< /Length ${show.length} >>\nstream\n${show}\nendstream`);
  });
  let body = "%PDF-1.4\n";
  const at = objects.map((o, i) => {
    const start = body.length;
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return `${String(start).padStart(10, "0")} 00000 n \n`;
  });
  const xref = body.length;
  body += `xref\n0 ${at.length + 1}\n0000000000 65535 f \n${at.join("")}trailer << /Size ${at.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new File([body], name);
}

describe("a scan with one printed line on each page", () => {
  const read = (lines: string[]) => ingest({ kind: "pdf", file: pdfPages("scan.pdf", lines) });

  it.each([
    ["a scanner's stamp on each page", ["Scanned with CamScanner", "Scanned with CamScanner", "Scanned with CamScanner"], "Scanned with CamScanner"],
    ["a stamp on a one-page scan", ["Scanned by TapScanner"], "Scanned by TapScanner"],
    ["a stamp with the time", ["Scanned with TapScanner 10:31:07", "Scanned with TapScanner 10:31:52"], "Scanned with TapScanner 10:31:07"],
    ["a page number on each page", ["Page 1", "Page 2", "Page 3"], "Page 1"],
    ["page numbers with an empty page", ["9 / 11", "", "11 / 11"], "9 / 11"],
    ["two pages of a book on each page", ["Page 1-2", "Page 3-4", "Page 5-6"], "Page 1-2"],
    ["the time of each page", ["10:31:07", "10:31:52"], "10:31:07"],
    ["the day, the time and the page", ["2026-12-30 9:59:58 1/2", "2026-12-30 10:00:03 2/2"], "2026-12-30 9:59:58 1/2"],
  ])("is refused: %s", async (_what, lines, shown) => {
    await expect(read(lines as string[])).rejects.toThrow(`"scan.pdf" has nearly no text: only "${shown}"`);
  });

  it.each([
    ["slides with few words", ["Cells", "Mitosis", "Meiosis"]],
    ["a different sum on each page", ["3 + 5 = 8", "7 + 2 = 9"]],
    ["a table of two", ["2 x 1 = 2", "2 x 2 = 4"]],
    ["a timetable", ["Bus 12 at 10:31", "Bus 12 at 10:45"]],
    ["one short page", ["Buy milk"]],
    ["one short page and an empty one", ["Buy milk", ""]],
    ["a long line that repeats", Array(3).fill("The same long sentence of a form that holds real words and goes on past eighty signs for sure.")],
  ])("is not refused: %s", async (_what, lines) => {
    await expect(read(lines as string[])).resolves.toMatchObject({ meta: { pages: (lines as string[]).length } });
  });
});

describe("the yellow box and file names", () => {
  it.each([
    "$5 and $10.pdf",
    "a*b*c `d` ~~e~~.pdf",
    "<b>bold</b> [x](y).pdf",
    "_draft_.pdf",
    "my_final_notes_v2.pdf",
    "R&amp;D.pdf",
    "www.books.com_A&B_ (1).pdf",
  ])("shows %s as it is", async (name) => {
    vi.stubGlobal("fetch", async () => new Response(NOTE));
    const repo = new Repo(memoryStore());
    const id = await createNoteFromSources({
      engine: new LocalEngine(),
      repo,
      inputs: [
        { kind: "text", file: new File(["Water boils."], "good.txt"), filename: "good.txt" },
        { kind: "pdf", file: new File(["not a pdf"], name), filename: name },
      ],
    });
    const note = (await repo.getNote(id))!;
    const box = note.blocks.find((b) => b.type === "callout")!;
    const shown = document.createElement("div");
    shown.innerHTML = renderRichInline(box.text);
    expect(shown.textContent).toContain(name);
  });
});
