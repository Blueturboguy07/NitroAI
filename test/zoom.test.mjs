/* Ctrl and the mouse wheel, and the zoom keys (electron/zoom.mjs). The real
   wheel and the real keys were tried on a Windows runner (pull request text). */
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { ZOOM_STEPS, enableZoom, nextZoom, zoomKey } from "../electron/zoom.mjs";

/* Chromium keeps the zoom as a level (factor = 1.2 ^ level). */
function fakeWindow() {
  let level = 0;
  const page = Object.assign(new EventEmitter(), {
    getZoomFactor: () => 1.2 ** level,
    setZoomFactor: (factor) => void (level = Math.log(factor) / Math.log(1.2)),
  });
  return { webContents: page, zoom: () => Math.round(page.getZoomFactor() * 100) };
}
const wheel = (win, direction) => win.webContents.emit("zoom-changed", {}, direction);
function press(win, key, held = { control: process.platform !== "darwin", meta: process.platform === "darwin" }) {
  const event = { preventDefault: vi.fn() };
  win.webContents.emit("before-input-event", event, { type: "keyDown", key, ...held });
  return event.preventDefault.mock.calls.length === 1;
}

describe("zoom", () => {
  it("the wheel takes the steps of Chrome and stops at 50 % and 300 %", () => {
    const win = fakeWindow();
    enableZoom(win);
    const seen = [];
    for (let i = 0; i < 9; i++) { wheel(win, "in"); seen.push(win.zoom()); }
    expect(seen).toEqual([110, 125, 150, 175, 200, 250, 300, 300, 300]);
    seen.length = 0;
    for (let i = 0; i < 14; i++) { wheel(win, "out"); seen.push(win.zoom()); }
    expect(seen).toEqual([250, 200, 175, 150, 125, 110, 100, 90, 80, 75, 67, 50, 50, 50]);
  });

  it("each step goes back to the step before, and a zoom between two steps finds the next one", () => {
    for (let i = 1; i < ZOOM_STEPS.length; i++) expect(nextZoom(nextZoom(ZOOM_STEPS[i - 1], "in"), "out")).toBe(ZOOM_STEPS[i - 1]);
    expect(nextZoom(1.095, "in")).toBe(1.1); // one step of the View menu
    expect(nextZoom(1.095, "out")).toBe(1);
    expect(nextZoom(3.6, "in")).toBe(3.6); // never smaller on "in"
    expect(nextZoom(3.6, "out")).toBe(3);
  });

  it("Ctrl with + or = (no Shift) makes it larger, - smaller, 0 normal; the menu does not add its own step", () => {
    const win = fakeWindow();
    enableZoom(win);
    expect(press(win, "=")).toBe(true);
    expect(press(win, "+")).toBe(true);
    expect(win.zoom()).toBe(125);
    press(win, "-");
    expect(win.zoom()).toBe(110);
    press(win, "0");
    expect(win.zoom()).toBe(100);
  });

  it("other keys stay as they were", () => {
    const win = fakeWindow();
    enableZoom(win);
    expect(press(win, "=", {})).toBe(false); // writing "=" in a note
    expect(press(win, "k")).toBe(false);
    expect(win.zoom()).toBe(100);
    const key = (more) => zoomKey({ type: "keyDown", key: "0", control: true, ...more }, "win32");
    expect(key({})).toBe("reset");
    expect(key({ type: "keyUp" })).toBe(null);
    expect(key({ alt: true })).toBe(null); // AltGr and 0 writes "}" on a German keyboard
    expect(zoomKey({ type: "keyDown", key: "0", control: true }, "darwin")).toBe(null); // Mac: Cmd, not Ctrl
    expect(zoomKey({ type: "keyDown", key: "0", meta: true }, "darwin")).toBe("reset");
  });

  it("a second window of the app zooms too", () => {
    const win = fakeWindow();
    const second = fakeWindow();
    enableZoom(win);
    win.webContents.emit("did-create-window", second, {});
    wheel(second, "in");
    expect(second.zoom()).toBe(110);
  });
});
