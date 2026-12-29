import "../../electron/publik-report.js"; // sets the global PublikReport
import { version } from "../../package.json";

const visited: string[] = [];

/* Fixed names only: never a note's title or id. */
export function visitPage(path: string): void {
  const [first, , view] = path.split("/").slice(1);
  const name = first === "notes" ? `note ${view ?? "editor"}` : first || "dashboard";
  if (visited[visited.length - 1] !== name) visited.push(name);
}

/* Once, before the first screen. In the desktop app the main process gives the
   version, the system and the way to send. */
export function setupReport(): void {
  PublikReport.mount({
    target: null,
    app: "NitroAI",
    version,
    pages: () => visited.slice(-8),
    colors: {
      bg: "var(--nitro-bg)",
      surface: "var(--nitro-card-hover)",
      text: "var(--nitro-ink)",
      muted: "var(--nitro-ink-dim)",
      line: "var(--nitro-edge)",
      font: "var(--font-body)",
    },
  });
}

/* The step shows one time for each install (localStorage; the desktop app keeps
   its address between starts). The app's dialogs have no dialog role, so their
   backdrop (fixed, full window) tells that one is open. */
export function showFeedbackStep(path: () => string): (() => void) | undefined {
  // The tests' DOM has no matchMedia: no step there.
  if (typeof window.matchMedia !== "function") return;
  return PublikReport.step({
    ready: () => (path() === "/" || path() === "/settings") && !document.querySelector(".fixed.inset-0"),
  });
}
