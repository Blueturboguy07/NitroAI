/* The time a long job has run, for the jobs that can take minutes: the notes
   job ("Processing <file>…") and "Building flashcards…". Blind test r2,
   problem 16: in local mode these showed only a spinner for 5 to 9 minutes,
   and nothing said that this is normal. */
import { useEffect, useState } from "react";

export const LOCAL_SLOW_LINE = "Local mode can take several minutes on this computer.";

/** 72 000 ms -> "1:12". */
export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The time since `since` (ms), as m:ss, one step each second. */
export function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [since]);
  return <span className="tabular-nums">{formatElapsed(now - since)}</span>;
}

/** The one line for local mode under a long job. */
export function LocalSlowNote({ className = "" }: { className?: string }) {
  return <p className={`text-xs text-ink-faint ${className}`}>{LOCAL_SLOW_LINE}</p>;
}
