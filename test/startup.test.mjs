import { describe, expect, it, vi, beforeEach } from "vitest";

const app = { requestSingleInstanceLock: vi.fn(), releaseSingleInstanceLock: vi.fn(), quit: vi.fn(), on: vi.fn() };
vi.mock("electron", () => ({ app, BrowserWindow: class {} }));

const { focusFirst, isTestRun, startPickersInDocuments, takeSingleInstance } = await import("../electron/startup.mjs");

function win({ destroyed = false, minimized = false } = {}) {
  return { isDestroyed: () => destroyed, isMinimized: () => minimized, restore: vi.fn(), show: vi.fn(), focus: vi.fn() };
}

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.PUBLIK_UPDATER_TEST;
  delete process.env.PUBLIK_SELF_TEST;
});

describe("one copy of the app", () => {
  it("the second copy quits and does not listen", () => {
    app.requestSingleInstanceLock.mockReturnValue(false);
    expect(takeSingleInstance(() => [])).toBe(false);
    expect(app.quit).toHaveBeenCalledTimes(1);
    expect(app.on).not.toHaveBeenCalled();
  });

  it("the first copy brings its window forward when a second one starts", () => {
    app.requestSingleInstanceLock.mockReturnValue(true);
    const gone = win({ destroyed: true });
    const main = win({ minimized: true });
    const other = win();
    expect(takeSingleInstance(() => [null, gone, main, other])).toBe(true);
    expect(app.quit).not.toHaveBeenCalled();
    const [event, handler] = app.on.mock.calls[0];
    expect(event).toBe("second-instance");
    handler();
    expect(main.restore).toHaveBeenCalled();
    expect(main.show).toHaveBeenCalled();
    expect(main.focus).toHaveBeenCalled();
    expect(other.focus).not.toHaveBeenCalled();
    expect(gone.focus).not.toHaveBeenCalled();
    // The lock is freed before the app quits, so an update's relaunch is not a "second copy".
    const quit = app.on.mock.calls.find(([name]) => name === "before-quit");
    quit[1]();
    expect(app.releaseSingleInstanceLock).toHaveBeenCalledTimes(1);
  });

  it("a test run (update proof, self-test) takes no lock", () => {
    process.env.PUBLIK_UPDATER_TEST = "1";
    expect(isTestRun()).toBe(true);
    expect(takeSingleInstance(() => [])).toBe(true);
    expect(app.requestSingleInstanceLock).not.toHaveBeenCalled();
  });

  it("focusFirst answers null when no window is left", () => {
    expect(focusFirst([null, win({ destroyed: true })])).toBeNull();
  });
});

/* Blind test r2, problem 38: on Windows the first file picker opened in the
   NitroAI program folder ("locales", "resources", "LICENSE.electron"). The
   Windows picker starts in the working folder, and the Start-menu shortcut
   starts the app in its program folder. */
describe("file pickers start in Documents on Windows", () => {
  const paths = { documents: "C:\\Users\\me\\Documents" };
  const fakeApp = { getPath: (name) => paths[name] };

  it("Windows: the working folder becomes Documents", () => {
    const chdir = vi.fn();
    expect(startPickersInDocuments({ app: fakeApp, platform: "win32", chdir })).toBe(true);
    expect(chdir).toHaveBeenCalledWith("C:\\Users\\me\\Documents");
  });

  it("macOS and Linux: nothing changes (their pickers do not start in the program folder)", () => {
    const chdir = vi.fn();
    expect(startPickersInDocuments({ app: fakeApp, platform: "darwin", chdir })).toBe(false);
    expect(startPickersInDocuments({ app: fakeApp, platform: "linux", chdir })).toBe(false);
    expect(chdir).not.toHaveBeenCalled();
  });

  it("a Documents folder that cannot be used does not stop the start", () => {
    const chdir = vi.fn(() => { throw Object.assign(new Error("no such folder"), { code: "ENOENT" }); });
    expect(startPickersInDocuments({ app: fakeApp, platform: "win32", chdir })).toBe(false);
  });
});
