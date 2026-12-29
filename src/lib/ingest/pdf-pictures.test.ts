// @vitest-environment jsdom
/* Report 5e31256e: "No readable content found." for a PDF of page pictures
   did not say what to do. */
import { expect, it, vi } from "vitest";
import { ingestPdf } from "./pdf";

vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({
    promise: Promise.resolve({
      numPages: 2,
      getPage: async () => ({ getTextContent: async () => ({ items: [] }), cleanup() {} }),
    }),
    destroy: async () => {},
  }),
}));
vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({ default: "worker.js" }));

it("a PDF with no text on any page says why and what to do", async () => {
  const file = new File([new Uint8Array([37, 80, 68, 70])], "scan.pdf");
  Object.defineProperty(file, "arrayBuffer", { value: async () => new ArrayBuffer(4) });
  await expect(ingestPdf(file)).rejects.toThrow(/"scan\.pdf" holds pictures of its pages and no text.*OCR.*paste the text/);
});
