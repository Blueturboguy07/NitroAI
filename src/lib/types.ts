/* NitroAI domain model — shared contract for db, engine, generation, and UI.
   Everything persisted lives here. IDs are uuid strings. Timestamps are epoch ms. */

export type ID = string;

export type SourceKind =
  | "blank"
  | "text"
  | "pdf"
  | "docx"
  | "audio"
  | "youtube"
  | "url";

/* "publik" = the metered publik API, provisioned by the app itself;
   "cloud" = the user's own key, unchanged. */
export type EngineMode = "local" | "cloud" | "publik";
export type Provider = "openai" | "anthropic" | "publik";

/* ---- Notes & content ---------------------------------------------------- */

/* A note is one study document. Its body is an ordered list of blocks
   (our editor model, serializable to/from Markdown). */
export interface Note {
  id: ID;
  title: string;
  sourceKind: SourceKind;
  /* Raw normalized source text (transcript / extracted document text). Used as
     grounding context for chat, flashcards, quiz, and podcast generation. */
  sourceText: string;
  /* Optional origin metadata (url, filename, duration). */
  sourceMeta?: Record<string, string | number | undefined>;
  blocks: Block[];
  /* The note's explainer video, when one was made (lib/explainer). */
  explainer?: Explainer;
  folderId?: ID;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number;
}

export type BlockType =
  | "heading1"
  | "heading2"
  | "heading3"
  | "paragraph"
  | "bullet"
  | "numbered"
  | "todo"
  | "quote"
  | "callout"
  | "code"
  | "math"
  | "divider"
  | "table";

export interface Block {
  id: ID;
  type: BlockType;
  /* Inline markdown text for text blocks; language for code; latex for math. */
  text: string;
  checked?: boolean; // todo
  emoji?: string; // callout / heading marker
  language?: string; // code
  rows?: string[][]; // table
}

export interface Folder {
  id: ID;
  name: string;
  createdAt: number;
}

/* ---- Study tools -------------------------------------------------------- */

export interface Flashcard {
  id: ID;
  noteId: ID;
  front: string;
  back: string;
  topic: string;
  /* FSRS scheduling state. */
  due: number; // epoch ms when next due
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  lastReview?: number;
  state: "new" | "learning" | "review" | "relearning";
}

export type QuizType = "mcq" | "true_false" | "fill_blank";

export interface QuizQuestion {
  id: ID;
  noteId: ID;
  type: QuizType;
  topic: string;
  difficulty: "basic" | "intermediate" | "exam";
  question: string;
  options: string[]; // mcq / true_false
  correctIndex: number; // index into options; for fill_blank, 0 and options[0] is the answer
  explanation: string;
  /* The place in the quiz as made (0-based). The store returns rows in key
     order, so the view sorts by this (blind test r2, problem 13). Old quizzes
     have none. */
  order?: number;
}

export interface QuizAttempt {
  id: ID;
  noteId: ID;
  questionId: ID;
  topic: string;
  correct: boolean;
  at: number;
  /* What the person chose (option index) or typed (fill_blank), so the marks
     come back after a restart (blind test r2, problem 13). */
  chosen?: number | string;
}

/* ---- Podcast ------------------------------------------------------------ */

export interface PodcastLine {
  speaker: "host" | "guest";
  /* Display text (original). */
  text: string;
  /* Pronunciation-normalized text actually sent to TTS. */
  spoken: string;
}

export interface Podcast {
  id: ID;
  noteId: ID;
  length: "short" | "medium" | "long";
  script: PodcastLine[];
  /* Object URL / data URL / file path of rendered audio, when available. */
  audioUrl?: string;
  createdAt: number;
}

/* ---- Explainer video ---------------------------------------------------- */

export interface ExplainerSlide {
  title: string;
  /* 2 to 4 short points shown on the slide. */
  bullets: string[];
  /* What the voice says while the slide shows. */
  narration: string;
}

export interface Explainer {
  slides: ExplainerSlide[];
  /* The rendered video on the local server (GET /api/lecture/video?id=). */
  videoId?: string;
  seconds?: number;
  createdAt: number;
}

/* ---- Chat --------------------------------------------------------------- */

export interface ChatTurn {
  id: ID;
  noteId: ID;
  role: "user" | "assistant";
  content: string;
  at: number;
}

/* ---- Job pipeline ------------------------------------------------------- */

export type JobStage =
  | "ingest"
  | "transcribe"
  | "notes"
  | "title"
  | "flashcards"
  | "quiz"
  | "podcast";

export type JobStatus = "queued" | "running" | "done" | "error";

export interface JobFile {
  name: string;
  status: JobStatus;
  error?: string;
}

export interface Job {
  id: ID;
  noteId?: ID;
  label: string;
  stage: JobStage;
  status: JobStatus;
  progress: number; // 0..1
  message: string;
  files?: JobFile[]; // per-file status for multi-upload
  error?: string;
  createdAt: number;
  updatedAt: number;
}

/* ---- Engine preferences ------------------------------------------------- */

export interface EnginePrefs {
  /* null until the user makes an explicit choice at onboarding — NO default. */
  mode: EngineMode | null;
  onboarded: boolean;
  /* Per-mode model selection; empty string = provider/engine default. */
  cloudModel?: string;
  localModel?: string;
  /* "auto" (the language of the document) or a name from lib/language.ts. */
  language: string;
  /* True once a person picked the language in Settings. */
  languageChosen?: boolean;
  /* The publik API disclosure_version the user accepted; 0 = never shown. */
  publikDisclosureAck?: number;
  /* "Keep my library in my publik account" (lib/libraryBackup.ts). Off until
     the person turns it on; used only while mode is "publik". */
  libraryBackup?: boolean;
}
