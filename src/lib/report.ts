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
