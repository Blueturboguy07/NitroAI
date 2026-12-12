/* The sign-in gate window's page (electron/publik-gate.mjs). Blind test r2, problem 19: when the
   browser did not open, the window gave no link. With screen.link it shows the link as text and a
   "Copy link" button; the module's own buttons come first. */
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getName: () => "NitroAI", quit() {} }, BrowserWindow: class {}, clipboard: { writeText() {} }, ipcMain: { on() {}, removeListener() {} }, shell: { openExternal() {} } }));
const { page, COPY_LINK } = await import("../electron/publik-gate.mjs");

const screen = { id: "sign_in", title: "Sign in with publik", body: "This app uses your publik account.", note: "Waiting.", buttons: [{ action: "sign_in", label: "Sign in with publik" }] };

describe("gate page", () => {
  it("shows the link and a Copy link button after the first press", () => {
    const html = page({ ...screen, link: "https://publikhq.com/claim/AB12-CD34" }, "NitroAI");
    expect(html).toContain('<p class="link">https://publikhq.com/claim/AB12-CD34</p>');
    expect(html).toContain(`data-action="${COPY_LINK}">Copy link</button>`);
    expect(html.indexOf('data-action="sign_in"')).toBeLessThan(html.indexOf(`data-action="${COPY_LINK}"`));
  });

  it("no link, no Copy link button; text is escaped", () => {
    const html = page({ ...screen, body: "<b>x</b>" }, "NitroAI");
    expect(html).not.toContain(`data-action="${COPY_LINK}"`);
    expect(html).not.toContain('class="link"');
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
});
