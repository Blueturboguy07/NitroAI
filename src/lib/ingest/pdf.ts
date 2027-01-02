import type { IngestResult } from "./index";
import { readUpload } from "./fileTypes";
import { titleFromFilename } from "./text";

function fileName(file: File | Blob): string | undefined {
  return typeof File !== "undefined" && file instanceof File ? file.name : undefined;
}

/* A scan: the pages are pictures. The app has no OCR, so say what to do. */
class NoTextError extends Error {
  constructor(what: string) {
    super(`${what} holds pictures of its pages and no text, so NitroAI cannot read it. Open it in an app that recognizes text (OCR), save it, then upload it again. Or copy the words and paste the text into a Blank document.`);
  }
}

/* A scan can carry one printed line on each page ("Scanned with CamScanner",
   a page number). That is text, but a note of it is useless. */
class NearlyNoTextError extends NoTextError {
  constructor(what: string, line: string) {
    super(what);
    this.message = `${what} has nearly no text: only "${line}" on each page. NitroAI cannot read words that are in pictures. Open it in an app that recognizes text (OCR), save it, then upload it again. Or copy the words and paste the text into a Blank document.`;
  }
}

const SCANNER_STAMP = /^scanned (with|by|using) /i;

/* The one short line that is all the text of the file, or null. The same line
   on two pages or more, or a scanner's stamp. Its numbers may only count the
   pages ("Page 1", "Page 2"; by two: "Page 1-2", "Page 3-4"): a different sum
   on each page is real text. A time with seconds ("10:31:07") is when the
   scanner made the page: it may differ. */
function onlyLine(pages: string[]): string | null {
  const lines = pages.map((p, page) => ({ page, text: p.replace(/\s+/g, " ").trim() })).filter((l) => l.text);
  const first = lines[0];
  if (!first || first.text.length > 80) return null;
  const time = /\b\d{1,2}:\d\d:\d\d\b/g;
  const words = (s: string) => s.replace(time, "#").replace(/\d+/g, "#");
  const numbers = (s: string) => (s.replace(time, "").match(/\d+/g) ?? []).map(Number);
  const start = numbers(first.text);
  const stamp = SCANNER_STAMP.test(first.text);
  const countBy = (step: number) =>
    lines.every(({ page, text }) => numbers(text).every((n, i) => n === start[i] || n - start[i] === step * (page - first.page)));
  const same = lines.every((l) => words(l.text) === words(first.text)) && (stamp || countBy(1) || countBy(2));
  return same && (lines.length > 1 || stamp) ? first.text : null;
}

/* The character maps of the PDF reader (vite.config.ts puts them into the
   build). Many Chinese, Japanese and Korean PDFs do not carry their fonts;
   without the maps such a page has no text and looked like a scan. */
const CHARACTER_MAPS = import.meta.env.DEV ? "/node_modules/pdfjs-dist/cmaps/" : "/cmaps/";

/* Extract text from every page of a PDF via pdfjs-dist. Browser-only — the
   library relies on DOM globals (DOMMatrix, etc.) that don't exist under
   Node, so both the guard and the import itself are lazy: nothing here runs
   (or is even loaded) unless this function is actually called. */
export async function ingestPdf(file: File | Blob): Promise<IngestResult> {
  if (typeof window === "undefined") {
    throw new Error("PDF extraction is only supported in the browser.");
  }

  const data = await readUpload(fileName(file), file.arrayBuffer());
  try {
    const [pdfjs, workerUrl] = await Promise.all([
      import("pdfjs-dist"),
      // eslint-disable-next-line import/no-unresolved -- Vite `?url` asset import
      import("pdfjs-dist/build/pdf.worker.min.mjs?url").then((m) => m.default),
    ]);
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

    const loadingTask = pdfjs.getDocument({ data, cMapUrl: CHARACTER_MAPS });
    const doc = await loadingTask.promise;

    const pages: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const pageText = content.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")
        .trim();
      pages.push(pageText);
      page.cleanup();
    }
    await loadingTask.destroy();

    const text = pages.join("\n\n").trim();
    const name = fileName(file);
    if (!text) throw new NoTextError(name ? `"${name}"` : "That PDF");
    const line = onlyLine(pages);
    if (line) throw new NearlyNoTextError(name ? `"${name}"` : "That PDF", line);
    return {
      text,
      title: name ? titleFromFilename(name) : undefined,
      meta: { filename: name, pages: pages.length },
    };
  } catch (err) {
    if (err instanceof NoTextError) throw err;
    // The library's own words ("Invalid PDF structure") never reach the user.
    console.warn("NitroAI: PDF reader failed", err);
    const what = fileName(file) ? `"${fileName(file)}"` : "that PDF";
    if (err instanceof Error && err.name === "PasswordException") {
      throw new Error(`${what} is protected with a password. Open it with the password, choose Print > Save as PDF, then upload the new PDF.`);
    }
    throw new Error(`NitroAI couldn't read the text in ${what}. The file may be damaged. Open it and save it as PDF again, then upload that.`);
  }
}
