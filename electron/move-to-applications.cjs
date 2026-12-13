'use strict';
// "Move to Applications" (owner rule of the Dec 12 2026 fix campaign, as in cue 0.2.23 and jobleft 0.1.13).
//
// Check U1 (Dec 13): a NitroAI that runs from the disk image, or from Downloads with the quarantine flag (macOS
// then runs it translocated, from a read-only random folder), downloads each update and then never installs
// it: Squirrel.Mac refuses with "Cannot update while running on a read-only volume", and the person saw nothing.
//
// So on a Mac, when NitroAI runs from any folder other than Applications, it asks once per start: "Move to
// Applications" or "Not now". Electron's app.moveToApplicationsFolder() moves the app (also out of App
// Translocation and off a disk image) and starts it again from Applications. The sign-in and the data stay:
// they live in the user's Library, not in the app. When an update cannot install from the app's place
// (publik-updater.cjs calls updateBlocked), the person gets plain words, and the Move button again only if it
// did not show in this start. Windows and Linux: nothing changes.
const path = require('node:path');

const TEXT = Object.freeze({
  message: 'Move NitroAI to your Applications folder?',
  detail: 'NitroAI runs from another folder now, for example the disk image or Downloads. From there it cannot update itself. NitroAI starts again from Applications. Your sign-in and your data stay.',
  updateDetail: (version) => `${version ? `NitroAI ${version} is available. ` : 'An update is available. '}NitroAI can install it only from the Applications folder. NitroAI starts again from there. Your sign-in and your data stay.`,
  move: 'Move to Applications',
  notNow: 'Not now',
  // macOS ran NitroAI from a read-only copy (App Translocation): the move copies NitroAI into Applications, and the
  // file that the person opened stays (cue 0.2.23 check: ~/Downloads/cue.app stayed). Its removal would need
  // macOS's Downloads-folder access, one more dialog; so the box says it plainly.
  copyStays: 'The copy that you opened stays in its folder. You can move it to the Trash.',
  failed: 'NitroAI could not move itself to Applications.',
  dragMessage: 'NitroAI can install updates only from the Applications folder.',
  dragDetail: (version) => `${version ? `NitroAI ${version} is available. ` : ''}Quit NitroAI, drag it into the Applications folder in Finder, and open it from there. Then NitroAI installs the update.`,
});

/** True when macOS runs this app from an App Translocation folder (a quarantined app that Finder did not move). */
function isTranslocated(bundlePath) {
  return /\/AppTranslocation\//.test(String(bundlePath || ''));
}

function withCopyNote(detail, bundlePath) {
  return isTranslocated(bundlePath) ? `${detail} ${TEXT.copyStays}` : detail;
}

/** A build check, a CI job or a test run must never wait on a dialog. */
function noPrompt(env = {}) {
  return Boolean(env.PUBLIK_SELF_TEST || env.PUBLIK_UPDATER_TEST || env.CI || env.NITROAI_NO_MOVE_PROMPT);
}

/** True when the question may show at this start. */
function shouldOfferMove({ platform, isPackaged, env = {}, inApplications }) {
  if (platform !== 'darwin' || !isPackaged || noPrompt(env)) return false;
  return !inApplications;
}

/** The .app folder of the running app (process.execPath is <bundle>/Contents/MacOS/NitroAI). */
function runningBundlePath(execPath = process.execPath) {
  return path.resolve(execPath, '..', '..', '..');
}

/**
 * One mover for the whole start. atStart() asks the question (before the sign-in gate); updateBlocked() is the
 * updater's answer to an update that cannot install from this place. The Move button shows at most once per
 * start; a second box waits until an open question is closed, so two boxes never show at once.
 */
function createMover({ app, dialog, platform = process.platform, env = process.env, bundlePath = runningBundlePath(), log = () => {} }) {
  let offered = false; // the Move button showed in this start
  let moving = false; // the move started: NitroAI quits and starts again from Applications
  let open = null; // the question that is on the screen now

  const inApplications = () => {
    try { return app.isInApplicationsFolder(); } catch (e) { log(`isInApplicationsFolder: ${e.message}`); return true; }
  };

  async function ask(detail) {
    offered = true;
    try { app.focus({ steal: true }); } catch { /* best effort */ }
    const { response } = await dialog.showMessageBox({
      type: 'question', message: TEXT.message, detail: withCopyNote(detail, bundlePath),
      buttons: [TEXT.move, TEXT.notNow], defaultId: 0, cancelId: 1, noLink: true,
    });
    if (response !== 0) { log('move to Applications: not now'); return false; }
    moving = true;
    try {
      const moved = app.moveToApplicationsFolder();
      log(`move to Applications: ${moved ? 'moved, starting again from Applications' : 'not moved'}`);
      if (!moved) moving = false;
      return Boolean(moved);
    } catch (e) {
      moving = false;
      log(`move to Applications failed: ${e.message}`);
      await dialog.showMessageBox({ type: 'warning', message: TEXT.failed, detail: `${e.message}\n\nYou can drag NitroAI into the Applications folder in Finder.`, buttons: ['OK'], noLink: true });
      return false;
    }
  }

  function track(promise) {
    open = promise.finally(() => { open = null; });
    return open;
  }

  /** The question at the start. Resolves true when the move started (then start nothing else). */
  function atStart() {
    if (offered || !shouldOfferMove({ platform, isPackaged: app.isPackaged, env, inApplications: inApplications() })) return Promise.resolve(false);
    return track(ask(TEXT.detail));
  }

  /** An update cannot install from this place: plain words, never the raw Squirrel error. */
  async function updateBlocked({ version } = {}) {
    if (open) await open.catch(() => false);
    if (moving) return;
    if (platform !== 'darwin' || !app.isPackaged || noPrompt(env)) { log('update blocked by the place (no box: test run)'); return; }
    if (!offered && !inApplications()) { await track(ask(TEXT.updateDetail(version))); return; }
    await dialog.showMessageBox({ type: 'info', message: TEXT.dragMessage, detail: TEXT.dragDetail(version), buttons: ['OK'], noLink: true });
  }

  return { atStart, updateBlocked, state: () => ({ offered, moving }) };
}

module.exports = { createMover, shouldOfferMove, isTranslocated, runningBundlePath, TEXT };
