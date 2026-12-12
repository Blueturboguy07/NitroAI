/* Blind test r2, problem 34 (5 sessions): Linux and Windows showed Mac text,
   "Search (⌘K)", and Linux showed the Mac data folder. The words follow the
   computer the app runs on. The data folder is Electron's userData:
   <appData>/nitroai (the package name; the Mac crash log of session m1 was in
   "Library/Application Support/nitroai"). */
import { describe, expect, it } from "vitest";
import { dataFolderFor, searchHintFor } from "./platform";

describe("platform words", () => {
  it("the data folder of each system", () => {
    expect(dataFolderFor("MacIntel")).toBe("~/Library/Application Support/nitroai");
    expect(dataFolderFor("Win32")).toBe("%APPDATA%\\nitroai");
    expect(dataFolderFor("Linux x86_64")).toBe("~/.config/nitroai");
  });
  it("the search shortcut of each system", () => {
    expect(searchHintFor("MacIntel")).toBe("Search (⌘K)");
    expect(searchHintFor("Win32")).toBe("Search (Ctrl+K)");
    expect(searchHintFor("Linux x86_64")).toBe("Search (Ctrl+K)");
  });
});
