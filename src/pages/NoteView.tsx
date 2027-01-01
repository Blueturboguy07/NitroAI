import { useEffect, useRef, useState } from "react";
import BugButton from "../components/BugButton";
import { NavLink, useNavigate, useParams } from "react-router-dom";
import {
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Download,
  FileText,
  Layers,
  ListChecks,
  Loader2,
  Menu,
  MessageCircle,
  Mic,
  MoreVertical,
  Palette,
} from "lucide-react";
import { toggleTheme } from "../lib/theme";
import { useApp } from "../lib/app";
import BlockEditor from "../components/BlockEditor";
import Assistant from "../components/Assistant";
import FlashcardsView from "../components/FlashcardsView";
import QuizView from "../components/QuizView";
import PodcastPanel from "../components/PodcastPanel";
import LectureVideo from "../components/LectureVideo";
import ExplainerPanel from "../components/ExplainerPanel";
import {
  downloadText,
  exportDocxHtml,
  exportFileName,
  exportMarkdown,
  exportPdf,
  type PdfResult,
} from "../lib/export";
import { now } from "../lib/ids";
import type { Block, Note } from "../lib/types";

/* `word` shows under the icon (the icons alone had no labels); `label` is
   the full name for the tooltip and screen readers. */
const railViews = [
  { view: "editor", icon: FileText, label: "Editor", word: "Editor" },
  { view: "chat", icon: MessageCircle, label: "Chat", word: "Chat" },
  { view: "podcast", icon: Mic, label: "Podcast", word: "Podcast" },
  { view: "video", icon: Clapperboard, label: "Explainer video", word: "Video" },
  { view: "flashcards", icon: Layers, label: "Flashcards", word: "Flashcards" },
  { view: "quiz", icon: ListChecks, label: "Quiz", word: "Quiz" },
];

export default function NoteView() {
  const { id, view = "editor" } = useParams();
  const navigate = useNavigate();
  const { repo } = useApp();
  const [note, setNote] = useState<Note | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    if (!repo || !id) return;
    let alive = true;
    repo.getNote(id).then((n) => {
      if (!alive) return;
      if (!n) {
        setMissing(true);
        return;
      }
      n.lastOpenedAt = now();
      repo.putNote(n);
      setNote(n);
    });
    return () => {
      alive = false;
    };
  }, [repo, id]);

  useEffect(() => {
    if (missing) navigate("/", { replace: true });
  }, [missing, navigate]);

  return (
    <div className="flex h-full bg-bg">
      {/* A small window or a large zoom: the tools scroll, so that Quiz and Theme stay in reach. */}
      <aside className="flex w-20 shrink-0 flex-col items-center overflow-x-hidden overflow-y-auto border-r border-edge bg-panel py-4 [scrollbar-width:thin]">
        <button
          onClick={() => navigate("/")}
          className="rounded-lg p-2 text-ink-dim hover:bg-card-hover hover:text-ink"
          aria-label="Back to dashboard"
        >
          <Menu className="size-5" />
        </button>
        <nav aria-label="Note tools" className="mt-6 flex flex-col gap-1.5">
          {railViews.map(({ view: v, icon: Icon, label, word }) => (
            <NavLink
              key={v}
              to={`/notes/${id}/${v}`}
              title={label}
              aria-label={label}
              className={({ isActive }) =>
                `flex w-[72px] flex-col items-center gap-0.5 rounded-xl px-1 py-1.5 ${
                  isActive
                    ? "bg-card text-ink shadow-soft"
                    : "text-ink-dim hover:bg-card-hover hover:text-ink"
                }`
              }
            >
              <Icon className="size-5" />
              <span className="text-[11px] font-semibold leading-tight">{word}</span>
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto flex flex-col items-center gap-3">
          <button
            onClick={() => toggleTheme()}
            className="rounded-xl p-2.5 text-ink-dim hover:bg-card-hover hover:text-ink"
            aria-label="Toggle theme"
          >
            <Palette className="size-5" />
          </button>
          <div className="flex size-8 items-center justify-center rounded-full bg-accent-soft font-display text-xs font-bold text-accent">
            N
          </div>
        </div>
      </aside>

      <main className="min-w-0 flex-1 overflow-y-auto">
        {/* The editor has the button in its header. */}
        {(!note || view !== "editor") && <BugButton floating />}
        {!note ? (
          <div className="flex h-full items-center justify-center gap-2.5 text-ink-faint">
            <Loader2 className="size-5 animate-spin text-accent" />
            <span>Loading…</span>
          </div>
        ) : view === "editor" ? (
          <EditorView key={note.id} note={note} onNote={setNote} />
        ) : view === "chat" ? (
          <Assistant note={note} variant="hero" />
        ) : view === "podcast" ? (
          <PodcastPanel note={note} />
        ) : view === "video" ? (
          <ExplainerPanel note={note} onNote={setNote} />
        ) : view === "flashcards" ? (
          <FlashcardsView note={note} />
        ) : view === "quiz" ? (
          <QuizView note={note} />
        ) : null}
      </main>
    </div>
  );
}

function EditorView({
  note,
  onNote,
}: {
  note: Note;
  onNote: (n: Note) => void;
}) {
  const { repo } = useApp();
  const [panelOpen, setPanelOpen] = useState(true);
  const [title, setTitle] = useState(note.title);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<Note | null>(null);
  const noteRef = useRef<Note>(note);
  const repoRef = useRef(repo);
  noteRef.current = note;
  repoRef.current = repo;

  function flush() {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const pending = pendingRef.current;
    if (!pending) return;
    pendingRef.current = null;
    void repoRef.current?.putNote(pending);
  }

  function persist(patch: Partial<Note>, immediate = false) {
    const next = { ...noteRef.current, ...patch, updatedAt: now() };
    noteRef.current = next;
    pendingRef.current = next;
    onNote(next);
    if (immediate) {
      flush();
      return;
    }
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(flush, 400);
  }

  /* Flush any debounced edit before the editor unmounts or the window closes. */
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("beforeunload", flush);
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("beforeunload", flush);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHide);
      flush();
    };
  }, []);

  function onBlocks(blocks: Block[]) {
    persist({ blocks });
  }

  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between px-6 py-4">
          <input
            dir="auto"
            value={title}
            onChange={(e) => {
              const val = e.target.value;
              setTitle(val);
              persist({ title: val.trim() || "Untitled Document" });
            }}
            onBlur={() => {
              const clean = title.trim() || "Untitled Document";
              setTitle(clean);
              if (clean !== noteRef.current.title) persist({ title: clean }, true);
              else flush();
            }}
            className="min-w-0 flex-1 bg-transparent font-display text-xl font-bold outline-none"
          />
          <div className="flex items-center gap-2">
            {/* The "Version history" button had no action: NitroAI keeps no
                versions of a note, so the button is gone (round 9). */}
            <ExportMenu note={{ ...note, title }} />
            {!panelOpen && (
              <button
                onClick={() => setPanelOpen(true)}
                className="rounded-xl bg-accent-soft px-4 py-1.5 font-display text-sm font-bold text-ink hover:opacity-90"
              >
                Assistant
              </button>
            )}
            {!panelOpen && <BugButton />}
          </div>
        </div>
        {/* "Trim the solve-time gaps": the shorter video, above its notes. */}
        <LectureVideo note={note} />
        <div className="mx-6 mb-6 flex-1 overflow-y-auto rounded-card border border-edge bg-card p-8 shadow-soft">
          <BlockEditor key={note.id} blocks={note.blocks} onChange={onBlocks} />
        </div>
      </div>

      {panelOpen ? (
        <div className="my-6 mr-6 flex w-[420px] shrink-0 flex-col rounded-card border border-edge bg-card shadow-soft">
          <div className="flex items-center justify-between p-3">
            <span className="pl-1 font-display text-sm font-bold text-ink-dim">Assistant</span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setPanelOpen(false)}
                className="rounded-xl bg-accent-soft p-2 text-ink hover:opacity-90"
                aria-label="Collapse assistant"
              >
                <ChevronRight className="size-4" />
              </button>
              <BugButton />
            </div>
          </div>
          <div className="min-h-0 flex-1">
            <Assistant note={note} variant="panel" />
          </div>
        </div>
      ) : (
        <button
          onClick={() => setPanelOpen(true)}
          className="m-6 h-fit rounded-xl bg-accent-soft p-2 text-ink hover:opacity-90"
          aria-label="Open assistant"
        >
          <ChevronLeft className="size-4" />
        </button>
      )}
    </div>
  );
}

function ExportMenu({ note }: { note: Note }) {
  const [open, setOpen] = useState(false);
  /* What "Export PDF" did in the desktop app: the file it saved, or why not. */
  const [notice, setNotice] = useState<{ text: string; title?: string } | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 8000);
    return () => clearTimeout(timer);
  }, [notice]);

  async function savePdf() {
    setNotice(null);
    const r: PdfResult = await exportPdf(note);
    if (r.ok && r.path) setNotice({ text: `Saved ${r.path.split(/[\\/]/).pop()}`, title: r.path });
    else if (!r.ok && !r.canceled) {
      const text = r.error ?? "NitroAI could not save the PDF. Please try again.";
      globalThis.PublikReport?.note(text);
      setNotice({ text });
    }
  }

  const items: [string, () => void][] = [
    ["Export Markdown", () => downloadText(exportFileName(note.title, "md"), exportMarkdown(note), "text/markdown")],
    ["Export PDF", () => void savePdf()],
    ["Export Word", () => downloadText(exportFileName(note.title, "doc"), exportDocxHtml(note), "application/msword")],
  ];
  return (
    <div className="relative flex items-center gap-2">
      {notice && (
        <span role="status" title={notice.title} className="max-w-64 truncate text-xs font-semibold text-ink-dim">
          {notice.text}
        </span>
      )}
      <button
        onClick={() => setOpen((o) => !o)}
        className="rounded-lg p-2 text-ink-dim hover:bg-card-hover hover:text-ink"
        aria-label="More"
      >
        <MoreVertical className="size-4.5" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full z-20 mt-1 w-44 rounded-xl border border-edge bg-card p-1 shadow-modal">
            {items.map(([label, fn]) => (
              <button
                key={label}
                onClick={() => {
                  fn();
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-card-hover"
              >
                <Download className="size-3.5 text-ink-dim" />
                {label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
