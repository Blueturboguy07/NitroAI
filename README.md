# NitroAI

**Turn any lecture, PDF, or video into study notes, flashcards, quizzes, and a study chat — free, and private by default.**

## ⬇️ Download the app

**Click the link for your computer — it downloads, you open it, that's it.**

| Your computer | Download |
| --- | --- |
| 🍎 **Mac** — Apple Silicon and Intel (one file for every Mac) | **[⬇ Download for Mac](https://github.com/Blueturboguy07/NitroAI/releases/latest/download/NitroAI-mac-universal.dmg)** |
| 🪟 **Windows** — 10 or 11 | **[⬇ Download for Windows](https://github.com/Blueturboguy07/NitroAI/releases/latest/download/NitroAI-Setup-Windows.exe)** |
| 🐧 **Linux** — Ubuntu, Debian, Mint (64-bit) | **[⬇ Download for Linux (.deb)](https://github.com/Blueturboguy07/NitroAI/releases/latest/download/NitroAI-Linux-x86_64.deb)** |
| 🐧 **Linux** — any other 64-bit system | **[⬇ Download the AppImage](https://github.com/Blueturboguy07/NitroAI/releases/latest/download/NitroAI-Linux-x86_64.AppImage)** |

**After it downloads,** open the file and follow the installer. The very first time you launch NitroAI:

- **On Mac** — it just opens on a double-click, no warnings. ✅ (The app is signed and notarized by Apple.)
- **On Windows** — the installer is not signed yet, so Windows can warn twice. In **Edge**, the download can stop with *"isn't commonly downloaded"*: click **…** next to the file → **Keep** → **Show more** → **Keep anyway**. When you open it, a blue *"Windows protected your PC"* box can show: click **More info → Run anyway** (it won't ask again). [Step-by-step below.](#first-time-opening-on-windows)
- **On Linux (.deb)** — double-click the file and press **Install** in the software center, or run `sudo apt install ~/Downloads/NitroAI-Linux-x86_64.deb`. NitroAI is then in your app menu.
- **On Linux (AppImage)** — a downloaded AppImage isn't executable yet. Either right-click it → **Properties** → tick **Allow executing file as program**, then double-click it. Or in a terminal: `cd ~/Downloads && chmod +x NitroAI-Linux-x86_64.AppImage && ./NitroAI-Linux-x86_64.AppImage`.

> **Just want to use NitroAI?** The links above are everything you need — enjoy. **Are you a developer?** Don't download the installer; [run it from source](#for-developers) instead so you have the code. You can also browse all versions on the [Releases page](https://github.com/Blueturboguy07/NitroAI/releases/latest).

---

NitroAI is an open-source, local-first study app. Point it at a document, a website, a YouTube link, or an audio file and it generates clean notes (with math), spaced-repetition flashcards, quizzes, and a chat that knows your material. Out of the box it runs on **publik API** — pay per use, no key of your own needed. A new computer starts at $0.00: link it to your publik account, then start the 7-day free trial (a card is needed) or pick a plan or pack. You can also run it **fully locally** (no account, no cloud, your study material never leaves your machine) or **bring your own** OpenAI / Anthropic key. There is no NitroAI subscription: publik API is pay-per-use, your own key is billed by your provider, and local is free.

> [!IMPORTANT]
> **This is a starting point, not a finished product.** It's an open-source foundation meant to be forked, extended, and improved. It works and it's genuinely useful, but expect rough edges — treat it as a solid base to build on rather than a polished commercial app.

> [!NOTE]
> **Windows, macOS, and Linux are all tested and working.** One caveat on Windows and Linux: automatic setup of the local AI runtime (Ollama) isn't wired up there yet — install [Ollama](https://ollama.com/download) once (on Linux, your package manager has it) and NitroAI will find and use it, or just use a cloud key. (On macOS it's fully automatic.)

### First time opening on Windows

The Windows installer isn't code-signed yet, so Windows can stop it twice. The app is fine — this happens to every new app that doesn't have a Windows certificate.

**In Edge, at download:** the download can stop with *"NitroAI-Setup-Windows.exe isn't commonly downloaded."*

1. Click **…** next to the file in the downloads list, then **Keep**.
2. In the box that says *"Publisher: Unknown"*, click **Show more**, then **Keep anyway**.

**At first run:** Windows Defender **SmartScreen** can show a blue popup: *"Windows protected your PC."* To run it:

1. Click the small **More info** link in that popup.
2. A **Run anyway** button appears at the bottom — click it. Windows remembers your choice and won't ask again.

If you don't see "Run anyway," instead **right-click the downloaded `NitroAI-Setup-Windows.exe` → Properties**, tick **Unblock** near the bottom, click **OK**, then run it.

> **Maintainers:** the warnings go away once the Windows build is signed (macOS is already signed/notarized in this repo). CI signs with Azure Artifact Signing when the six secrets `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_TENANT_ID`, `AZURE_SIGNING_ENDPOINT`, `AZURE_SIGNING_ACCOUNT` and `AZURE_SIGNING_PROFILE` exist (`electron-builder.cjs`); without them the build is unsigned. (Note: brand-new Windows certs can still show SmartScreen until they build up download "reputation," unless you buy an EV certificate.)

## How it works

NitroAI is a small desktop shell around a local web app. When you open it, the app **starts a tiny local server on your machine**, shows it in a window, keeps it alive, and shuts it down when you quit. That local server is what does the things a plain web page can't — extracting YouTube transcripts with `yt-dlp` and managing the local AI runtime — so **you never install those tools by hand.**

### Trim the solve-time gaps (lecture videos)

A class video often has long stretches where the teacher says "take a few minutes on this" and nobody teaches. Paste a YouTube link in **Website link**, tick **Trim the solve-time gaps**, and NitroAI downloads the video, cuts those stretches, and gives you the shorter video (play it on the note, or **Save video**) and the notes.

- It finds a gap from two signals: silence in the sound (`ffmpeg -af silencedetect`) and the caption times (a long stretch with no speech, and teacher phrases such as "take a few minutes"). Speech is never cut. Pauses shorter than 30 seconds stay.
- **It uses [ffmpeg](https://ffmpeg.org).** NitroAI uses the ffmpeg on your computer. If there is none, it downloads a GPL build of ffmpeg 6.1.1 from [github.com/eugeneware/ffmpeg-static](https://github.com/eugeneware/ffmpeg-static) on first use (about 19 to 30 MB), checks its SHA-256 and keeps it in the app's data folder. ffmpeg is third-party software under the GPL; NitroAI does not change it.
- The video stays on your computer (the app's data folder, `lectures/`). It is deleted when you delete the note.

### Explainer video

On a note, the **Explainer video** view makes a short slide video with a voice from the notes (for example from a PDF). It has two steps. **Write the script** is one call on the fast model: 5 to 8 slides, each with a title, 2 to 4 points and a voice-over. **Make the video** records the voice with the app's text-to-speech (the same call as the podcast), draws the slides, and joins them with ffmpeg on your computer. NitroAI gets ffmpeg first (see above), before it records the voice, so a video that cannot be made costs nothing. A retry after a failed video does not pay for the voice again. The view shows how many characters the voice will read before you start it; one video reads at most 4,800 characters. It needs publik API or an OpenAI key for the voice.

### Three ways to run the AI

You pick one on first launch (and can switch any time in Settings):

- **publik API** (default in the packaged builds) — NitroAI opens with **Sign in with publik**. The sign-in happens in your browser; the app continues when you are signed in. There is no pay screen after sign-in: the app asks you to get a plan only when your usage is at zero. To use your own key instead, change it in Settings. Every request is priced per use at 50% of the model's published list price; audio transcription, podcast voices and embeddings are passed through at cost. Most people spend under $2 a month. Your prompts go through publik's servers to a shared model account; publik does not keep them after the reply and never trains on them. The install's key lives in `~/Library/Application Support/publik/apps/nitroai.json` (mac) / `%LOCALAPPDATA%\publik\apps\nitroai.json` (Windows), readable only by you, and never leaves the app's local server. Builds without a publik app token (forks, `npm run app` without `PUBLIK_APP_TOKEN`) cannot sign in.
- **Fully local** — when you choose this, NitroAI automatically downloads and starts a local AI runtime ([Ollama](https://ollama.com)) and pulls a small, capable model (~2 GB, one time). Everything then runs on your device: no key, no cloud, no cost. *Provisioning only ever happens if you pick local — cloud users never download a model.*
- **Use my own key** — paste an OpenAI (`sk-…`), Anthropic (`sk-ant-…`) or publik (`pk_…`) key for the highest-quality notes, quizzes, chat, and podcast voices. The key is stored only on this computer and used only to call your provider directly. A key you enter yourself is never overwritten by the publik setup.

Your notes and generated content live only on your machine (in the app's local database); you can export everything from Settings at any time.

## Usage counts

After the sign-in, the app sends two usage events to publik: `app_opened` at each launch and `active_session` every 30 minutes while it runs. This happens in every mode, fully local included. The publik module (`server/publik.mjs`) sends them.
Each event holds the app name, the app version, the operating system, the CPU type and a random install ID. It also carries this computer's publik key, so publik counts you one time, by your publik account.
It never holds your notes, prompts, file names or your own provider keys.
To turn it off, set `DO_NOT_TRACK=1` (or `PUBLIK_TELEMETRY=0`) in the environment before you start NitroAI. Details: <https://publikhq.com/skills/telemetry.md>.

## Updates

On macOS and Windows, NitroAI checks publik's signed update feed at launch, every 24 hours and from **Check for Updates…** in the menu (macOS: the NitroAI menu; Windows: Help). It downloads an update in the background, verifies it, and asks you to restart. Linux: download the new .deb or AppImage by hand. Details, the feed contract, key rotation and roll back: [docs/updates.md](docs/updates.md).

## For developers

Requires **Node ≥ 20.19** (Node 21.x is not supported — use 20.19+ or 22 LTS).

```bash
git clone https://github.com/Blueturboguy07/NitroAI.git
cd NitroAI
npm install

npm run dev      # Vite dev server (hot reload) — includes the YouTube helper
npm run serve    # build once, then serve the app + helpers at http://localhost:4180
npm run app      # build, then launch the full desktop shell (Electron)
```

Build installers locally:

```bash
npm run dist:mac    # → release/NitroAI-mac-universal.dmg (Apple silicon + Intel)
npm run dist:win    # → release/NitroAI-Setup-Windows.exe
npm run dist:linux  # → release/NitroAI-Linux-x86_64.AppImage and .deb
```

Or let CI do it: push a tag (`git tag v0.1.0 && git push --tags`) and the
[release workflow](.github/workflows/release.yml) builds macOS, Windows, and
Linux installers and attaches them to a GitHub Release.

Other scripts: `npm test` (Vitest), `npm run typecheck`.

### Project layout

```
src/            React app (UI + all generation/engine/ingest logic, TypeScript)
  lib/engine/   provider abstraction: publik API, OpenAI, Anthropic, and local Ollama
  lib/ingest/   text / url / youtube / pdf / docx / audio → normalized text
  lib/generation/  notes, flashcards, quiz, podcast, chat
server/         the local server the desktop shell runs
  httpServer.mjs  serves the built app + /api/youtube-extract + /api/lecture/* + /api/local/* + /api/publik/*
  publik.mjs      the publik module: Sign in with publik, the plan choice, usage counts, this computer's key (stored 0600, never in the renderer)
  publikProxy.mjs streaming proxy to publik API — the renderer's only door to it
  ytdlp.mjs       yt-dlp download + caption/audio extraction
  lecture.mjs     /api/lecture/*: "Trim the solve-time gaps" (yt-dlp download, ffmpeg silencedetect + cut)
  lecturePlan.mjs the cut planner (pure): silences + caption times → what to keep
  explainer.mjs   /api/explainer/render: slide pictures + voice clips → one .mp4 (ffmpeg)
  ollama.mjs      Ollama install / serve / model-pull lifecycle
electron/       the desktop shell (shows the publik gate, starts the server, opens the window)
  publik-gate.mjs  the gate window the publik module shows before the app's window
  publik-updater.cjs, publik-update-verify.cjs  signed self-updates (docs/updates.md)
```

## Signing your own builds

By default the release workflow produces **ad-hoc-signed** builds — valid, but not notarized, so users get a one-time OS warning. If you have signing certificates, add them as **GitHub repo secrets** (Settings → Secrets and variables → Actions) and every tagged build is automatically signed and notarized — installers then open with **no warning at all**. No code changes needed; the build detects the secrets.

**macOS** (needs a paid [Apple Developer](https://developer.apple.com) account and a *Developer ID Application* certificate):

| Secret | What it is |
| --- | --- |
| `CSC_LINK` | Your Developer ID Application cert, exported from Keychain as a `.p12`, then base64-encoded: `base64 -i cert.p12 \| pbcopy` |
| `CSC_KEY_PASSWORD` | The password you set when exporting the `.p12` |
| `APPLE_ID` | Your Apple ID email |
| `APPLE_APP_SPECIFIC_PASSWORD` | An [app-specific password](https://support.apple.com/en-us/102654) for that Apple ID (not your login password) |
| `APPLE_TEAM_ID` | Your 10-character Team ID (Apple Developer → Membership) |

**Windows** (optional — needs an Authenticode code-signing certificate):

| Secret | What it is |
| --- | --- |
| `WIN_CSC_LINK` | Your code-signing cert as a base64-encoded `.pfx` |
| `WIN_CSC_KEY_PASSWORD` | The `.pfx` password |

**Update feed** (`update-feed.yml`, see [docs/updates.md](docs/updates.md)):

| Secret | What it is |
| --- | --- |
| `PUBLIK_UPDATE_KEY` | The publik update private key (as `tauri signer generate` wrote it). It signs `latest.yml` and `latest-mac.yml`. |
| `PUBLIK_UPDATE_KEY_PASSWORD` | Its password |

**publik API** (optional — makes publik the default engine in your build):

| Secret | What it is |
| --- | --- |
| `PUBLIK_APP_TOKEN` | The `pat_…` app token publik issues for this app. Baked into the build (`extraMetadata.publik.appToken`); the sign-in gate needs it. It identifies the build, not the user, and publik rate-limits what it can mint. |

Then cut a release: `git tag v0.1.3 && git push --tags`. That's it — nothing else to configure.

## Tech

React 19 · Vite · Tailwind · Electron shell · publik API (default) · Ollama (local) · OpenAI / Anthropic (your own key) · KaTeX · FSRS spaced repetition. No backend of its own, no account required. The only telemetry is the [usage count](#usage-counts): no content, and you can turn it off.

## License

[AGPL-3.0-or-later](LICENSE). Fork it, ship it, improve it — just keep it open.
