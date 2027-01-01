/* Zoom of the app's page, as in Chrome: Ctrl and the mouse wheel, or Ctrl
 * (Mac: Cmd) with +, - or 0.
 *
 * Bug report (Windows): "I want to be able to zoom in or out using ctrl and
 * scroll wheel". Electron tells the turn of the wheel ('zoom-changed') and
 * leaves the zoom to the app. A page part that handles the wheel itself keeps
 * it: Electron sends no 'zoom-changed' then. The menu's own keys know neither
 * Ctrl and = (+ without Shift) nor the number block, and use other steps, so
 * the keys are here too. Chromium stores the zoom for the app's address: it is
 * the same on each page, in each window and after a new start.
 */

/** The steps of Chrome, from 50 % to 300 %. */
export const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

/** The zoom factor after one step "in" or "out". */
export function nextZoom(now, direction) {
  // Chromium keeps a logarithm: 1.1 can come back as 1.1000000000000003.
  const near = 0.005;
  const next = direction === "in" ? ZOOM_STEPS.find((z) => z > now + near) : ZOOM_STEPS.findLast((z) => z < now - near);
  return next ?? now;
}

/** "in", "out", "reset", or null when the key is not a zoom key. */
export function zoomKey({ type, key, control, meta, alt }, platform = process.platform) {
  const only = platform === "darwin" ? meta && !control : control && !meta;
  if (type !== "keyDown" || !only || alt) return null;
  return { "+": "in", "=": "in", "-": "out", "0": "reset" }[key] ?? null;
}

/** `win` is a BrowserWindow that shows the app. Its new windows (a Ctrl click on a link) zoom too. */
export function enableZoom(win) {
  const page = win.webContents;
  const zoom = (direction) => page.setZoomFactor(direction === "reset" ? 1 : nextZoom(page.getZoomFactor(), direction));
  page.on("zoom-changed", (_event, direction) => zoom(direction));
  page.on("before-input-event", (event, input) => {
    const direction = zoomKey(input);
    if (!direction) return;
    event.preventDefault(); // else the menu's zoom comes on top
    zoom(direction);
  });
  page.on("did-create-window", enableZoom);
}
