import type { Provider } from "../types";

/* API key handling. Prefix auto-detects the provider so one input field powers
   either. Storage prefers the OS keychain via a Tauri command; in web/dev mode
   it falls back to a dedicated localStorage slot (documented as such in the UI). */

/* publik API key format (contract §1): pk_(live|test)_<12>_<32>. A user can
   paste one from their publikhq.com dashboard into the same field. */
export const PUBLIK_KEY_FORMAT = /^pk_(live|test)_[a-z0-9]{12}_[a-z0-9]{32}$/;

/* What people paste around a key: spaces, line ends, quotes and the "Bearer "
   of a code sample. */
export function cleanKey(raw: string): string {
  const edge = /^[\s"'`\u201c\u201d\u2018\u2019]+|[\s"'`\u201c\u201d\u2018\u2019]+$/g;
  return raw.replace(edge, "").replace(/^Bearer(\s+|$)/i, "").replace(edge, "");
}

/* Keys of services that NitroAI does not work with, by their first letters.
   Google AI Studio makes "AQ." keys since 2026, "AIza" before. */
const OTHER_SERVICES: ReadonlyArray<readonly [prefix: string, service: string]> = [
  ["sk-or-", "OpenRouter"],
  ["nvapi-", "NVIDIA"],
  ["AIza", "Google Gemini"],
  ["AQ.", "Google Gemini"],
  ["gsk_", "Groq"],
  ["xai-", "xAI"],
  ["hf_", "Hugging Face"],
  ["pplx-", "Perplexity"],
];

/* The sentence under the key field when the key cannot work, or null: for a
   key that works, an empty field, and the first letters of a right key.
   Bug report b1822f12: an NVIDIA key left "Get started" gray with no word. */
export function keyProblem(raw: string, publikOffered: boolean): string | null {
  const k = cleanKey(raw);
  if (detectProvider(k) || ["sk-", "pk_live_", "pk_test_"].some((start) => start.startsWith(k))) return null;
  if (/^pk_(live|test)_/.test(k)) return "This publik API key is not complete. Copy the whole key and paste it again.";
  const other = OTHER_SERVICES.find(([prefix]) => k.startsWith(prefix));
  const what = other ? `${other[1]} keys (${other[0]}) are not supported.` : "NitroAI does not know this key.";
  return `${what} Use an OpenAI (sk-) or Anthropic (sk-ant-) key. No such key? Use ${publikOffered ? "publik API or Fully local" : "Fully local"}.`;
}

export function detectProvider(key: string): Provider | null {
  const k = key.trim();
  if (PUBLIK_KEY_FORMAT.test(k)) return "publik";
  if (k.startsWith("sk-ant-")) return "anthropic";
  // OpenRouter keys start with sk-or- and cannot be sent to api.openai.com.
  if (k.startsWith("sk-or-")) return null;
  if (k.startsWith("sk-")) return "openai";
  return null;
}

const LS_KEY = "nitroai.apikey";

/* Detect the Tauri runtime without importing the API at module load. */
function inTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function saveApiKey(key: string): Promise<void> {
  if (inTauri()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("save_api_key", { key });
      return;
    } catch {
      /* fall through to localStorage if the command is unavailable */
    }
  }
  localStorage.setItem(LS_KEY, key);
}

export async function loadApiKey(): Promise<string> {
  if (inTauri()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const k = await invoke<string>("load_api_key");
      if (k) return k;
    } catch {
      /* fall through */
    }
  }
  return localStorage.getItem(LS_KEY) ?? "";
}

export async function clearApiKey(): Promise<void> {
  if (inTauri()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("clear_api_key");
    } catch {
      /* ignore */
    }
  }
  localStorage.removeItem(LS_KEY);
}
