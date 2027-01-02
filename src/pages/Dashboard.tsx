import { useEffect, useRef, useState } from "react";
import { searchHintFor } from "../lib/platform";
import { useNavigate } from "react-router-dom";
import {
  ChevronRight,
  FileAudio,
  FilePlus2,
  FileText,
  Folder as FolderIcon,
  FolderPlus,
  History,
  Link2,
  Loader2,
  MoreVertical,
  Play,
  Search,
  Trash2,
  X,
} from "lucide-react";
import CreateNoteModal, { type NoteSource } from "../components/CreateNoteModal";
import { useApp } from "../lib/app";
import type { IngestInput } from "../lib/ingest";
import { createNoteFromSources } from "../lib/generation/pipeline";
import { describeError, type ShownError } from "../lib/publik";
import BugButton from "../components/BugButton";
import { ErrorNotice } from "../components/PublikNotice";
import { Elapsed, LocalSlowNote } from "../components/WaitTime";
import { exportMarkdown, downloadText } from "../lib/export";
import { discardLecture, lectureOf } from "../lib/ingest/lecture";
import { uuid, now } from "../lib/ids";
import type { Folder, Job, Note, SourceKind } from "../lib/types";
import {
  backupCopy,
  fetchBackupInfo,
  formatWhen,
  getBackupState,
  patchBackupState,
  restoreLibrary,
  restoreSentence,
  type BackupInfo,
} from "../lib/libraryBackup";

const creationCards: {
  source: NoteSource | "blank";
  title: string;
  subtitle: string;
  icon: typeof FilePlus2;
}[] = [
  { source: "blank", title: "Blank document", subtitle: "Start from scratch", icon: FilePlus2 },
  { source: "audio", title: "Upload audio", subtitle: "Transcribe an audio file", icon: FileAudio },
  { source: "document", title: "Document upload", subtitle: "PDF, Word (.docx), .txt or .md", icon: FileText },
  { source: "link", title: "Website link", subtitle: "YouTube or website link", icon: Link2 },
];

function sourceIcon(kind: SourceKind) {
  if (kind === "youtube") return { Icon: Play, color: "text-red-500 bg-red-500/10" };
  if (kind === "audio") return { Icon: FileAudio, color: "text-accent bg-accent-softer" };
  if (kind === "pdf" || kind === "docx") return { Icon: FileText, color: "text-accent bg-accent-softer" };
  if (kind === "url") return { Icon: Link2, color: "text-accent bg-accent-softer" };
  return { Icon: FileText, color: "text-accent bg-accent-softer" };
}

function relTime(ms: number): string {
  const s = Math.floor((Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} minute${m > 1 ? "s" : ""} ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} hour${h > 1 ? "s" : ""} ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d} day${d > 1 ? "s" : ""} ago`;
  const mo = Math.floor(d / 30);
  if (mo < 12) return `${mo} month${mo > 1 ? "s" : ""} ago`;
  return `${Math.floor(mo / 12)} year${mo >= 24 ? "s" : ""} ago`;
}

export default function Dashboard() {
  const navigate = useNavigate();
  const { repo, engine, prefs, version, bump } = useApp();
  const [tab, setTab] = useState<"mine" | "shared">("mine");
  const [modal, setModal] = useState<NoteSource | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [activeFolder, setActiveFolder] = useState<string | null>(null); // null = All notes
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [job, setJob] = useState<Job | null>(null);
  const [err, setErr] = useState<ShownError | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  /* Stops a running video trim (the only job long enough to need it). */
  const [stopJob, setStopJob] = useState<(() => void) | null>(null);
  /* The reinstall / second-computer path: no notes here, and a backup in the
     person's publik account. Works with the backup setting off. */
  const [loaded, setLoaded] = useState(false);
  const [offer, setOffer] = useState<BackupInfo | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [restoreNote, setRestoreNote] = useState<{ text: string; bad: boolean } | null>(null);
  const askedBackup = useRef(false);

  useEffect(() => {
    repo?.listNotes().then((n) => {
      setNotes(n);
      setLoaded(true);
    });
    repo?.listFolders().then(setFolders);
  }, [repo, version]);

  useEffect(() => {
    if (!loaded || askedBackup.current) return;
    askedBackup.current = true; // one question per visit of the dashboard
    if (notes.length > 0) return;
    let alive = true;
    void fetchBackupInfo().then((info) => {
      if (alive && info?.exists && info.id !== getBackupState().dismissedRestoreId) setOffer(info);
    });
    return () => {
      alive = false;
    };
  }, [loaded, notes.length]);

  async function restoreFromAccount() {
    if (!repo || restoring) return;
    setRestoring(true);
    setRestoreNote(null);
    const r = await restoreLibrary(repo.store);
    setRestoring(false);
    if (!r.ok) return setRestoreNote({ text: r.message, bad: true });
    setOffer(null);
    setRestoreNote({ text: restoreSentence(r.result), bad: false });
    bump();
  }

  async function createFolder(name: string) {
    if (!repo) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    const folder: Folder = { id: uuid(), name: trimmed, createdAt: now() };
    await repo.putFolder(folder);
    bump();
    setFolderModalOpen(false);
  }

  async function removeFolder(id: string) {
    if (!repo) return;
    await repo.deleteFolder(id);
    if (activeFolder === id) setActiveFolder(null);
    bump();
  }

  async function moveNote(note: Note, folderId: string | undefined) {
    if (!repo) return;
    await repo.putNote({ ...note, folderId, updatedAt: now() });
    bump();
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function createBlank() {
    if (!repo) return;
    const note: Note = {
      id: uuid(),
      title: "Untitled Document",
      sourceKind: "blank",
      sourceText: "",
      blocks: [],
      createdAt: now(),
      updatedAt: now(),
      lastOpenedAt: now(),
    };
    await repo.putNote(note);
    bump();
    navigate(`/notes/${note.id}/editor`);
  }

  async function handleGenerate(inputs: IngestInput[]) {
    if (!repo) return;
    if (!engine) {
      setModal(null);
      setErr({ message: "Set up your engine in Settings first (pick publik API, Local, or add a key).", action: null });
      return;
    }
    setErr(null);
    const stop = new AbortController();
    if (inputs.some((i) => i.trimGaps)) setStopJob(() => () => stop.abort());
    try {
      const id = await createNoteFromSources({
        repo,
        engine,
        inputs,
        language: prefs.language,
        onProgress: setJob,
        signal: stop.signal,
      });
      setModal(null);
      setJob(null);
      bump();
      navigate(`/notes/${id}/editor`);
    } catch (e) {
      setJob(null);
      setModal(null);
      // The user stopped it: no error to show.
      if (!stop.signal.aborted) setErr(describeError(e, "Generation failed."));
    } finally {
      setStopJob(null);
    }
  }

  const filtered = notes.filter(
    (n) =>
      n.title.toLowerCase().includes(query.toLowerCase()) &&
      (activeFolder === null || n.folderId === activeFolder),
  );
  const today = filtered.filter((n) => Date.now() - n.lastOpenedAt < 86400000);
  const earlier = filtered.filter((n) => Date.now() - n.lastOpenedAt >= 86400000);

  return (
    <div className="px-10 py-8">
      <div className="flex flex-wrap items-start justify-between gap-y-4">
        <div>
          <h1 className="text-4xl font-bold tracking-tight">Dashboard</h1>
          <p className="mt-1 text-lg text-ink-faint">Create new notes</p>
        </div>
        <div className="flex min-w-0 items-center gap-2">
          <label className="flex w-72 min-w-0 items-center gap-2 rounded-xl border border-edge bg-card px-3 py-2 text-ink-faint shadow-soft">
            <Search className="size-4" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchHintFor()}
              className="w-full bg-transparent text-sm outline-none placeholder:text-ink-faint"
            />
          </label>
          <BugButton />
        </div>
      </div>

      <div className="mt-6 grid grid-cols-2 gap-4 max-[800px]:grid-cols-1 xl:grid-cols-4">
        {creationCards.map(({ source, title, subtitle, icon: Icon }) => (
          <button
            key={title}
            onClick={() => {
              // A new action starts clean: the error of an earlier try goes.
              setErr(null);
              if (source === "blank") void createBlank();
              else setModal(source);
            }}
            className="group flex items-center gap-4 rounded-card border border-edge bg-card p-4 text-left shadow-soft transition hover:bg-card-hover"
          >
            <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-accent-softer">
              <Icon className="size-5 text-accent" />
            </span>
            <span className="min-w-0 flex-1">
              {/* Two lines, not one: at the default window size one line
                  cut the titles ("Blank doc...", "Document..."). */}
              <span className="line-clamp-2 font-display font-bold">{title}</span>
              <span className="line-clamp-2 text-sm text-ink-faint">{subtitle}</span>
            </span>
            <ChevronRight className="size-5 shrink-0 text-ink-faint transition group-hover:translate-x-0.5" />
          </button>
        ))}
      </div>

      {err && (
        <div className="mt-4">
          <ErrorNotice err={err} />
        </div>
      )}

      {offer && notes.length === 0 && (
        <div
          role="region"
          aria-label="Restore your library"
          className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-card border-2 border-accent bg-card p-4 shadow-soft"
        >
          <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-accent-softer">
            <History className="size-5 text-accent" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-display font-bold">
              Your library is saved in your publik account
              {offer.created_at && formatWhen(Date.parse(offer.created_at)) ? ` (${formatWhen(Date.parse(offer.created_at))})` : ""}. Restore it?
            </p>
            <p className="text-sm text-ink-faint">{backupCopy.restoreHint} You can also restore later in Settings.</p>
            {restoreNote?.bad && (
              <p role="alert" className="mt-1 text-xs font-semibold text-danger-ink">
                {restoreNote.text}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={restoreFromAccount}
            disabled={restoring}
            className="inline-flex items-center gap-2 rounded-xl bg-accent px-4 py-2 text-sm font-bold text-white hover:bg-accent-hover disabled:opacity-60"
          >
            {restoring && <Loader2 className="size-4 animate-spin" />}
            {restoring ? backupCopy.restoring : "Restore"}
          </button>
          <button
            type="button"
            onClick={() => {
              if (offer.id) patchBackupState({ dismissedRestoreId: offer.id });
              setOffer(null);
            }}
            disabled={restoring}
            className="rounded-xl border border-edge bg-panel px-4 py-2 text-sm font-semibold shadow-soft hover:bg-card-hover disabled:opacity-60"
          >
            Not now
          </button>
        </div>
      )}
      {!offer && restoreNote && !restoreNote.bad && (
        <p role="status" className="mt-4 text-sm font-semibold text-ink-dim">
          {restoreNote.text}
        </p>
      )}

      <div className="mt-8 flex flex-wrap items-center justify-between gap-y-3">
        <div className="flex rounded-full border border-edge bg-panel p-1">
          {(
            [
              ["mine", "My Notes"],
              ["shared", "Shared with Me"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`rounded-full px-4 py-1.5 text-sm font-semibold ${
                tab === key ? "bg-card text-ink shadow-soft" : "text-ink-faint hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          onClick={() => setFolderModalOpen(true)}
          className="flex items-center gap-2 rounded-xl border border-edge bg-card px-4 py-2 text-sm font-semibold shadow-soft hover:bg-card-hover"
        >
          <FolderPlus className="size-4" />
          New Folder
        </button>
      </div>

      {folders.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            onClick={() => setActiveFolder(null)}
            className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
              activeFolder === null
                ? "bg-accent text-white"
                : "bg-panel text-ink-faint hover:text-ink"
            }`}
          >
            All notes
          </button>
          {folders.map((f) => (
            <span key={f.id} className="group/chip relative inline-flex">
              <button
                onClick={() => setActiveFolder(f.id)}
                className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                  activeFolder === f.id
                    ? "bg-accent text-white"
                    : "bg-panel text-ink-faint hover:text-ink"
                }`}
              >
                <FolderIcon className="size-3" />
                {f.name}
              </button>
              <button
                onClick={() => removeFolder(f.id)}
                aria-label={`Delete folder ${f.name}`}
                className="absolute -right-1.5 -top-1.5 hidden size-4 items-center justify-center rounded-full bg-danger-soft text-danger-ink group-hover/chip:flex"
              >
                <X className="size-2.5" />
              </button>
            </span>
          ))}
        </div>
      )}

      {tab === "shared" ? (
        <Empty
          title="Nothing shared with you yet"
          sub="Notes classmates share with you will appear here."
        />
      ) : filtered.length === 0 ? (
        <Empty
          title={query ? "No matching notes" : activeFolder ? "No notes in this folder" : "No notes yet"}
          sub={
            query
              ? "Try a different search."
              : activeFolder
                ? "Move a note here from its ⋯ menu."
                : "Create your first note from a recording, document, or link above."
          }
        />
      ) : (
        <div className="mt-6 space-y-6">
          {today.length > 0 && (
            <Group
              label="Today"
              notes={today}
              folders={folders}
              repo={repo}
              bump={bump}
              navigate={navigate}
              onMove={moveNote}
            />
          )}
          {earlier.length > 0 && (
            <Group
              label="Earlier"
              notes={earlier}
              folders={folders}
              repo={repo}
              bump={bump}
              navigate={navigate}
              onMove={moveNote}
            />
          )}
        </div>
      )}

      {modal && (
        <CreateNoteModal
          source={modal}
          busy={!!job}
          engine={engine}
          onGenerate={handleGenerate}
          onClose={() => setModal(null)}
        />
      )}
      {job && <JobOverlay job={job} local={prefs.mode === "local"} onStop={job.stage === "ingest" ? stopJob : null} />}
      {folderModalOpen && (
        <NewFolderModal onCreate={createFolder} onClose={() => setFolderModalOpen(false)} />
      )}
    </div>
  );
}

function Group({
  label,
  notes,
  folders,
  repo,
  bump,
  navigate,
  onMove,
}: {
  label: string;
  notes: Note[];
  folders: Folder[];
  repo: ReturnType<typeof useApp>["repo"];
  bump: () => void;
  navigate: ReturnType<typeof useNavigate>;
  onMove: (note: Note, folderId: string | undefined) => void;
}) {
  return (
    <div>
      <p className="mb-2 text-sm font-semibold text-ink-faint">{label}</p>
      <div className="space-y-3">
        {notes.map((n) => {
          const { Icon, color } = sourceIcon(n.sourceKind);
          return (
            <div
              key={n.id}
              onClick={() => navigate(`/notes/${n.id}/editor`)}
              className="group flex cursor-pointer items-center gap-4 rounded-card border border-edge bg-card p-4 shadow-soft transition hover:bg-card-hover"
            >
              <span className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${color}`}>
                <Icon className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-display font-bold">{n.title}</p>
                <p className="text-sm text-ink-faint">Last opened {relTime(n.lastOpenedAt)}</p>
              </div>
              <RowMenu
                note={n}
                folders={folders}
                onExport={() =>
                  downloadText(`${n.title}.md`, exportMarkdown(n), "text/markdown")
                }
                onDelete={async () => {
                  // A trimmed lecture video goes with its note.
                  const lecture = lectureOf(n);
                  if (lecture) void discardLecture(lecture.id);
                  if (n.explainer?.videoId) void discardLecture(n.explainer.videoId);
                  await repo?.deleteNote(n.id);
                  bump();
                }}
                onMove={(folderId) => onMove(n, folderId)}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

function RowMenu({
  note,
  folders,
  onExport,
  onDelete,
  onMove,
}: {
  note: Note;
  folders: Folder[];
  onExport: () => void;
  onDelete: () => void;
  onMove: (folderId: string | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative" onClick={(e) => e.stopPropagation()}>
      <button
        onClick={() => setOpen((o) => !o)}
        className="rounded-lg p-2 text-ink-faint opacity-0 transition hover:bg-card-hover hover:text-ink group-hover:opacity-100"
        aria-label="More"
      >
        <MoreVertical className="size-4.5" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute right-0 z-20 mt-1 w-48 rounded-xl border border-edge bg-card p-1 shadow-modal">
            <button
              onClick={() => {
                onExport();
                setOpen(false);
              }}
              className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-card-hover"
            >
              Export Markdown
            </button>
            {folders.length > 0 && (
              <>
                <div className="my-1 border-t border-edge" />
                <p className="px-3 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-wide text-ink-faint">
                  Move to folder
                </p>
                {folders.map((f) => (
                  <button
                    key={f.id}
                    onClick={() => {
                      onMove(f.id);
                      setOpen(false);
                    }}
                    className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-card-hover ${
                      note.folderId === f.id ? "font-semibold text-accent" : ""
                    }`}
                  >
                    <FolderIcon className="size-3.5" />
                    <span className="truncate">{f.name}</span>
                  </button>
                ))}
                {note.folderId && (
                  <button
                    onClick={() => {
                      onMove(undefined);
                      setOpen(false);
                    }}
                    className="w-full rounded-lg px-3 py-2 text-left text-sm text-ink-faint hover:bg-card-hover"
                  >
                    Remove from folder
                  </button>
                )}
              </>
            )}
            <div className="my-1 border-t border-edge" />
            <button
              onClick={() => {
                onDelete();
                setOpen(false);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-danger-ink hover:bg-danger-soft"
            >
              <Trash2 className="size-3.5" /> Delete
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function NewFolderModal({
  onCreate,
  onClose,
}: {
  onCreate: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
      onClick={onClose}
    >
      <div
        className="max-h-full w-[400px] max-w-[90vw] overflow-y-auto rounded-modal bg-card p-6 shadow-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">New folder</h2>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-ink-faint hover:bg-card-hover hover:text-ink"
            aria-label="Close"
          >
            <X className="size-5" />
          </button>
        </div>
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && onCreate(name)}
          placeholder="Folder name"
          className="mt-4 w-full rounded-xl border border-edge bg-panel px-4 py-3 text-sm outline-none placeholder:text-ink-faint focus:border-accent"
        />
        <button
          onClick={() => onCreate(name)}
          disabled={!name.trim()}
          className={`mt-4 w-full rounded-xl py-3 font-display font-bold transition ${
            name.trim()
              ? "bg-accent text-white hover:bg-accent-hover"
              : "cursor-not-allowed bg-accent-softer text-ink-faint"
          }`}
        >
          Create folder
        </button>
      </div>
    </div>
  );
}

function Empty({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="mt-10 flex flex-col items-center gap-1 py-16 text-center">
      <p className="font-display text-lg font-semibold text-ink-dim">{title}</p>
      <p className="text-sm text-ink-faint">{sub}</p>
    </div>
  );
}

export function JobOverlay({ job, local = false, onStop }: { job: Job; local?: boolean; onStop?: (() => void) | null }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="max-h-full w-[440px] max-w-[90vw] overflow-y-auto rounded-modal bg-card p-8 shadow-modal">
        {/* A spinner, deliberately: long steps (YouTube pulls, big PDFs)
            can't report granular progress, and a stalled bar reads as frozen.
            The time that has passed shows that the job still runs. */}
        <div className="flex items-center gap-3">
          <Loader2 className="size-6 shrink-0 animate-spin text-accent" />
          <h2 className="font-display text-xl font-bold">
            {job.message} <Elapsed since={job.createdAt} />
          </h2>
        </div>
        {local && <LocalSlowNote className="mt-2 pl-9" />}
        {job.files && job.files.length > 1 && (
          <ul className="mt-4 space-y-1.5">
            {job.files.map((f, i) => (
              <li key={i} className="flex items-center justify-between text-sm">
                <span className="truncate text-ink-dim">{f.name}</span>
                <span
                  className={
                    f.status === "done"
                      ? "text-green-600"
                      : f.status === "error"
                        ? "text-danger-ink"
                        : "text-ink-faint"
                  }
                >
                  {f.status === "done"
                    ? "✓"
                    : f.status === "error"
                      ? f.error || "failed"
                      : f.status === "running"
                        ? "…"
                        : "queued"}
                </span>
              </li>
            ))}
          </ul>
        )}
        {onStop && (
          <button
            onClick={onStop}
            className="mt-6 w-full rounded-xl border border-edge bg-panel py-2.5 text-sm font-semibold text-ink-dim hover:bg-card-hover hover:text-ink"
          >
            Stop
          </button>
        )}
      </div>
    </div>
  );
}
