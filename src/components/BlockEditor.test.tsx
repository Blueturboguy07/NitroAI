/* Report 5e31256e: a note in the language of an Arabic document. */
import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import BlockEditor from "./BlockEditor";

it("an Arabic note reads from right to left; code stays from left to right", () => {
  const html = renderToStaticMarkup(
    <BlockEditor
      blocks={[
        { id: "1", type: "paragraph", text: "ATP هو مصدر الطاقة في الخلية" },
        { id: "2", type: "code", text: "x = 1" },
      ]}
      onChange={() => {}}
    />,
  );
  expect(html).toMatch(/^<div dir="rtl"/);
  expect(html).toContain('<pre dir="ltr"');
});
