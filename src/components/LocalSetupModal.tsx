import { useEffect, useRef, useState } from "react";
import { Cpu, Loader2, TriangleAlert } from "lucide-react";
import {
  isMacComputer,
  runLocalSetup,
  setupDetailText,
  setupSizeNote,
  setupStepText,
  type DesiredModels,
} from "../lib/localSetup";

/* An error text with its web addresses as links (the Ollama download page).
   A link opens in the browser: the desktop window sends http(s) links there. */
function withLinks(text: string) {
  return text.split(/(https?:\/\/[^\s,;)]*[^\s,;).])/).map((part, i) =>
    i % 2 === 1 ? (
      <a key={i} href={part} target="_blank" rel="noreferrer" className="font-semibold text-accent underline">
        {part}
      </a>
    ) : (
      part
    ),
  );
}

/* Progress UI for provisioning the local engine. Runs the setup stream once on
   mount; calls onDone when the local AI is ready, or surfaces an error with a
   retry. Shown only after the user has chosen the local engine. Cancel (and
   Escape) closes the box at any time: onCancel.

   `models` requests a specific chat/embed model (from a picker, or one already
   chosen in a prior session) instead of always pulling the hardcoded default.
   `onDone` reports back which chat model actually ended up provisioned, so the
   caller can persist it — that persistence is what stops the app from asking
   the user to download a model again on the next launch. */
export default function LocalSetupModal({
  models,
  onDone,
  onCancel,
}: {
  models?: DesiredModels;
  onDone: (chatModel?: string) => void;
  onCancel: () => void;
}) {
  const [message, setMessage] = useState("Preparing your local AI…");
  const [detail, setDetail] = useState<string>("");
  const [percent, setPercent] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (error) globalThis.PublikReport?.note(error); }, [error]);
  const [attempt, setAttempt] = useState(0);
  const started = useRef(false);
  const provisionedChatModel = useRef<string | undefined>(undefined);
  /* The app installs the AI program by itself on a Mac only; elsewhere the
     person installs Ollama first (the error below says how). */
  const mac = isMacComputer();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  useEffect(() => {
    started.current = false;
    setError(null);
    const controller = new AbortController();
    if (started.current) return;
    started.current = true;

    runLocalSetup(
      (e) => {
        setMessage(setupStepText(e, models?.embedModel));
        setPercent(typeof e.percent === "number" ? e.percent : null);
        setDetail(setupDetailText(e));
        if (e.phase === "done" && e.chat) provisionedChatModel.current = e.chat;
      },
      controller.signal,
      models,
    )
      .then(() => onDone(provisionedChatModel.current))
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Local setup failed.");
      });

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, onDone, models?.chatModel, models?.embedModel]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="max-h-full w-[460px] max-w-[90vw] overflow-y-auto rounded-modal bg-card p-8 shadow-modal">
        {error ? (
          <>
            <div className="flex items-center gap-3">
              <TriangleAlert className="size-6 text-danger-ink" />
              <h2 className="font-display text-xl font-bold">Couldn't set up local AI</h2>
            </div>
            <p className="mt-3 text-sm text-ink-dim">{withLinks(error)}</p>
            <div className="mt-6 flex gap-3">
              <button
                onClick={onCancel}
                className="flex-1 rounded-xl bg-panel py-3 font-display font-semibold text-ink-dim hover:bg-card-hover"
              >
                Cancel
              </button>
              <button
                onClick={() => setAttempt((a) => a + 1)}
                className="flex-1 rounded-xl bg-accent py-3 font-display font-bold text-white hover:bg-accent-hover"
              >
                Try again
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-3">
              <span className="flex size-11 items-center justify-center rounded-2xl bg-accent-softer">
                <Cpu className="size-6 text-accent" />
              </span>
              <div>
                <h2 className="font-display text-lg font-bold">Setting up local AI</h2>
                <p className="text-xs text-ink-faint">
                  {mac ? "One-time download. Nothing to install by hand." : "One-time download."}
                </p>
              </div>
            </div>

            <div className="mt-6 flex items-center gap-2.5 text-sm text-ink">
              <Loader2 className="size-4 animate-spin text-accent" />
              <span>{message}</span>
            </div>
            {detail && <p className="mt-1 pl-6 text-xs text-ink-faint">{detail}</p>}

            {percent !== null && (
              <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-panel">
                <div
                  className="h-full rounded-full bg-accent transition-all"
                  style={{ width: `${percent}%` }}
                />
              </div>
            )}
            <p className="mt-5 text-xs text-ink-faint">{setupSizeNote(models?.chatModel, mac)}</p>
            <div className="mt-4 flex justify-end">
              <button onClick={onCancel} className="text-sm font-semibold text-ink-dim hover:text-ink">
                Cancel
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
