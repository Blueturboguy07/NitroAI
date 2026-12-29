import type { IngestResult } from "./index";
import { titleFromFilename } from "./text";

function fileName(file: File | Blob): string | undefined {
  return typeof File !== "undefined" && file instanceof File ? file.name : undefined;
}

/* A scan: the pages are pictures. The app has no OCR, so say what to do. */
class NoTextError extends Error {
  constructor(what: string) {
    super(`${what} holds pictures of its pages and no text, so NitroAI cannot read it. Open it in an app that recognizes text (OCR), save it, then upload it again. Or copy the words and paste the text instead.`);
  }
}

/* Extract text from every page of a PDF via pdfjs-dist. Browser-only — the
   library relies on DOM globals (DOMMatrix, etc.) that don't exist under
   Node, so both the guard and the import itself are lazy: nothing here runs
   (or is even loaded) unless this function is actually called. */
export async function ingestPdf(file: File | Blob): Promise<IngestResult> {
  if (typeof window === "undefined") {
    throw new Error("PDF extraction is only supported in the browser.");
  }

  try {
    const [pdfjs, workerUrl] = await Promise.all([
      import("pdfjs-dist"),
      // eslint-disable-next-line import/no-unresolved -- Vite `?url` asset import
      import("pdfjs-dist/build/pdf.worker.min.mjs?url").then((m) => m.default),
    ]);
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

    const data = await file.arrayBuffer();
    const loadingTask = pdfjs.getDocument({ data });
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
      throw new Error(`${what} is protected with a password. Remove the password, then upload it again.`);
    }
    throw new Error(`NitroAI couldn't read the text in ${what}. The file may be damaged. Open it and save it as PDF again, then upload that.`);
  }
}
