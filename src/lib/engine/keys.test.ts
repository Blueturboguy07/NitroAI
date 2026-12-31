import { describe, expect, it } from "vitest";
import { cleanKey, detectProvider, keyProblem, PUBLIK_KEY_FORMAT } from "./keys";

const PK = "pk_live_a8k2m9x4q7v1_h3n6r9t2w5y8z1b4c7d0f3g6j9k2m5p8";

describe("detectProvider", () => {
  it("recognises the exact publik key format (live and test)", () => {
    expect(detectProvider(PK)).toBe("publik");
    expect(detectProvider(PK.replace("pk_live_", "pk_test_"))).toBe("publik");
    expect(PUBLIK_KEY_FORMAT.test(PK)).toBe(true);
  });

  it("rejects pk_ strings with the wrong shape", () => {
    expect(detectProvider("pk_live_short_key")).toBeNull();
    expect(detectProvider("pk_live_a8k2m9x4q7v1_h3n6r9t2w5y8z1b4c7d0f3g6j9k2m5p")).toBeNull(); // 31 chars
    expect(detectProvider("pk_prod_a8k2m9x4q7v1_h3n6r9t2w5y8z1b4c7d0f3g6j9k2m5p8")).toBeNull();
    expect(detectProvider("PK_LIVE_A8K2M9X4Q7V1_H3N6R9T2W5Y8Z1B4C7D0F3G6J9K2M5P8")).toBeNull();
  });

  it("keeps the BYO prefixes and trims whitespace", () => {
    expect(detectProvider("sk-ant-abc")).toBe("anthropic");
    expect(detectProvider("sk-abc")).toBe("openai");
    expect(detectProvider(`  ${PK}\n`)).toBe("publik");
    expect(detectProvider("  sk-abc ")).toBe("openai");
    expect(detectProvider("")).toBeNull();
    expect(detectProvider("hello")).toBeNull();
  });
});

describe("cleanKey", () => {
  it("takes off spaces, line ends, quotes and a pasted 'Bearer '", () => {
    for (const raw of ["sk-abc", "  sk-abc \r\n", '"sk-abc"', "'sk-abc'\n", "`sk-abc`", "\u201csk-abc\u201d", "Bearer sk-abc", '"Bearer sk-abc" ']) {
      expect(cleanKey(raw), raw).toBe("sk-abc");
    }
    expect(cleanKey(' " ')).toBe("");
  });
});

describe("keyProblem", () => {
  it("is silent for a key that works, an empty field and the first letters of a right key", () => {
    for (const k of ["", " ", '"', "s", "sk", "sk-", "sk-a", "sk-ant-", "sk-proj-abc", '"sk-ant-abc"', "p", "pk_", "pk_li", "pk_live_", PK]) {
      expect(keyProblem(k, true), k).toBeNull();
    }
  });

  it("names the service, the keys that work and the ways without a key", () => {
    const ways = "Use an OpenAI (sk-) or Anthropic (sk-ant-) key. No such key? Use publik API or Fully local.";
    expect(keyProblem("nvapi-abc", true)).toBe(`NVIDIA keys (nvapi-) are not supported. ${ways}`);
    expect(keyProblem("AIzaSyabc", true)).toBe(`Google Gemini keys (AIza) are not supported. ${ways}`);
    expect(keyProblem("AQ.abc", true)).toBe(`Google Gemini keys (AQ.) are not supported. ${ways}`);
    expect(keyProblem("gsk_abc", true)).toBe(`Groq keys (gsk_) are not supported. ${ways}`);
    expect(keyProblem("xai-abc", true)).toBe(`xAI keys (xai-) are not supported. ${ways}`);
    expect(keyProblem(" sk-or-v1-abc", true)).toBe(`OpenRouter keys (sk-or-) are not supported. ${ways}`);
    expect(keyProblem("hello", true)).toBe(`NitroAI does not know this key. ${ways}`);
    expect(keyProblem(PK.slice(0, 30), true)).toBe("This publik API key is not complete. Copy the whole key and paste it again.");
  });

  it("does not name publik API in a build that cannot offer it", () => {
    expect(keyProblem("nvapi-abc", false)).toMatch(/No such key\? Use Fully local\.$/);
  });
});
