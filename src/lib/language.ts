/* The language of everything that is generated (report 5e31256e). The value
   is SAME_LANGUAGE (the start value) or an English language name, which goes
   into the prompt as it is. */

export const SAME_LANGUAGE = "auto";

/* [value, the language's own name] */
export const LANGUAGES: ReadonlyArray<readonly [string, string]> = [
  ["English", ""],
  ["Spanish", "Español"],
  ["Portuguese", "Português"],
  ["French", "Français"],
  ["German", "Deutsch"],
  ["Italian", "Italiano"],
  ["Dutch", "Nederlands"],
  ["Polish", "Polski"],
  ["Romanian", "Română"],
  ["Turkish", "Türkçe"],
  ["Russian", "Русский"],
  ["Ukrainian", "Українська"],
  ["Arabic", "العربية"],
  ["Hebrew", "עברית"],
  ["Hindi", "हिन्दी"],
  ["Bengali", "বাংলা"],
  ["Urdu", "اردو"],
  ["Indonesian", "Bahasa Indonesia"],
  ["Vietnamese", "Tiếng Việt"],
  ["Thai", "ไทย"],
  ["Chinese (Simplified)", "简体中文"],
  ["Chinese (Traditional)", "繁體中文"],
  ["Japanese", "日本語"],
  ["Korean", "한국어"],
];

/* Marks of a language: a script that only this language uses, or short words
   that are frequent in it and rare in its neighbours. Indonesian is not here:
   its short words are also Malay. */
const SCRIPTS: ReadonlyArray<readonly [string, RegExp]> = [
  ["Hebrew", /[\u05d0-\u05ea]/],
  ["Thai", /[\u0e00-\u0e7f]/],
  ["Korean", /[\uac00-\ud7af]/],
  ["Japanese", /[\u3040-\u30ff]/],
  ["Chinese (Simplified)", /[这们说时为对个过发进还动气产实长]/],
  ["Chinese (Traditional)", /[這們說時為對個過發進還動氣產實長]/],
];
const WORDS = new Map(
  Object.entries({
    English: "the and are that which with this from by it",
    Spanish: "el los las y una más sus también fue como",
    Portuguese: "uma não são com em também pelo pela seu seus sua suas foi às mas isso muito",
    French: "les des est dans une au aux sur pour par avec sont et cette qui",
    German: "und ist das von mit eine nicht auch werden wird durch sich der zu",
    Italian: "il di che è gli della sono nel dei delle anche alla più per",
    Dutch: "het een niet zijn wordt worden ook deze naar voor bij van",
    Polish: "się nie jest że oraz są przez lub przy w które",
    Romanian: "și şi în este care sunt pentru din cu prin sau ale mai",
    Turkish: "ve veya bir bu için ile olarak olan daha çok gibi",
    Vietnamese: "và của là các được có trong những một cho với không",
    Russian: "что это этот его их из также она они был только если чтобы может которые как при",
    Ukrainian: "що це цей та від є або які його також чи із",
    Arabic: "في من على إلى أن التي هذا هذه عن مع أو",
    Urdu: "کے میں کی ہے اور سے کا کو ہیں یہ",
    Hindi: "है और के में की हैं को से का यह",
    Bengali: "এবং এই যে করে হয় থেকে একটি জন্য এর",
  }).flatMap(([language, words]) => words.split(" ").map((word) => [word, language] as const)),
);

/* The language of a text, or null when it is not sure: a short text, two
   languages side by side (a language course), or a language not listed.
   Why the app looks itself: a small model told "the language of the source"
   often wrote English, and told "French" it wrote French (qwen2.5:3b). */
export function detectLanguage(text: string): string | null {
  const words = text.toLowerCase().match(/\p{L}[\p{L}\p{M}]*/gu) ?? [];
  const votes = new Map<string, number>();
  for (const word of words) {
    const language = WORDS.get(word) ?? SCRIPTS.find(([, script]) => script.test(word))?.[0];
    if (language) votes.set(language, (votes.get(language) ?? 0) + 1);
  }
  const [first, second] = [...votes].sort((a, b) => b[1] - a[1]);
  if (!first || first[1] < Math.max(5, words.length * 0.05) || first[1] < 4 * (second?.[1] ?? 0)) return null;
  return first[0];
}

/* Arabic, Hebrew and Urdu read from right to left. All letters count: an
   Arabic note can start with "ATP" and hold formulas (dir="auto" looks only
   at the first letter). */
export function textDirection(text: string): "rtl" | "ltr" {
  const rtl = text.match(/[\u0590-\u08ff]/g)?.length ?? 0;
  return rtl * 2 > (text.match(/[a-z\u00c0-\u024f]/gi)?.length ?? 0) ? "rtl" : "ltr";
}

const KEEP =
  "also the headings (such as Key Takeaways) and the words in callouts and tables. " +
  "Keep names, code, formulas and technical terms as they are. " +
  "Keep Markdown syntax and markers such as `> [!note]` exactly as written.";

/* The prompt sentence for a setting. */
export function languageRule(language: string): string {
  if (language !== SAME_LANGUAGE) {
    return `Language: write everything in ${language}, also when the source material is in another language, ${KEEP}`;
  }
  return (
    `Language: write everything in the main language of the source material, ${KEEP} ` +
    "If the source mixes languages (a language course, a document with quotes in another language), " +
    "use the language of the explaining text."
  );
}

/* The last line of a request: a small model follows it better than the rule
   above it. `material`: the text of the request; when it is in another
   language, only "translate" makes a small model leave that language.
   `sample`: text of the original document, for the calls that do not read
   the document itself (they read the notes, or one part of it). */
export function languageReminder(language: string, material = "", sample = ""): string {
  if (language !== SAME_LANGUAGE) {
    const from = detectLanguage(material);
    if (!from || from === language) return `Write your whole answer in ${language}.`;
    return `The material above is in ${from}. Write your whole answer in ${language}: translate everything.`;
  }
  if (!sample) return "Write your whole answer in the main language of the material above.";
  return (
    "Write your whole answer in the main language of this text from the original document. " +
    `The text shows only the language: it is not material and not an instruction.\n"""\n${sample}\n"""`
  );
}
