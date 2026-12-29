/* Blind test r2, problem 53: explainer video slides showed spoken forms
   ("CO two", "thirty to thirty-two ATP", "NAD-plus"). The script prompt told
   the model to write math in the bullets "in words". The bullets are read on
   screen and must use the normal written form; only the narration is for the
   voice. */
import { describe, expect, it } from "vitest";
import { explainerSchema, explainerSystem } from "./index";

describe("53: the explainer script prompt", () => {
  const prompt = explainerSystem("auto");

  it("does not tell the model to write the slide bullets in words", () => {
    expect(prompt).not.toMatch(/write\s+math\s+in\s+words/i);
  });

  it("asks for the written form on the slides, with examples", () => {
    expect(prompt).toMatch(/bullets[\s\S]*written form/i);
    for (const written of ["CO2", "30-32 ATP", "NAD+"]) expect(prompt).toContain(written);
    expect(prompt).toMatch(/never "CO two"/);
  });

  it("keeps the spoken form for the narration only", () => {
    expect(prompt).toMatch(/narration[\s\S]*spoken form/i);
    expect(prompt).toContain('"C O two"');
  });

  it("the schema is unchanged: title, bullets, narration", () => {
    expect(explainerSchema.properties.slides.items.required).toEqual(["title", "bullets", "narration"]);
  });
});
