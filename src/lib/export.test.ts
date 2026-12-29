// @vitest-environment jsdom
/* Blind test r2, problems 29 and 44 (note exports).
   29: "Export PDF" opened the macOS Print box ("No Printer Selected"), an
       empty extra window and two "find devices on local networks" prompts,
       and saved no file. The desktop app now saves the PDF straight to a file.
   44: the PDF file name turned ":" into "/", the Word file showed numbered
       lists as "1 1 1", and formulas lost their subscripts ("C6 H12 O6"). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { exportDocxHtml, exportFileName, exportPdf, exportPdfHtml } from "./export";
import type { Block, Note } from "./types";

function note(blocks: Block[], title = "Cellular Respiration: Stages and ATP Production"): Note {
  const t = Date.now();
  return { id: "n1", title, sourceKind: "text", sourceText: "", blocks, createdAt: t, updatedAt: t, lastOpenedAt: t };
}

const stages: Block[] = [
  { id: "a", type: "paragraph", text: "The three stages are:" },
  { id: "b", type: "numbered", text: "Glycolysis" },
  { id: "c", type: "numbered", text: "The citric acid cycle" },
  { id: "d", type: "numbered", text: "Oxidative phosphorylation" },
];

afterEach(() => {
  delete (window as { nitroDesktop?: unknown }).nitroDesktop;
  vi.restoreAllMocks();
});

describe("44: export file names", () => {
  it('a ":" in the title does not reach the file name (it showed as "/" on a Mac)', () => {
    expect(exportFileName("Cellular Respiration: Stages and ATP Production", "pdf")).toBe("Cellular Respiration Stages and ATP Production.pdf");
  });

  it("removes every character that Windows or macOS refuse, and never gives an empty name", () => {
    expect(exportFileName('a/b\\c*d?e"f<g>h|i', "doc")).toBe("a b c d e f g h i.doc");
    expect(exportFileName(" :/ ", "md")).toBe("note.md");
  });
});

describe("44: Word export keeps the list numbers", () => {
  it('three numbered steps in a row are one list (1, 2, 3), not three lists ("1 1 1")', () => {
    const html = exportDocxHtml(note(stages));
    expect(html.match(/<ol>/g)).toHaveLength(1);
    expect(html).toMatch(/<ol><li>Glycolysis<\/li><li>The citric acid cycle<\/li><li>Oxidative phosphorylation<\/li><\/ol>/);
  });

  it("a paragraph between two numbered steps starts a new list; bullets group the same way", () => {
    const html = exportDocxHtml(
      note([
        { id: "1", type: "bullet", text: "one" },
        { id: "2", type: "bullet", text: "two" },
        { id: "3", type: "numbered", text: "first" },
        { id: "4", type: "paragraph", text: "between" },
        { id: "5", type: "numbered", text: "again" },
      ]),
    );
    expect(html).toContain("<ul><li>one</li><li>two</li></ul>");
    expect(html.match(/<ol>/g)).toHaveLength(2);
  });
});

describe("44: exports keep formula subscripts", () => {
  const formula = "C_6H_{12}O_6 + 6O_2 \\rightarrow 6CO_2 + 6H_2O + \\text{energy (about 30 to 32 ATP)}";

  it("Word: C_6H_{12}O_6 is written with <sub>, which Word and TextEdit keep", () => {
    const html = exportDocxHtml(note([{ id: "m", type: "math", text: formula }]));
    expect(html).toContain("C<sub>6</sub>H<sub>12</sub>O<sub>6</sub> + 6O<sub>2</sub> → 6CO<sub>2</sub> + 6H<sub>2</sub>O + energy (about 30 to 32 ATP)");
  });

  it("PDF: the same formula has <sub> too", () => {
    expect(exportPdfHtml(note([{ id: "m", type: "math", text: formula }]))).toContain("C<sub>6</sub>H<sub>12</sub>O<sub>6</sub>");
  });

  it("superscripts, a degree sign and an ion charge", () => {
    const html = exportDocxHtml(note([{ id: "m", type: "math", text: "NAD^+ + 2e^- \\quad 37^\\circ C" }]));
    expect(html).toContain("NAD<sup>+</sup> + 2e<sup>-</sup>");
    expect(html).toContain("37<sup>°</sup> C");
  });

  it("math that is not simple (a fraction) still exports, by KaTeX as before", () => {
    const html = exportDocxHtml(note([{ id: "m", type: "math", text: "\\frac{a}{b}" }]));
    expect(html).toContain("katex");
  });
});

describe("29: Export PDF in the desktop app saves a file, with no Print box", () => {
  it("hands the export page and a safe file name to the desktop app; no print window opens", async () => {
    const savePdf = vi.fn(async () => ({ ok: true, path: "/Users/me/Documents/x.pdf" }));
    (window as { nitroDesktop?: unknown }).nitroDesktop = { savePdf };
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const result = await exportPdf(note(stages));
    expect(open).not.toHaveBeenCalled();
    expect(savePdf).toHaveBeenCalledTimes(1);
    const [html, fileName] = savePdf.mock.calls[0] as unknown as [string, string];
    expect(fileName).toBe("Cellular Respiration Stages and ATP Production.pdf");
    expect(html).toContain("<h1>Cellular Respiration: Stages and ATP Production</h1>");
    expect(html).toContain("<li>Glycolysis</li>");
    expect(result).toEqual({ ok: true, path: "/Users/me/Documents/x.pdf" });
  });

  it("a desktop app that answers with an error gives that error back", async () => {
    (window as { nitroDesktop?: unknown }).nitroDesktop = { savePdf: vi.fn(async () => { throw new Error("gone"); }) };
    const result = await exportPdf(note(stages));
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/could not save the PDF/i);
  });

  it("in a plain browser (no desktop app) the print path stays as it was", async () => {
    const print = vi.fn();
    const doc = { open: vi.fn(), write: vi.fn(), close: vi.fn() };
    const open = vi.spyOn(window, "open").mockImplementation(() => ({ document: doc, focus: vi.fn(), print }) as unknown as Window);
    const result = await exportPdf(note(stages));
    expect(open).toHaveBeenCalledTimes(1);
    expect(print).toHaveBeenCalledTimes(1);
    expect(doc.write.mock.calls[0][0]).toContain("<li>Glycolysis</li>");
    expect(result).toEqual({ ok: true, printed: true });
  });
});

it("Word and PDF: an Arabic note reads from right to left (report 5e31256e)", () => {
  const arabic = note([{ id: "p", type: "paragraph", text: "التمثيل الضوئي ينتج ATP في الخلية" }]);
  expect(exportDocxHtml(arabic)).toContain('<body dir="rtl">');
  expect(exportPdfHtml(arabic)).toContain('<body dir="rtl">');
  expect(exportPdfHtml(note(stages))).toContain('<body dir="ltr">');
});
