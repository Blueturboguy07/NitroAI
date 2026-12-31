/* Source ingestion — turns any supported source kind into normalized text
   that note generation can use as grounding context. */

import type { SourceKind } from "../types";
import { ingestText, ingestTextFile, titleFromFilename } from "./text";
import { ingestUrl } from "./url";
import { ingestYoutube } from "./youtube";
import { ingestLectureTrim, type TrimHooks } from "./lecture";
import { ingestPdf } from "./pdf";
import { ingestDocx } from "./docx";
import { audioBlobProblem, checkDocument, documentKind, readSample, readUpload, refusedFileMessage, type DocumentKind } from "./fileTypes";

export interface IngestInput {
  kind: SourceKind;
  text?: string;
  url?: string;
  file?: File | Blob;
  filename?: string;
  /* YouTube only: "Trim the solve-time gaps". The local server also makes a
     shorter video with the long work-alone stretches cut out (lecture.ts). */
  trimGaps?: boolean;
}

export interface IngestResult {
  text: string;
  title?: string;
  meta?: Record<string, string | number | undefined>;
  /* True for sources (audio) whose text isn't known yet — the engine still
     needs to transcribe `audio` before notes can be generated. */
  needsTranscription?: boolean;
  audio?: Blob;
}

function nameOf(input: IngestInput): string | undefined {
  return input.filename ?? (typeof File !== "undefined" && input.file instanceof File ? input.file.name : undefined);
}

/* The shared check (fileTypes.checkDocument) for a PDF or Word upload: the
   bytes must be what the name says, before the reader library runs. */
async function assertDocument(file: File | Blob, name: string | undefined, kind: DocumentKind): Promise<void> {
  const { problem } = checkDocument(name, kind, file.size, await readUpload(name, readSample(file, kind)));
  if (problem !== null) throw new Error(problem);
}

/* Fill in title/filename from the upload's filename when the format-specific
   extractor couldn't derive one itself (e.g. a bare Blob with no .name). */
function withFilenameFallback(result: IngestResult, filename?: string): IngestResult {
  if (!filename) return result;
  const meta = { ...result.meta };
  if (meta.filename === undefined) meta.filename = filename;
  return {
    ...result,
    title: result.title ?? titleFromFilename(filename),
    meta,
  };
}

/* `hooks` (progress line, stop signal) are used by the one long step: the
   video trim. */
export async function ingest(input: IngestInput, hooks: TrimHooks = {}): Promise<IngestResult> {
  switch (input.kind) {
    case "blank":
      return { text: "" };

    case "text": {
      /* A .txt / .md upload arrives as kind "text" with the File, not the
         text. Only .txt and .md are read as text: any other named file (a
         .pptx, .xlsx, .zip …) is refused here, before any model call. */
      if (input.text === undefined && input.file) {
        const name = nameOf(input);
        if (name !== undefined && documentKind(name) !== "text") throw new Error(await refusedFileMessage(input.file, name));
        const result = await ingestTextFile(input.file, name);
        return withFilenameFallback(result, input.filename);
      }
      return ingestText(input.text ?? "");
    }

    case "url": {
      if (!input.url) throw new Error("A URL is required to ingest a web page.");
      return ingestUrl(input.url);
    }

    case "youtube": {
      if (!input.url) throw new Error("A YouTube URL is required.");
      if (input.trimGaps) return ingestLectureTrim(input.url, hooks);
      return ingestYoutube(input.url);
    }

    case "pdf": {
      if (!input.file) throw new Error("A PDF file is required.");
      await assertDocument(input.file, nameOf(input), "pdf");
      const result = await ingestPdf(input.file);
      return withFilenameFallback(result, input.filename);
    }

    case "docx": {
      if (!input.file) throw new Error("A DOCX file is required.");
      const name = nameOf(input);
      // .doc (Word 97–2003) is not a zip: the .docx reader failed with a raw JSZip error.
      if (name !== undefined && documentKind(name) !== "docx") throw new Error(await refusedFileMessage(input.file, name));
      await assertDocument(input.file, name, "docx");
      const result = await ingestDocx(input.file);
      return withFilenameFallback(result, input.filename);
    }

    case "audio": {
      const { file, filename } = input;
      // A PDF, Office file, image, archive or text dropped on the audio
      // window is refused here, before it is sent to be transcribed.
      if (file) {
        const problem = await audioBlobProblem(file, nameOf(input));
        if (problem) throw new Error(problem);
      }
      /* Transcription happens later via the engine — we just hand back the
         audio blob and mark the note as pending transcription. */
      return {
        text: "",
        needsTranscription: true,
        audio: file,
        meta: { filename },
      };
    }

    default: {
      const exhaustive: never = input.kind;
      throw new Error(`Unsupported source kind: ${String(exhaustive)}`);
    }
  }
}
