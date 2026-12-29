/* Note export: markdown file, .doc (Word-compatible HTML), and PDF.
   PDF: the desktop app saves the file straight from a Save box
   (electron/exportPdf.mjs); a plain browser prints the page as before. */

import katex from "katex";
import type { Block, Note } from "./types";
import { textDirection } from "./language";
import { blocksToMarkdown, renderInline, renderMath } from "./markdown";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** `# title` + the note body as markdown. */
export function exportMarkdown(note: Note): string {
  return `# ${note.title}\n\n${blocksToMarkdown(note.blocks)}`;
}

/** The note title as a file name: no characters that Windows or macOS refuse
 *  (a ":" showed as "/" on a Mac), never empty. Same rule as the explainer's
 *  "Save video". */
export function exportFileName(title: string, ext: string): string {
  const base = title
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .slice(0, 150)
    .replace(/[. ]+$/, "");
  return `${base || "note"}.${ext}`;
}

/** Trigger a browser file download of `text`. No-op outside the browser. */
export function downloadText(filename: string, text: string, mime = "text/plain"): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/* ---- simple formulas -> <sub>/<sup> ---------------------------------------- */

/* KaTeX's own HTML needs its style sheet: with none (Word, TextEdit, a
   printed page) "C_6H_{12}O_6" came out as "C6 H12 O6". A simple formula is
   written with <sub> and <sup> instead, which every program keeps. */
const MATH_SYMBOLS: Record<string, string> = {
  rightarrow: "→", to: "→", longrightarrow: "→", Rightarrow: "⇒", leftarrow: "←",
  leftrightarrow: "↔", rightleftharpoons: "⇌", uparrow: "↑", downarrow: "↓",
  times: "×", cdot: "·", pm: "±", approx: "≈", neq: "≠", ne: "≠", leq: "≤", le: "≤",
  geq: "≥", ge: "≥", circ: "°", degree: "°", infty: "∞",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", Delta: "Δ", lambda: "λ", mu: "μ",
  pi: "π", sigma: "σ", theta: "θ", omega: "ω", Omega: "Ω",
  quad: " ", qquad: " ", ",": " ", ";": " ", ":": " ", " ": " ", "!": "",
};
const MATH_TEXT = new Set(["text", "textrm", "mathrm", "operatorname"]);

/* The {…} group that starts at s[i]: its body and the index after it. */
function group(s: string, i: number): { body: string; end: number } | null {
  if (s[i] !== "{") return null;
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === "\\") j++;
    else if (s[j] === "{") depth++;
    else if (s[j] === "}" && --depth === 0) return { body: s.slice(i + 1, j), end: j + 1 };
  }
  return null;
}

/* The argument of _ or ^: a {group}, one \command, or one character. */
function scriptArg(s: string, i: number): { body: string; end: number } | null {
  if (s[i] === "{") return group(s, i);
  const cmd = /^\\[A-Za-z]+/.exec(s.slice(i));
  if (cmd) return { body: cmd[0], end: i + cmd[0].length };
  return i < s.length && !/\s/.test(s[i]) ? { body: s[i], end: i + 1 } : null;
}

/** A simple formula (letters, digits, _ and ^, arrows, \text{…}) as HTML with
 *  <sub>/<sup>. null when the LaTeX is not that simple (a fraction, a root…). */
export function simpleMathHtml(latex: string): string | null {
  const s = latex.trim();
  let out = "";
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "\\") {
      const m = /^\\([A-Za-z]+|[,;: !])/.exec(s.slice(i));
      if (!m) return null;
      i += m[0].length;
      if (MATH_TEXT.has(m[1])) {
        const g = group(s, i);
        if (!g || /[\\{}$]/.test(g.body)) return null;
        out += escapeHtml(g.body);
        i = g.end;
      } else if (m[1] in MATH_SYMBOLS) out += MATH_SYMBOLS[m[1]];
      else return null;
    } else if (c === "_" || c === "^") {
      const arg = scriptArg(s, i + 1);
      const inner = arg ? simpleMathHtml(arg.body) : null;
      if (!arg || inner === null) return null;
      out += c === "_" ? `<sub>${inner}</sub>` : `<sup>${inner}</sup>`;
      i = arg.end;
    } else if (c === "{") {
      const g = group(s, i);
      const inner = g ? simpleMathHtml(g.body) : null;
      if (!g || inner === null) return null;
      out += inner;
      i = g.end;
    } else if (/[A-Za-z0-9\s+\-=()[\].,'/|:;!<>*]/.test(c) || c > "\u007f") {
      out += escapeHtml(c);
      i++;
    } else return null;
  }
  return out;
}

/* ---- blocks -> HTML -------------------------------------------------------- */

type Target = "word" | "pdf";

function mathToHtml(latex: string, target: Target): string {
  const simple = simpleMathHtml(latex);
  if (simple !== null) return `<p class="math">${simple}</p>`;
  // Not simple: KaTeX. The PDF page is drawn by Chromium, which shows MathML;
  // Word keeps the KaTeX text as before.
  if (target === "pdf") {
    return `<div class="math">${katex.renderToString(latex, { throwOnError: false, displayMode: true, output: "mathml" })}</div>`;
  }
  return `<div>${renderMath(latex, true)}</div>`;
}

function blockToHtml(block: Block, target: Target): string {
  switch (block.type) {
    case "heading1":
      return `<h1>${renderInline(block.text)}</h1>`;
    case "heading2":
      return `<h2>${renderInline(block.text)}</h2>`;
    case "heading3":
      return `<h3>${renderInline(block.text)}</h3>`;
    case "paragraph":
      return `<p>${renderInline(block.text)}</p>`;
    case "todo":
      return `<p>${block.checked ? "☑" : "☐"} ${renderInline(block.text)}</p>`;
    case "quote":
      return `<blockquote>${renderInline(block.text)}</blockquote>`;
    case "callout":
      return `<blockquote>${block.emoji ? `${block.emoji} ` : ""}${renderInline(block.text)}</blockquote>`;
    case "code":
      return `<pre><code>${escapeHtml(block.text)}</code></pre>`;
    case "math":
      return mathToHtml(block.text, target);
    case "divider":
      return "<hr/>";
    case "table": {
      const rows = block.rows ?? [];
      if (rows.length === 0) return "";
      const [head, ...body] = rows;
      const headHtml = `<tr>${head.map((c) => `<th>${renderInline(c)}</th>`).join("")}</tr>`;
      const bodyHtml = body
        .map((r) => `<tr>${r.map((c) => `<td>${renderInline(c)}</td>`).join("")}</tr>`)
        .join("");
      return `<table border="1" cellspacing="0" cellpadding="4"><thead>${headHtml}</thead><tbody>${bodyHtml}</tbody></table>`;
    }
    default:
      return `<p>${renderInline(block.text)}</p>`;
  }
}

/* Bullet and numbered blocks in a row are ONE list. One <ol> per step made
   Word number every step "1". */
function blocksToHtml(blocks: Block[], target: Target): string {
  const parts: string[] = [];
  let i = 0;
  while (i < blocks.length) {
    const type = blocks[i].type;
    if (type === "bullet" || type === "numbered") {
      const tag = type === "bullet" ? "ul" : "ol";
      let items = "";
      for (; i < blocks.length && blocks[i].type === type; i++) items += `<li>${renderInline(blocks[i].text)}</li>`;
      parts.push(`<${tag}>${items}</${tag}>`);
    } else {
      parts.push(blockToHtml(blocks[i], target));
      i++;
    }
  }
  return parts.join("\n");
}

const PRINT_STYLE = `
  body { font-family: -apple-system, "Segoe UI", sans-serif; padding: 2rem; max-width: 800px; margin: 0 auto; color: #1a1a1a; }
  h1, h2, h3 { margin-top: 1.2em; }
  blockquote { border-left: 3px solid #ccc; margin: 0.5em 0; padding-left: 1em; color: #555; }
  pre { background: #f4f4f4; padding: 0.75em; border-radius: 4px; overflow-x: auto; }
  table { border-collapse: collapse; width: 100%; margin: 0.5em 0; }
  th, td { border: 1px solid #ccc; padding: 0.4em 0.6em; text-align: left; }
  hr { border: none; border-top: 1px solid #ccc; margin: 1.5em 0; }
  .math { text-align: center; }
  sub, sup { line-height: 0; }
  [dir="rtl"] th, [dir="rtl"] td { text-align: right; }
  [dir="rtl"] blockquote { border-left: none; border-right: 3px solid #ccc; padding: 0 1em 0 0; }
  pre, .math { direction: ltr; }
`;

const bodyTag = (note: Note) => `<body dir="${textDirection(note.blocks.map((b) => b.text).join(" "))}">`;

/** A minimal Word-compatible HTML document string (suitable for saving as .doc). */
export function exportDocxHtml(note: Note): string {
  const bodyHtml = blocksToHtml(note.blocks, "word");
  return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta charset="utf-8">
<title>${escapeHtml(note.title)}</title>
<!--[if gte mso 9]>
<xml>
<w:WordDocument>
<w:View>Print</w:View>
<w:Zoom>100</w:Zoom>
</w:WordDocument>
</xml>
<![endif]-->
<style>${PRINT_STYLE}</style>
</head>
${bodyTag(note)}
<h1>${escapeHtml(note.title)}</h1>
${bodyHtml}
</body>
</html>`;
}

/** The page a PDF is made from: the browser prints it, the desktop app saves it. */
export function exportPdfHtml(note: Note): string {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: https:">
<title>${escapeHtml(note.title)}</title>
<style>${PRINT_STYLE}</style>
</head>
${bodyTag(note)}
<h1>${escapeHtml(note.title)}</h1>
${blocksToHtml(note.blocks, "pdf")}
</body>
</html>`;
}

/** Browser PDF path: open a print window with the rendered note and call print(). */
export function printPdf(note: Note): void {
  if (typeof window === "undefined") return;
  const win = window.open("", "_blank");
  if (!win) return;
  win.document.open();
  win.document.write(exportPdfHtml(note));
  win.document.close();
  win.focus();
  win.print();
}

export interface PdfResult {
  ok: boolean;
  /* Where the desktop app saved the file. */
  path?: string;
  /* The person closed the Save box. */
  canceled?: boolean;
  /* The browser path: the print box is open. */
  printed?: boolean;
  error?: string;
}

/* The one bridge of the desktop app's window (electron/main-preload.cjs). */
interface DesktopBridge {
  savePdf(html: string, fileName: string): Promise<PdfResult>;
}

function desktopBridge(): DesktopBridge | null {
  if (typeof window === "undefined") return null;
  const bridge = (window as Window & { nitroDesktop?: Partial<DesktopBridge> }).nitroDesktop;
  return typeof bridge?.savePdf === "function" ? (bridge as DesktopBridge) : null;
}

export const PDF_SAVE_FAILED = "NitroAI could not save the PDF. Please try again.";

/** "Export PDF". The desktop app: a Save box, then the file, with no Print box
 *  (it said "No Printer Selected" and made macOS ask about local-network
 *  devices). A plain browser: the print path as before. */
export async function exportPdf(note: Note): Promise<PdfResult> {
  const desktop = desktopBridge();
  if (!desktop) {
    printPdf(note);
    return { ok: true, printed: true };
  }
  try {
    return await desktop.savePdf(exportPdfHtml(note), exportFileName(note.title, "pdf"));
  } catch {
    return { ok: false, error: PDF_SAVE_FAILED };
  }
}
