// Unit tests of electron/move-to-applications.cjs: the "Move to Applications" question (macOS, once per start,
// "Not now") and the plain words when an update cannot install from the app's place (Check U1, Dec 13 2026:
// from the disk image or a translocated Downloads copy, Squirrel.Mac refused every update and the person saw
// nothing). Electron's app and dialog are fakes.
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createMover, shouldOfferMove, isTranslocated, runningBundlePath, TEXT } = require('../electron/move-to-applications.cjs');

const TRANSLOCATED = '/private/var/folders/jn/x/T/AppTranslocation/5F7AE179-0B4E-4085-A708-95BBD4D8AE67/d/NitroAI.app';
const DMG = '/Volumes/NitroAI 0.2.12/NitroAI.app';

/** Fakes: `answers` are the button indexes the dialog returns, in order (0 = Move to Applications). */
function setUp({ platform = 'darwin', packaged = true, inApplications = false, answers = [], env = {}, bundlePath = DMG, moveResult = true, moveThrows = null } = {}) {
  const f = { dialogs: [], moves: 0, log: [], pending: [] };
  const app = {
    isPackaged: packaged,
    isInApplicationsFolder: () => inApplications,
    moveToApplicationsFolder: () => { f.moves += 1; if (moveThrows) throw new Error(moveThrows); return moveResult; },
    focus: () => {},
  };
  const dialog = {
    showMessageBox: (options) => {
      f.dialogs.push(options);
      const response = answers.length ? answers.shift() : 1;
      return Promise.resolve({ response });
    },
  };
  f.mover = createMover({ app, dialog, platform, env, bundlePath, log: (l) => f.log.push(l) });
  return f;
}

test('the question shows only on a packaged Mac app outside Applications, never in a test run', () => {
  const base = { platform: 'darwin', isPackaged: true, env: {}, inApplications: false };
  assert.equal(shouldOfferMove(base), true);
  assert.equal(shouldOfferMove({ ...base, inApplications: true }), false, 'in Applications');
  assert.equal(shouldOfferMove({ ...base, platform: 'win32' }), false, 'Windows');
  assert.equal(shouldOfferMove({ ...base, platform: 'linux' }), false, 'Linux');
  assert.equal(shouldOfferMove({ ...base, isPackaged: false }), false, 'npm run app');
  for (const key of ['PUBLIK_SELF_TEST', 'PUBLIK_UPDATER_TEST', 'CI', 'NITROAI_NO_MOVE_PROMPT']) {
    assert.equal(shouldOfferMove({ ...base, env: { [key]: '1' } }), false, key);
  }
});

test('the running bundle and App Translocation', () => {
  assert.equal(runningBundlePath('/Applications/NitroAI.app/Contents/MacOS/NitroAI'), '/Applications/NitroAI.app');
  assert.equal(isTranslocated(TRANSLOCATED), true);
  assert.equal(isTranslocated(DMG), false);
  assert.equal(isTranslocated('/Applications/NitroAI.app'), false);
});

test('start from the disk image: the question with two buttons; "Not now" moves nothing', async () => {
  const f = setUp({ answers: [1] });
  assert.equal(await f.mover.atStart(), false);
  assert.equal(f.dialogs.length, 1);
  assert.equal(f.dialogs[0].message, 'Move NitroAI to your Applications folder?');
  assert.deepEqual(f.dialogs[0].buttons, ['Move to Applications', 'Not now']);
  assert.equal(f.dialogs[0].cancelId, 1, 'Esc / close = Not now');
  assert.match(f.dialogs[0].detail, /cannot update itself/);
  assert.match(f.dialogs[0].detail, /Your sign-in and your data stay\./);
  assert.doesNotMatch(f.dialogs[0].detail, /Trash/, 'a disk image: no copy sentence');
  assert.equal(f.moves, 0);
  assert.equal(await f.mover.atStart(), false, 'a second call in the same start asks nothing');
  assert.equal(f.dialogs.length, 1, 'once per start');
});

test('"Move to Applications" moves the app (Electron then starts it again from Applications)', async () => {
  const f = setUp({ answers: [0] });
  assert.equal(await f.mover.atStart(), true);
  assert.equal(f.moves, 1);
  assert.deepEqual(f.mover.state(), { offered: true, moving: true });
});

test('a translocated copy from Downloads: the box says that the opened copy stays', async () => {
  const f = setUp({ answers: [1], bundlePath: TRANSLOCATED });
  await f.mover.atStart();
  assert.ok(f.dialogs[0].detail.endsWith(TEXT.copyStays));
});

test('in Applications, on Windows or Linux, or in a CI run: no question', async () => {
  for (const options of [{ inApplications: true }, { platform: 'win32' }, { platform: 'linux' }, { env: { CI: 'true' } }, { packaged: false }]) {
    const f = setUp(options);
    assert.equal(await f.mover.atStart(), false);
    assert.equal(f.dialogs.length, 0, JSON.stringify(options));
  }
});

test('a failed move says so and keeps the app usable', async () => {
  const f = setUp({ answers: [0, 0], moveThrows: 'disk full' });
  assert.equal(await f.mover.atStart(), false);
  assert.equal(f.dialogs[1].message, 'NitroAI could not move itself to Applications.');
  assert.match(f.dialogs[1].detail, /drag NitroAI into the Applications folder in Finder/);
  assert.deepEqual(f.mover.state(), { offered: true, moving: false });
});

test('update blocked after "Not now": plain words with OK only, no second Move button, no raw error', async () => {
  const f = setUp({ answers: [1, 0] });
  await f.mover.atStart();
  await f.mover.updateBlocked({ version: '0.2.13' });
  assert.equal(f.dialogs.length, 2);
  const box = f.dialogs[1];
  assert.equal(box.message, 'NitroAI can install updates only from the Applications folder.');
  assert.equal(box.detail, 'NitroAI 0.2.13 is available. Quit NitroAI, drag it into the Applications folder in Finder, and open it from there. Then NitroAI installs the update.');
  assert.deepEqual(box.buttons, ['OK']);
  assert.doesNotMatch(`${box.message} ${box.detail}`, /Squirrel|read-only|volume|error/i);
  assert.equal(f.moves, 0);
});

test('update blocked with no question yet in this start: the Move question with the update words, then OK only', async () => {
  const f = setUp({ answers: [1, 0] });
  await f.mover.updateBlocked({ version: '0.2.13' });
  assert.equal(f.dialogs[0].message, 'Move NitroAI to your Applications folder?');
  assert.deepEqual(f.dialogs[0].buttons, ['Move to Applications', 'Not now']);
  assert.match(f.dialogs[0].detail, /^NitroAI 0\.2\.13 is available\. NitroAI can install it only from the Applications folder\./);
  await f.mover.updateBlocked({ version: '0.2.13' });
  assert.deepEqual(f.dialogs[1].buttons, ['OK'], 'the Move button shows at most once per start');
  assert.equal(await f.mover.atStart(), false, 'no question at the start after that');
  assert.equal(f.dialogs.length, 2);
});

test('update blocked while the start question is open: its box waits (never two boxes at once)', async () => {
  const f = setUp();
  let answer;
  const dialogs = [];
  // A dialog that stays open until the test answers it.
  f.mover = createMover({
    app: { isPackaged: true, isInApplicationsFolder: () => false, moveToApplicationsFolder: () => true, focus: () => {} },
    dialog: { showMessageBox: (o) => { dialogs.push(o); return dialogs.length === 1 ? new Promise((r) => { answer = r; }) : Promise.resolve({ response: 0 }); } },
    platform: 'darwin', env: {}, bundlePath: DMG,
  });
  const start = f.mover.atStart();
  const blocked = f.mover.updateBlocked({ version: '0.2.13' });
  await new Promise((r) => setImmediate(r));
  assert.equal(dialogs.length, 1, 'only the question is on the screen');
  answer({ response: 1 }); // Not now
  await start;
  await blocked;
  assert.equal(dialogs.length, 2);
  assert.deepEqual(dialogs[1].buttons, ['OK']);
});

test('update blocked after "Move to Applications": no box (the app quits and starts again)', async () => {
  const f = setUp({ answers: [0] });
  await f.mover.atStart();
  await f.mover.updateBlocked({ version: '0.2.13' });
  assert.equal(f.dialogs.length, 1);
});

test('update blocked on Windows, Linux or in a test run: no box', async () => {
  for (const options of [{ platform: 'win32' }, { platform: 'linux' }, { env: { PUBLIK_UPDATER_TEST: 'update' } }]) {
    const f = setUp(options);
    await f.mover.updateBlocked({ version: '0.2.13' });
    assert.equal(f.dialogs.length, 0, JSON.stringify(options));
  }
});
