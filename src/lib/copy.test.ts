/* Copy rule (contract §1, PRD §1.3, critic S17): the provider is "publik API";
   never "OpenAI API access" / "ChatGPT credits"; no hourly cost figure and no
   hardcoded starter dollar figure in publik-facing copy; the false "system
   keychain" line is gone. Reads the real files so a future edit can't
   quietly regress it. */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { disclosure, whyItCosts } from "./publikCopy";

/* whyItCostsSentence("NitroAI") of the site's lib/publik-api/why-it-costs.ts. */
const AI_COSTS =
  "The AI in NitroAI costs money on every use. publik's published price pays for the model, keeps publik running and pays NitroAI's developer.";

const root = path.resolve(__dirname, "..", "..");

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|mjs)$/.test(entry.name) && !/\.test\.(ts|tsx|mjs)$/.test(entry.name)) out.push(p);
  }
  return out;
}

const sources = [...walk(path.join(root, "src")), ...walk(path.join(root, "server")), path.join(root, "README.md")];
const publikFacing = [
  "src/lib/publikCopy.ts",
  "src/lib/publik.ts",
  "src/components/PublikNotice.tsx",
  "src/components/PublikSettings.tsx",
  "src/components/PublikWelcome.tsx",
  "src/components/PublikBanner.tsx",
  "src/pages/Onboarding.tsx",
  "src/pages/Settings.tsx",
].map((f) => path.join(root, f));

describe("publik copy rule", () => {
  it("never says 'OpenAI API access' or 'ChatGPT credits' anywhere", () => {
    for (const f of sources) {
      const text = fs.readFileSync(f, "utf8");
      expect(text, f).not.toMatch(/OpenAI API access|ChatGPT credits/i);
    }
  });

  it("publik-facing copy never states an hourly or per-token figure, never a hardcoded starter amount, never 'credits' as a unit", () => {
    for (const f of publikFacing) {
      const text = fs.readFileSync(f, "utf8");
      expect(text, f).not.toMatch(/\$\d[\d.]*\s*(per|an|a|\/)\s*hour/i);
      expect(text, f).not.toMatch(/about a cent/i);
      expect(text, f).not.toMatch(/per (million )?tokens?/i);
      expect(text, f).not.toMatch(/\$0\.(25|50)\b/);
      expect(text, f).not.toMatch(/\bcredits\b/i);
    }
  });

  it("the disclosure carries the contract sentences", () => {
    const text = fs.readFileSync(path.join(root, "src/lib/publikCopy.ts"), "utf8");
    expect(text).toContain("never trains on them");
    expect(disclosure.cost).toContain(AI_COSTS);
    expect(disclosure.cost).toContain("You can also use your own key.");
  });

  /* Dec 30 2026: publik sells every model above its list price. The app still
     said "50% of the list price", "at cost" and "under $2 a month". */
  it("no text names a part of a list price, 'at cost' or an amount of use a month", () => {
    for (const f of [...publikFacing, path.join(root, "README.md")]) {
      const text = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      expect(text, f).not.toMatch(/list price|50%|\bat cost\b|passed through|\$\d+ a month/i);
    }
  });

  it("contract §12: the one justification sentence and the plan CTA live in publikCopy.ts and nowhere invents a pricing claim", () => {
    const text = fs.readFileSync(path.join(root, "src/lib/publikCopy.ts"), "utf8");
    expect(whyItCosts).toBe(
      `${AI_COSTS} Nothing is charged behind your back — usage only draws from your publik balance: the 7-day free trial, a plan or a pack that you choose.`,
    );
    expect(text).toContain('"Link this computer & pick a plan"');
    expect(text).toContain('"Pick a plan"');
    expect(text).toContain('"Manage plan"');
    expect(text).toContain('"Why it costs money"');
    expect(text).toContain("https://publikhq.com/dashboard/api");
    // The justification is written once; the components render it, never restate it.
    for (const f of publikFacing.filter((f) => !f.endsWith("publikCopy.ts"))) {
      expect(fs.readFileSync(f, "utf8"), f).not.toMatch(/publik's published price pays for the model/);
    }
    // No provider is named in the justification (contract §12.5).
    expect(whyItCosts).not.toMatch(/OpenAI|Anthropic|Google|Gemini|GPT|Claude/);
  });

  it("no link starter since Nov 15 2026: no text promises $0.05, $0.25, a first credit or free use with no card; only the 7-day free trial is named", () => {
    for (const f of [...publikFacing, path.join(root, "README.md")]) {
      const text = fs.readFileSync(f, "utf8");
      expect(text, f).not.toMatch(/free starter usage|starts with free|small free (starter )?balance|keeps? the free starter|no account (or key )?needed/i);
      // Blind test r2 (problem 2): "$0.05 of free use" was false; a new account got $0.00.
      expect(text, f).not.toMatch(/\$0\.05\b|LINK_FREE_USE|no card is asked for/);
      // Founder, Dec 12 2026 (later update): the first credit is not active; name only the trial.
      expect(text, f).not.toMatch(/\$0\.25\b|first credit|FIRST_CREDIT|free use with no card/i);
    }
    const text = fs.readFileSync(path.join(root, "src/lib/publikCopy.ts"), "utf8");
    expect(text).toContain("export const FREE_TRIAL = \"the 7-day free trial (a card is needed)\"");
    expect(text).toContain("A new computer starts at $0.00.");
  });

  /* Blind test r2, problems 20 and 47: Settings used "pulled", "wired up" and
     model tags, and did not say that the small local model can be wrong. */
  it("Settings' local panel: plain words, and a warning that a small model can get facts wrong", () => {
    const text = fs.readFileSync(path.join(root, "src/pages/Settings.tsx"), "utf8");
    expect(text).not.toMatch(/already pulled|wired up|Chat model|Ollama isn't reachable/);
    expect(text).toContain("A small model on this computer can get facts wrong.");
  });

  it("no page claims the key lives in the system keychain", () => {
    for (const f of walk(path.join(root, "src", "pages"))) {
      expect(fs.readFileSync(f, "utf8"), f).not.toMatch(/system keychain/i);
    }
    expect(fs.readFileSync(path.join(root, "README.md"), "utf8")).not.toMatch(/stored in your OS keychain/i);
  });
});
