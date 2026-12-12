/* Words that depend on the computer the app runs on (blind test r2, problem
   34: Linux and Windows showed "⌘K" and the Mac data folder). `platform` is
   navigator.platform ("MacIntel", "Win32", "Linux x86_64", ...). */

function currentPlatform(): string {
  return typeof navigator !== "undefined" ? navigator.platform || "" : "";
}

export function isMacPlatform(platform = currentPlatform()): boolean {
  return /^Mac/i.test(platform);
}

/* Electron's userData folder: <appData>/nitroai (the package name). The notes
   (IndexedDB), the crash log and the downloaded helper programs live there. */
export function dataFolderFor(platform = currentPlatform()): string {
  if (/^Win/i.test(platform)) return "%APPDATA%\\nitroai";
  if (isMacPlatform(platform)) return "~/Library/Application Support/nitroai";
  return "~/.config/nitroai";
}

export function searchHintFor(platform = currentPlatform()): string {
  return isMacPlatform(platform) ? "Search (⌘K)" : "Search (Ctrl+K)";
}
