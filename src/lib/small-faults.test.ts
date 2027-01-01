/* Small faults in texts, found Dec 31 2026: each sentence here was not true. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { disclosure } from "./publikCopy";

const read = (f: string) => fs.readFileSync(path.resolve(f), "utf8");

describe("the first start texts", () => {
  /* The wallet page shows the last uses without an amount (publik, Nov 14 2026). */
  it("publikhq.com shows recent use, not every charge", () => {
    expect(disclosure.cost).toContain("publikhq.com shows your recent use.");
    expect(disclosure.cost).not.toContain("every charge");
  });

  /* The default is publik API: the AI costs money and the text leaves the computer. */
  it("the README does not call the app free and private by default", () => {
    expect(read("README.md")).not.toMatch(/free, and private by default/i);
    expect(read("package.json")).not.toMatch(/"description": "Free, local-first/);
  });

  it("no card promises voices for an Anthropic key, or one key for every feature", () => {
    const page = read("src/pages/Onboarding.tsx");
    expect(page).not.toContain("chat, and voices");
    expect(page).toContain("Voices and audio transcription need an OpenAI key.");
    expect(page + read("src/pages/Settings.tsx")).not.toContain("One key powers every feature");
  });
});
