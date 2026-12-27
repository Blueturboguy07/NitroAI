import { useEffect, useRef } from "react";
import "../../electron/publik-report.js"; // sets the global PublikReport

/* The "Report a Bug" button (electron/publik-report.js). It goes to the end of
   the header that renders it; `floating` puts it at the top right of the window. */
export default function BugButton({ floating = false }: { floating?: boolean }) {
  const place = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    // The tests' DOM has no matchMedia: no button there.
    if (typeof window.matchMedia !== "function") return;
    return PublikReport.mount(floating ? {} : { target: place.current });
  }, [floating]);
  return floating ? null : <span ref={place} className="inline-flex shrink-0" />;
}
