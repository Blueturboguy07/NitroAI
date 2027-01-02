import { useEffect, useState } from "react";
import BugButton from "../components/BugButton";
import {
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Download,
  KeyRound,
  Pencil,
  Settings as SettingsIcon,
} from "lucide-react";
import { useApp } from "../lib/app";
import {
  clearApiKey,
  cleanKey,
  detectProvider,
  keyProblem,
  loadApiKey,
  saveApiKey,
} from "../lib/engine/keys";
import { createEngine } from "../lib/engine";
import { localSetupStatus } from "../lib/localSetup";
import { fetchPublikStatus, getBalance, subscribeBalance } from "../lib/publik";
import { DISCLOSURE_VERSION, otherWays, settings as publikCopy } from "../lib/publikCopy";
import LocalSetupModal from "../components/LocalSetupModal";
import PublikSettings from "../components/PublikSettings";
import BackupSettings from "../components/BackupSettings";
import { backupCopy } from "../lib/libraryBackup";
import { exportMarkdown, downloadText } from "../lib/export";
import type { EngineMode } from "../lib/types";
import { dataFolderFor } from "../lib/platform";
import { LANGUAGES, SAME_LANGUAGE } from "../lib/language";

const DATA_FOLDER = dataFolderFor();

/* The embedding model is never chat-selectable, so it's filtered out of the
   "already downloaded" list below. */
const EMBED_MODEL = "nomic-embed-text";
const DEFAULT_CHAT_MODEL = "qwen2.5:3b";

/* A small curated set of known-good chat models to offer even when the user
   hasn't pulled anything yet. Picking one that isn't downloaded triggers the
   normal setup flow, scoped to just that model. */
const RECOMMENDED_MODELS: { id: string; label: string; note: string }[] = [
  { id: "qwen2.5:3b", label: "Qwen 2.5 3B", note: "Default · ~2 GB · fastest" },
  { id: "qwen2.5:7b", label: "Qwen 2.5 7B", note: "~4.7 GB · stronger reasoning" },
  { id: "llama3.1:8b", label: "Llama 3.1 8B", note: "~4.9 GB · reads longer notes" },
  { id: "phi4:14b", label: "Phi-4 14B", note: "~9 GB · best quality, needs a capable machine" },
];

export default function Settings() {
  const { prefs, savePrefs, repo, engine } = useApp();
  const [key, setKey] = useState("");
  // The linked publik account's handle (problem 42); PublikSettings loads the wallet.
  const [handle, setHandle] = useState(getBalance().handle);
  useEffect(() => subscribeBalance((b) => setHandle(b.handle)) as () => void, []);
  /* Whether this build can offer publik API at all (a token baked in at build
     time, an existing credential, or PUBLIK_API_KEY). Forks and dev builds
     without one never see the publik panel. */
  const [publikOffered, setPublikOffered] = useState(false);
  const [exportMsg, setExportMsg] = useState("");
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">(
    "idle",
  );
  const [msg, setMsg] = useState("");
  const [localSetup, setLocalSetup] = useState(false);
  /* Model tags Ollama already has pulled, from GET /api/local/status — lets
     the picker below offer real, already-downloaded models instead of only
     ever knowing about the hardcoded default. */
  const [localModels, setLocalModels] = useState<string[]>([]);
  /* Set while a picker choice needs a download before it can become active. */
  const [pendingModel, setPendingModel] = useState<string | null>(null);
  /* publik first: Local and "My own key" sit below publik API, closed. */
  const [othersOpen, setOthersOpen] = useState(false);
  const provider = detectProvider(cleanKey(key));
  const problem = keyProblem(key, publikOffered);
  const activeModel = prefs.localModel || DEFAULT_CHAT_MODEL;
  /* The library backup needs publik API as the engine in use: it is paid
     from the publik balance and kept in the publik account. */
  const backupOffered = publikOffered && prefs.mode === "publik";
  const backupOn = backupOffered && prefs.libraryBackup === true;

  useEffect(() => {
    loadApiKey().then(setKey);
    fetchPublikStatus().then((s) => setPublikOffered(s.available));
  }, []);

  function refreshLocalModels() {
    void localSetupStatus({ chatModel: prefs.localModel || undefined }).then((s) => {
      if (s) setLocalModels(s.models);
    });
  }

  // Show already-pulled models as soon as the page loads if local mode is
  // active, not only after the user re-toggles the Local/Cloud pill.
  useEffect(() => {
    if (prefs.mode === "local") refreshLocalModels();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.mode]);

  function setMode(mode: EngineMode) {
    // publik is switched on by its own panel (PublikSettings), which shows
    // the disclosure first when it was never accepted; never from here.
    if (mode === "publik") return;
    if (mode === "local") {
      // Switching to local provisions Ollama the same way onboarding does —
      // install/start/pull as needed — before the engine is used. Checked
      // against the model the user already chose/pulled before (if any), not
      // just the hardcoded default, so a returning user isn't asked to
      // download again every time they flip this toggle.
      void localSetupStatus({ chatModel: prefs.localModel || undefined }).then((s) => {
        const ready = s?.serving && s.hasChatModel && s.hasEmbedModel;
        if (s) setLocalModels(s.models);
        if (s && !ready) {
          setLocalSetup(true);
          return;
        }
        savePrefs({ ...prefs, mode });
      });
      return;
    }
    savePrefs({ ...prefs, mode });
  }

  /* Switch the active local model. If it is already on this computer, this is instant —
     no download, no setup modal, just a preference update (this is the "at
     least respect an existing pull" path). If it isn't pulled yet, run the
     normal setup flow scoped to just this model. */
  function chooseModel(id: string) {
    if (id === activeModel) return;
    const alreadyPulled = localModels.includes(id) || localModels.includes(`${id}:latest`);
    if (alreadyPulled) {
      savePrefs({ ...prefs, mode: "local", localModel: id });
      return;
    }
    setPendingModel(id);
    setLocalSetup(true);
  }

  async function saveKey() {
    if (problem) return; // the sentence under the field already says why
    setStatus("saving");
    setMsg("");
    try {
      const trimmed = cleanKey(key);
      const p = detectProvider(trimmed);
      if (!p) throw new Error("Key must start with sk- (OpenAI), sk-ant- (Anthropic) or pk_ (publik API).");
      await createEngine({ mode: "cloud", provider: p, apiKey: trimmed })
        .validate()
        .catch((e) => {
          /* A restricted key that may not list the models can still be good:
             the first start takes it too (openai.ts, validate). */
          if (!/insufficient permissions|missing scopes/i.test(String(e?.message))) throw e;
        });
      await saveApiKey(trimmed);
      savePrefs({ ...prefs, mode: "cloud" });
      setStatus("saved");
      setTimeout(() => setStatus("idle"), 2500);
    } catch (e) {
      setStatus("error");
      setMsg(e instanceof Error ? e.message : "Could not validate the key.");
    }
  }

  const cloudPanel = (
    <div className="mt-5">
      <label className="text-sm font-semibold text-ink-dim">API key</label>
      <div className="mt-1.5 flex items-center gap-2 rounded-xl border border-edge bg-panel px-3 py-2.5">
        <KeyRound className="size-4 text-ink-faint" />
        <input
          type="password"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="sk-… (OpenAI), sk-ant-… (Anthropic) or pk_… (publik API) — auto-detected"
          className="w-full bg-transparent text-sm outline-none placeholder:text-ink-faint"
        />
        {provider && (
          <span className="shrink-0 rounded-full bg-accent-softer px-2.5 py-1 text-xs font-bold text-accent">
            {provider === "anthropic" ? "Anthropic" : provider === "publik" ? "publik API" : "OpenAI"}
          </span>
        )}
      </div>
      {problem && <p className="mt-2 text-xs font-semibold text-danger-ink">{problem}</p>}
      <div className="mt-3 flex items-center gap-3">
        <button
          onClick={saveKey}
          disabled={status === "saving"}
          className="rounded-xl bg-accent px-4 py-2 text-sm font-bold text-white hover:bg-accent-hover disabled:opacity-60"
        >
          {status === "saving" ? "Validating…" : "Save & validate"}
        </button>
        {status === "saved" && (
          <span className="flex items-center gap-1 text-sm font-semibold text-green-600">
            <CheckCircle2 className="size-4" /> Saved
          </span>
        )}
        {key && (
          <button
            onClick={async () => {
              await clearApiKey();
              setKey("");
            }}
            className="text-sm font-semibold text-ink-faint hover:text-danger-ink"
          >
            Remove key
          </button>
        )}
      </div>
      {status === "error" && !problem && (
        <p className="mt-2 text-xs font-semibold text-danger-ink">{msg}</p>
      )}
      <p className="mt-2 text-xs text-ink-faint">
        Stored only on this computer.
      </p>
    </div>
  );

  const localPanel = (
    <div className="mt-5 rounded-xl border border-edge bg-panel p-4">
      <p className="text-sm font-semibold">AI model on this computer</p>
      <p className="mt-1 text-sm text-ink-faint">
        Notes, flashcards, quizzes and chat run with an AI model on this
        computer (the free program Ollama). Pick a model that is already on
        this computer, or download another one. NitroAI remembers your choice.
      </p>
      {/* Blind test r2, problem 20: the small default model stated wrong facts. */}
      <p className="mt-2 text-sm text-ink-faint">
        A small model on this computer can get facts wrong. Check the facts
        that matter, or use publik API for better answers.
      </p>

      <label className="mt-3 block">
        <span className="text-xs font-semibold text-ink-faint">AI model</span>
        <select
          value={activeModel}
          onChange={(e) => chooseModel(e.target.value)}
          className="mt-1.5 w-full rounded-xl border border-edge bg-card px-3 py-2.5 text-sm outline-none focus:border-accent"
        >
          {localModels.filter((m) => m !== EMBED_MODEL && m !== `${EMBED_MODEL}:latest`).length > 0 && (
            <optgroup label="Already downloaded">
              {localModels
                .filter((m) => m !== EMBED_MODEL && m !== `${EMBED_MODEL}:latest`)
                .map((m) => (
                  <option key={m} value={m}>
                    {RECOMMENDED_MODELS.find((r) => r.id === m)?.label ?? m}
                  </option>
                ))}
            </optgroup>
          )}
          <optgroup label="Download a model">
            {RECOMMENDED_MODELS.filter(
              (r) => !localModels.includes(r.id) && !localModels.includes(`${r.id}:latest`),
            ).map((r) => (
              <option key={r.id} value={r.id}>
                {r.label} — {r.note}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      <p className="mt-2 text-xs text-ink-faint">
        Now using{" "}
        <span className="font-semibold text-ink">
          {RECOMMENDED_MODELS.find((r) => r.id === activeModel)?.label ?? activeModel}
        </span>
        . Audio transcription and podcast voices do not work in Local mode
        yet. They need publik API or your own key.
      </p>
      {localModels.length === 0 && (
        <p className="mt-2 text-xs font-semibold text-danger-ink">
          The AI program on this computer (Ollama) does not answer. Start
          Ollama, then open Settings again.
        </p>
      )}
    </div>
  );

  return (
    <div className="px-10 py-8">
      <div className="flex items-center gap-3">
        <SettingsIcon className="size-6 text-accent" />
        <h1 className="text-4xl font-bold tracking-tight">Settings</h1>
        <span className="ml-auto">
          <BugButton />
        </span>
      </div>
      <p className="mt-1 text-lg text-ink-faint">Manage your profile, engine, and preferences</p>

      <div className="mt-8 grid gap-6 lg:grid-cols-[380px_1fr]">
        <div className="overflow-hidden rounded-card border border-edge bg-card shadow-soft">
          <div className="h-24 bg-accent-soft" />
          <div className="-mt-10 flex flex-col items-center px-6 pb-6">
            <div className="relative">
              <div className="flex size-20 items-center justify-center rounded-full border-4 border-card bg-accent-softer font-display text-2xl font-bold text-accent">
                {handle ? handle.charAt(0).toUpperCase() : "N"}
              </div>
              <button
                className="absolute -bottom-1 -left-1 rounded-full border border-edge bg-card p-1.5 text-ink-dim shadow-soft hover:text-ink"
                aria-label="Change avatar"
              >
                <Camera className="size-3.5" />
              </button>
            </div>
            <div className="mt-3 flex items-center gap-2">
              <span className="font-display text-xl font-bold">{handle ? `@${handle}` : "You"}</span>
              <Pencil className="size-3.5 text-ink-faint" />
            </div>
            <span className="text-sm text-ink-faint">
              {backupOn ? backupCopy.backedUp : backupCopy.localOnly}
            </span>

            <div className="mt-5 w-full space-y-3">
              <label className="block rounded-xl border border-edge bg-panel px-4 py-3">
                <span className="block text-xs font-semibold text-ink-faint">Language of your notes</span>
                <select
                  value={prefs.language}
                  onChange={(e) => savePrefs({ ...prefs, language: e.target.value, languageChosen: true })}
                  className="-ml-1 block w-full rounded bg-panel text-sm font-semibold text-ink"
                >
                  <option value={SAME_LANGUAGE}>Same as the document</option>
                  {LANGUAGES.map(([name, own]) => (
                    <option key={name} value={name}>
                      {own ? `${name} (${own})` : name}
                    </option>
                  ))}
                </select>
              </label>
              <Field label="Data folder" value={DATA_FOLDER} copyable />
            </div>
          </div>
        </div>

        <div className="space-y-6">
          <div className="rounded-card border border-edge bg-card p-6 shadow-soft">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="flex items-center gap-2 font-display text-xl font-bold">
                  <Cpu className="size-5 text-accent" />
                  AI Engine
                </h2>
                <p className="mt-1 text-sm text-ink-faint">
                  {publikOffered
                    ? prefs.mode === "publik"
                      ? publikCopy.engineIntro
                      : prefs.mode === "cloud"
                        ? publikCopy.engineIntroOwnKey
                        : prefs.mode === "local"
                          ? publikCopy.engineIntroLocal
                          : publikCopy.engineIntroNone
                    : "Run everything locally for free, or bring your own API key for cloud-quality output."}
                </p>
              </div>
              {!publikOffered && (
                <div className="flex rounded-full border border-edge bg-panel p-1">
                  {(
                    [
                      ["local", "Local"],
                      ["cloud", "Cloud"],
                    ] as ReadonlyArray<readonly [EngineMode, string]>
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      onClick={() => setMode(k)}
                      className={`rounded-full px-4 py-1.5 text-sm font-semibold ${
                        prefs.mode === k ? "bg-accent text-white" : "text-ink-faint hover:text-ink"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {publikOffered ? (
              <>
                <PublikSettings
                  engine={engine}
                  active={prefs.mode === "publik"}
                  disclosureAck={prefs.publikDisclosureAck ?? 0}
                  onActivated={() => {
                    savePrefs({ ...prefs, mode: "publik", publikDisclosureAck: DISCLOSURE_VERSION });
                  }}
                  onLeft={() => {
                    savePrefs({ ...prefs, mode: null });
                  }}
                />
                <div className="mt-5 border-t border-edge pt-4">
                  <button
                    type="button"
                    onClick={() => setOthersOpen((o) => !o)}
                    aria-expanded={othersOpen}
                    className="inline-flex items-center gap-1 text-sm font-semibold text-ink-dim hover:text-ink"
                  >
                    {othersOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                    {otherWays.label}
                  </button>
                  {prefs.mode === "cloud" && <p className="mt-1 text-xs text-ink-faint">{otherWays.nowOwnKey}</p>}
                  {prefs.mode === "local" && <p className="mt-1 text-xs text-ink-faint">{otherWays.nowLocal}</p>}
                  {othersOpen && (
                    <div className="mt-3" data-testid="other-ways">
                      <div className="flex w-fit rounded-full border border-edge bg-panel p-1">
                        {(
                          [
                            ["local", "Local"],
                            ["cloud", "My own key"],
                          ] as ReadonlyArray<readonly [EngineMode, string]>
                        ).map(([k, label]) => (
                          <button
                            key={k}
                            onClick={() => setMode(k)}
                            className={`rounded-full px-4 py-1.5 text-sm font-semibold ${
                              prefs.mode === k ? "bg-ink text-bg" : "text-ink-faint hover:text-ink"
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      {prefs.mode !== "cloud" && prefs.mode !== "local" ? (
                        <p className="mt-3 text-xs text-ink-faint">{otherWays.pickOne}</p>
                      ) : prefs.mode === "cloud" ? (
                        cloudPanel
                      ) : (
                        localPanel
                      )}
                    </div>
                  )}
                </div>
              </>
            ) : prefs.mode === "cloud" ? (
              cloudPanel
            ) : (
              localPanel
            )}
          </div>

          {backupOffered && <BackupSettings />}

          <div className="rounded-card border border-edge bg-card p-6 shadow-soft">
            <h2 className="flex items-center gap-2 font-display text-xl font-bold">
              <Download className="size-5 text-accent" />
              Your data
            </h2>
            <p className="mt-1 text-sm text-ink-faint">
              NitroAI is free and open source (AGPL-3.0). Your notes are yours —
              export any single note as Markdown, PDF, or Word from its menu, or
              export everything at once here. Nothing is ever locked behind a paywall.
            </p>
            <p className="mt-2 text-sm font-semibold text-ink-dim" data-testid="where-notes-live">
              {backupOn ? backupCopy.backedUp : `${backupCopy.localOnly} ${backupCopy.localOnlyHint}`}
            </p>
            <div className="mt-4 flex items-center gap-3">
              <button
                onClick={async () => {
                  const notes = (await repo?.listNotes()) ?? [];
                  if (notes.length === 0) {
                    setExportMsg("You don't have any notes yet.");
                    return;
                  }
                  const all = notes.map((n) => exportMarkdown(n)).join("\n\n---\n\n");
                  downloadText("nitroai-notes.md", all, "text/markdown");
                  setExportMsg(`Exported ${notes.length} note${notes.length > 1 ? "s" : ""}.`);
                }}
                className="rounded-xl border border-edge bg-panel px-4 py-2 text-sm font-semibold shadow-soft hover:bg-card-hover"
              >
                Export all notes (Markdown)
              </button>
              {exportMsg && <span className="text-sm text-ink-faint">{exportMsg}</span>}
            </div>
          </div>
        </div>
      </div>

      {localSetup && (
        <LocalSetupModal
          models={{ chatModel: pendingModel ?? (prefs.localModel || undefined) }}
          onDone={(chatModel) => {
            setLocalSetup(false);
            const resolved = chatModel ?? pendingModel ?? prefs.localModel;
            savePrefs({ ...prefs, mode: "local", localModel: resolved });
            setPendingModel(null);
            refreshLocalModels();
          }}
          onCancel={() => {
            setLocalSetup(false);
            setPendingModel(null);
          }}
        />
      )}
    </div>
  );
}

function Field({
  label,
  value,
  copyable,
}: {
  label: string;
  value: string;
  copyable?: boolean;
}) {
  return (
    <div className="flex items-center justify-between rounded-xl border border-edge bg-panel px-4 py-3">
      <div className="min-w-0">
        <p className="text-xs font-semibold text-ink-faint">{label}</p>
        <p className="truncate text-sm font-semibold">{value}</p>
      </div>
      {copyable && (
        <button
          onClick={() => navigator.clipboard.writeText(value)}
          className="rounded-lg border border-edge bg-card p-2 text-ink-dim shadow-soft hover:text-ink"
          aria-label={`Copy ${label}`}
        >
          <Copy className="size-3.5" />
        </button>
      )}
    </div>
  );
}
