/* Token budgeting + chunking so documents of ANY size can be turned into notes
   without exceeding a model's context window or a low tokens-per-minute (TPM)
   rate limit. Estimation is a chars/4 heuristic, but Chinese, Japanese and
   Korean characters count as one token each (good enough for budgeting; the
   engine's own backoff handles the edges). */

const WIDE = /[\u3000-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/g;
const WIDE_CHAR = new RegExp(WIDE.source);

function weigh(text: string): number {
  const wide = text.match(WIDE)?.length ?? 0;
  return (text.length - wide) / 4 + wide;
}

export function estimateTokens(text: string): number {
  return Math.ceil(weigh(text));
}

/* Where the text from `start` on is `tokens` tokens long. Counted one by one:
   an average is wrong for a text that is part English and part Chinese. */
function endOf(text: string, start: number, tokens: number): number {
  let left = tokens;
  let i = start;
  for (; i < text.length; i++) {
    left -= WIDE_CHAR.test(text[i]) ? 1 : 0.25;
    if (left < 0) break;
  }
  return i;
}

/* The last `tokens` tokens of the text. */
function tailOf(text: string, tokens: number): string {
  let left = tokens;
  let i = text.length;
  while (i > 0) {
    left -= WIDE_CHAR.test(text[i - 1]) ? 1 : 0.25;
    if (left < 0) break;
    i--;
  }
  return text.slice(i);
}

/* Trim text to at most `maxTokens` (keeps the head, where the important context
   usually is). Used for study-tool grounding where a distilled slice is fine. */
export function capTokens(text: string, maxTokens: number): string {
  return text.slice(0, endOf(text, 0, maxTokens));
}

/* Split text into chunks each <= maxTokens, breaking on paragraph then sentence
   then hard-char boundaries so we never split mid-word when avoidable. Optional
   overlap (in tokens) preserves context across chunk seams for coherent notes. */
export function chunkByTokens(
  text: string,
  maxTokens: number,
  overlapTokens = 0,
): string[] {
  const budget = Math.max(50, maxTokens);
  if (weigh(text) <= budget) return text.trim() ? [text] : [];

  // Break into paragraph-ish units first.
  const units = splitUnits(text, budget);
  const chunks: string[] = [];
  let cur = "";
  let size = 0;
  for (const u of units) {
    const own = weigh(u);
    if (cur && size + own + 0.5 > budget) {
      chunks.push(cur.trim());
      // carry overlap from the tail of the previous chunk
      cur = overlapTokens > 0 ? tailOf(cur, overlapTokens) + "\n\n" : "";
      size = weigh(cur);
    }
    size += own + (cur ? 0.5 : 0); // the empty line between them
    cur += (cur ? "\n\n" : "") + u;
  }
  if (cur.trim()) chunks.push(cur.trim());
  return chunks;
}

/* Paragraphs, further split if a single paragraph exceeds the budget. */
function splitUnits(text: string, budget: number): string[] {
  const paras = text.split(/\n\s*\n/);
  const out: string[] = [];
  for (const p of paras) {
    if (weigh(p) <= budget) {
      if (p.trim()) out.push(p.trim());
      continue;
    }
    // huge paragraph: split on sentence boundaries, then hard-slice.
    // Chinese and Japanese end a sentence with no space after it.
    const sentences = p.split(/(?<=[.!?])\s+|(?<=[。！？])/);
    let buf = "";
    let size = 0;
    for (const s of sentences) {
      const own = weigh(s);
      if (own > budget) {
        if (buf.trim()) out.push(buf.trim());
        buf = "";
        size = 0;
        for (let i = 0, end = 0; i < s.length; i = end) {
          end = endOf(s, i, budget);
          out.push(s.slice(i, end));
        }
        continue;
      }
      if (size + own + 0.25 > budget) {
        if (buf.trim()) out.push(buf.trim());
        buf = "";
        size = 0;
      }
      size += own + (buf ? 0.25 : 0);
      buf += (buf && !/[。！？]$/.test(buf) ? " " : "") + s;
    }
    if (buf.trim()) out.push(buf.trim());
  }
  return out;
}
