/* The app finds the language of a document itself (report 5e31256e): a small
   local model that was told "the language of the source" often wrote English. */
import { describe, expect, it } from "vitest";
import { LANGUAGES, detectLanguage, textDirection } from "./language";

const FRENCH =
  "La photosynthèse est le processus par lequel les plantes fabriquent leur nourriture. Elle a lieu dans les chloroplastes, " +
  "qui sont verts, et elle a besoin de lumière. Les sucres sont utilisés par la plante pour la croissance.";
const SPANISH =
  "La fotosíntesis es el proceso con el que las plantas fabrican su alimento. Ocurre en los cloroplastos y necesita luz. " +
  "También libera oxígeno, y una parte de los azúcares se guarda como almidón en las raíces.";

const TEXTS: [string | null, string][] = [
  ["French", FRENCH],
  ["Spanish", SPANISH],
  ["English", "Photosynthesis is the process by which plants turn light energy into chemical energy. It takes place in the chloroplasts and needs water. The light phase splits water and releases oxygen."],
  ["German", "Die Fotosynthese ist der Prozess, mit dem Pflanzen die Energie des Lichts in chemische Energie umwandeln. Die Lichtreaktion läuft in der Membran ab: Wasser wird gespalten und Sauerstoff wird frei."],
  ["Portuguese", "A fotossíntese é o processo pelo qual as plantas transformam a energia da luz em energia química. A fase escura não precisa de luz, mas usa o ATP. Isso é importante para o clima. As florestas são essenciais, e também o fitoplâncton."],
  ["Russian", "Фотосинтез — это процесс, при котором растения превращают энергию света в химическую. Скорость зависит от температуры, если воды достаточно. Это важно для климата. Учёные также изучают, как можно повысить урожай."],
  ["Arabic", "التمثيل الضوئي هو العملية التي تحول بها النباتات الطاقة الضوئية إلى طاقة كيميائية. تحدث هذه العملية في البلاستيدات الخضراء التي تحتوي على صبغة الكلوروفيل. في المرحلة الضوئية ينقسم الماء."],
  ["Hebrew", "פוטוסינתזה היא התהליך שבו צמחים הופכים אנרגיית אור לאנרגיה כימית."],
  ["Hindi", "प्रकाश संश्लेषण वह प्रक्रिया है जिसमें पौधे प्रकाश की ऊर्जा को रासायनिक ऊर्जा में बदलते हैं। यह हरितलवक में होती है और इसमें पानी की आवश्यकता होती है।"],
  ["Chinese (Simplified)", "光合作用是植物把光能转化为化学能的过程。它发生在叶绿体中,叶绿体含有绿色的叶绿素。光反应在类囊体膜上进行,水被分解并释放出氧气。暗反应不需要光,但是要消耗ATP。温度和水分对光合作用的速度有影响。这对气候很重要,因为植物会吸收二氧化碳。"],
  // An English quote inside a French document.
  ["French", `${FRENCH} ${FRENCH} "Light is the source of energy."`],
  // Not sure: the prompt then asks for "the main language".
  [null, `${FRENCH}\n\n${SPANISH}`],
  [null, "La photosynthèse"],
  [null, ""],
  [null, "x = 3; y = 4; for (i = 0; i < n; i++) sum += a[i];"],
  // Not in the list: never the name of a neighbour.
  [null, "La fotosíntesi és el procés pel qual les plantes transformen l'energia de la llum en energia química. Té lloc als cloroplasts, que contenen un pigment verd. La fase fosca no necessita llum, però fa servir l'ATP."],
  [null, "Fotosyntese er den proces, hvor planter omdanner lysets energi til kemisk energi. Den foregår i grønkornene, som indeholder et grønt farvestof. Mørkereaktionen kræver ikke lys, men den bruger ATP."],
];

describe("detectLanguage", () => {
  it.each(TEXTS)("%s", (language, text) => expect(detectLanguage(text)).toBe(language));

  it("gives only names that the setting has", () => {
    for (const [language] of TEXTS) if (language) expect(LANGUAGES.map(([name]) => name)).toContain(language);
  });
});

describe("textDirection", () => {
  it("an Arabic note reads from right to left, also when it starts with a Latin name", () => {
    expect(textDirection("ATP هو مصدر الطاقة في الخلية")).toBe("rtl");
    expect(textDirection("The word كتاب means book")).toBe("ltr");
    expect(textDirection("")).toBe("ltr");
  });
});
