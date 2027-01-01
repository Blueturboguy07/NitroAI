import { useEffect, useState } from "react";
import { AlertCircle, FileAudio, FileText, Info, Link2, Upload, X } from "lucide-react";
import type { IngestInput } from "../lib/ingest";
import { DOCUMENT_ACCEPT, audioBlobProblem, documentFileProblem, documentKind } from "../lib/ingest/fileTypes";
import { isYoutube } from "../lib/ingest/youtube";
import { lectureStatus, NO_LOCAL_SERVER_MESSAGE } from "../lib/ingest/lecture";
import type { Engine } from "../lib/engine/types";
import { supportsTask } from "../lib/engine/router";

export type NoteSource = "link" | "document" | "audio";

const meta: Record<NoteSource, { icon: typeof Link2; iconBg: string }> = {
  link: { icon: Link2, iconBg: "bg-red-500" },
  document: { icon: FileText, iconBg: "bg-accent" },
  audio: { icon: FileAudio, iconBg: "bg-accent" },
};


export default function CreateNoteModal({
  source,
  busy,
  engine,
  onGenerate,
  onClose,
}: {
  source: NoteSource;
  busy?: boolean;
  /* Used only to show an upfront "add a cloud key" hint for audio when the
     active engine can't transcribe (local mode has no speech-to-text yet) —
     surfacing that before the upload, not just as a failure afterward. */
  engine?: Engine | null;
  onGenerate: (inputs: IngestInput[]) => void;
  onClose: () => void;
}) {
  const [url, setUrl] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  /* Why a picked or dropped document was not added. Shown before anything is
     sent to a model; a drop skips the file dialog's type filter, so every
     added document is checked here. */
  const [refused, setRefused] = useState<string[]>([]);
  /* "Trim the solve-time gaps" (YouTube links only, off by default). */
  const [trim, setTrim] = useState(false);
  /* Why the trim cannot run here (no ffmpeg and none to get, no local
     server); null: it can. With no ffmpeg on this computer, the local server
     gets it on the first trim, so that is not a problem. */
  const [trimProblem, setTrimProblem] = useState<string | null>(null);
  const { icon: Icon, iconBg } = meta[source];
  const youtube = source === "link" && isYoutube(url.trim());
  const trimOn = trim && youtube;
  const ready = (source === "link" ? url.trim().length > 0 : files.length > 0) && !(trimOn && trimProblem);

  // The trim needs ffmpeg: say so before the long job starts when this
  // computer has none and the local server cannot get it.
  useEffect(() => {
    if (!trimOn) return;
    let alive = true;
    void lectureStatus().then((s) => {
      if (!alive) return;
      setTrimProblem(s === null ? NO_LOCAL_SERVER_MESSAGE : s.ffmpeg || s.canDownload ? null : s.message || "Trimming a video needs ffmpeg on this computer.");
    });
    return () => {
      alive = false;
    };
  }, [trimOn]);
  const canTranscribe = !engine || supportsTask(engine, "transcription");

  async function addFiles(added: File[]) {
    const check = source === "audio" ? (f: File) => audioBlobProblem(f, f.name) : documentFileProblem;
    const checked = await Promise.all(added.map(async (file) => ({ file, problem: await check(file) })));
    const ok = checked.filter((c) => !c.problem).map((c) => c.file);
    setRefused(checked.flatMap((c) => (c.problem ? [c.problem] : [])));
    if (ok.length) setFiles((prev) => [...prev, ...ok]);
  }

  function submit() {
    if (!ready || busy) return;
    if (source === "link") {
      const u = url.trim();
      if (trimOn) onGenerate([{ kind: "youtube", url: u, trimGaps: true }]);
      else onGenerate([{ kind: isYoutube(u) ? "youtube" : "url", url: u }]);
    } else if (source === "document") {
      onGenerate(
        files.flatMap((f) => {
          const kind = documentKind(f.name);
          return kind ? [{ kind, file: f, filename: f.name }] : [];
        }),
      );
    } else {
      onGenerate(files.map((f) => ({ kind: "audio", file: f, filename: f.name })));
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
      onClick={busy ? undefined : onClose}
    >
      <div
        className="max-h-full w-[560px] max-w-[90vw] overflow-y-auto rounded-modal bg-card p-8 shadow-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-end">
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-ink-faint hover:bg-card-hover hover:text-ink"
            aria-label="Close"
          >
            <X className="size-5" />
          </button>
        </div>

        <div className="flex flex-col items-center gap-4 pb-6">
          <span className={`flex size-16 items-center justify-center rounded-2xl ${iconBg}`}>
            <Icon className="size-8 text-white" />
          </span>
          <h2 className="font-display text-2xl font-bold">Create note from source</h2>
        </div>

        {source === "link" && (
          <input
            autoFocus
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submit()}
            placeholder="Paste a website or YouTube link..."
            className="w-full rounded-xl border border-edge bg-panel px-4 py-3.5 text-sm outline-none placeholder:text-ink-faint focus:border-accent"
          />
        )}

        {source === "link" && (
          <>
            <label
              className={`mt-3 flex items-start gap-3 rounded-xl border border-edge bg-panel px-3.5 py-3 text-sm ${
                youtube ? "cursor-pointer" : "opacity-60"
              }`}
            >
              <input
                type="checkbox"
                checked={trimOn}
                disabled={!youtube || busy}
                onChange={(e) => setTrim(e.target.checked)}
                className="mt-0.5 size-4 shrink-0 accent-accent"
              />
              <span>
                <span className="block font-semibold text-ink">Trim the solve-time gaps</span>
                <span className="block text-xs text-ink-faint">
                  For YouTube lectures. NitroAI downloads the video and cuts the long stretches where the class
                  works alone. You get the shorter video and the notes. This takes a few minutes.
                </span>
              </span>
            </label>
            {trimOn && trimProblem && <Refused messages={[trimProblem]} />}
          </>
        )}

        {source === "document" && (
          <>
            <Dropzone
              label="Drag documents here, or click to upload (PDF, Word .docx, .txt, .md)"
              accept={DOCUMENT_ACCEPT}
              onAdd={(added) => void addFiles(added)}
              onRemove={(i) => setFiles((prev) => prev.filter((_, j) => j !== i))}
              files={files}
            />
            <Refused messages={refused} />
          </>
        )}

        {source === "audio" && (
          <>
            {!canTranscribe && (
              <div className="mb-3 flex items-start gap-2 rounded-xl border border-edge bg-panel px-3.5 py-3 text-xs text-ink-dim">
                <Info className="mt-0.5 size-3.5 shrink-0 text-accent" />
                <span>
                  {engine?.provider === "publik" ? (
                    <>
                      publik API isn't carrying audio transcription for this install
                      right now. Add your own OpenAI key in Settings for audio and
                      YouTube-without-captions.
                    </>
                  ) : (
                    <>
                      Local mode can't transcribe audio yet — there's no separate
                      "Whisper" setting to connect. Add an OpenAI key in Settings (or
                      switch to publik API) and NitroAI transcribes automatically.
                    </>
                  )}
                </span>
              </div>
            )}
            <Dropzone
              label="Drag an audio file here, or click to upload (MP3, WAV, M4A, etc.)"
              accept="audio/*,video/*"
              onAdd={(added) => void addFiles(added)}
              onRemove={(i) => setFiles((prev) => prev.filter((_, j) => j !== i))}
              files={files}
            />
            <Refused messages={refused} />
          </>
        )}

        <button
          onClick={submit}
          disabled={!ready || busy}
          className={`mt-6 w-full rounded-xl py-3.5 font-display font-bold transition ${
            ready && !busy
              ? "bg-accent text-white hover:bg-accent-hover"
              : "cursor-not-allowed bg-accent-softer text-ink-faint"
          }`}
        >
          {busy ? "Generating…" : "Generate Notes"}
        </button>
      </div>
    </div>
  );
}

/* Why a picked or dropped file was not added, in words, before any call. */
function Refused({ messages }: { messages: string[] }) {
  if (!messages.length) return null;
  return (
    <div
      role="alert"
      className="mt-3 flex items-start gap-2 rounded-xl border border-danger-ink/30 bg-danger-soft px-3.5 py-3 text-xs font-semibold text-danger-ink"
    >
      <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
      <span className="flex min-w-0 flex-col gap-1 break-words">
        {messages.map((m, i) => (
          <span key={i}>{m}</span>
        ))}
      </span>
    </div>
  );
}

function Dropzone({
  label,
  accept,
  files,
  onAdd,
  onRemove,
}: {
  label: string;
  accept: string;
  files: File[];
  onAdd: (added: File[]) => void;
  onRemove: (index: number) => void;
}) {
  const [drag, setDrag] = useState(false);

  return (
    <label
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        onAdd(Array.from(e.dataTransfer.files));
      }}
      className={`flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-8 text-sm ${
        drag ? "border-accent bg-accent-softer" : "border-edge bg-panel text-ink-faint"
      }`}
    >
      <input
        type="file"
        multiple
        accept={accept}
        className="hidden"
        onChange={(e) => {
          onAdd(Array.from(e.target.files ?? []));
          // The same file can be picked again after it was refused.
          e.target.value = "";
        }}
      />
      <span className="flex items-center gap-2">
        <Upload className="size-4" />
        {label}
      </span>
      {/* The name of each file, so the person can check the pick (blind test
          r2, problem 30: it said only "1 file selected"). */}
      {files.length > 0 && (
        <ul className="w-full max-w-sm space-y-1" aria-label="Selected files">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-lg bg-card px-3 py-1.5 font-semibold text-ink">
              <FileText className="size-4 shrink-0 text-ink-faint" />
              <span className="min-w-0 flex-1 break-all text-left">{f.name}</span>
              <button
                type="button"
                aria-label={`Remove ${f.name}`}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onRemove(i);
                }}
                className="shrink-0 rounded p-0.5 text-ink-faint hover:text-ink"
              >
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </label>
  );
}
