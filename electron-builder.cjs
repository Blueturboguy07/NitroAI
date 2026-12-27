/* electron-builder configuration.
 *
 * Two signing paths, chosen automatically by whether signing secrets are set:
 *
 *   • Signed + notarized (recommended for public downloads) — when CSC_LINK is
 *     present (your Developer ID .p12, base64), electron-builder signs with your
 *     real certificate, enables the hardened runtime, and notarizes with Apple
 *     using APPLE_API_KEY / APPLE_API_KEY_ID / APPLE_API_ISSUER. The app then
 *     opens on the first double-click with no warning at all.
 *
 *   • Ad-hoc fallback (no cert) — when those aren't set, the app is ad-hoc
 *     signed (see scripts/afterPack.cjs) so it's valid (not "damaged") but
 *     un-notarized; the user right-clicks → Open, or runs `xattr -cr` once.
 *
 * See the "Signing your own builds" section in README.md for how to add the
 * secrets on GitHub.
 */

// The release workflow sets MAC_SIGN=1 after it has built a signing keychain
// that contains the Developer ID cert AND Apple's intermediate (a bare .p12
// lacks the intermediate, so gating on CSC_LINK let untrusted certs through).
const hasCert = process.env.MAC_SIGN === "1";
const canNotarize =
  hasCert &&
  !!process.env.APPLE_API_KEY &&
  !!process.env.APPLE_API_KEY_ID &&
  !!process.env.APPLE_API_ISSUER;

// Windows: Azure Artifact Signing (owner decision, Dec 12 2026). Active ONLY
// when all six secrets reach the build (the same names as Iris's
// iris-release.yml). electron-builder then signs NitroAI.exe, the uninstaller
// and the installer with its built-in Azure step (it reads AZURE_TENANT_ID,
// AZURE_CLIENT_ID and AZURE_CLIENT_SECRET from the environment). Without them
// the build is unsigned, as every release so far. publisherName must be the
// subject name (CN) of the Azure certificate profile: set
// AZURE_SIGNING_PUBLISHER when it is not "Mann Bellani".
const AZURE_ENV = [
  "AZURE_CLIENT_ID",
  "AZURE_CLIENT_SECRET",
  "AZURE_TENANT_ID",
  "AZURE_SIGNING_ENDPOINT",
  "AZURE_SIGNING_ACCOUNT",
  "AZURE_SIGNING_PROFILE",
];
const canAzureSign = AZURE_ENV.every((k) => !!process.env[k]);
const azureSignOptions = canAzureSign
  ? {
      publisherName: process.env.AZURE_SIGNING_PUBLISHER || "Mann Bellani",
      endpoint: process.env.AZURE_SIGNING_ENDPOINT,
      codeSigningAccountName: process.env.AZURE_SIGNING_ACCOUNT,
      certificateProfileName: process.env.AZURE_SIGNING_PROFILE,
    }
  : undefined;

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: "com.nitroai.app",
  productName: "NitroAI",
  copyright: "NitroAI contributors",
  // Publishing is handled by the release workflow, not electron-builder: the
  // generic provider uploads nothing. electron-builder writes this into
  // resources/app-update.yml, where the self-updater (electron/publik-updater.cjs,
  // docs/updates.md) reads its cache folder name. The updater itself always
  // asks this URL, and trusts a feed only with a valid publik signature.
  publish: { provider: "generic", url: "https://publikhq.com/api/updates/nitroai/" },
  // @napi-rs/canvas comes with pdfjs-dist for PDF drawing in Node. NitroAI
  // reads PDFs in the window (pdfjs is bundled into dist/), so the native
  // module is never loaded. It is left out: it is built for one processor
  // only, and the universal Mac build refuses a native file that is the same
  // in the x64 and arm64 halves.
  files: ["dist/**", "server/**", "electron/**", "!**/*.map", "!**/node_modules/@napi-rs/**"],
  extraMetadata: {
    main: "electron/main.mjs",
    // Identifies this app build to publikhq.com so a fresh install can mint its
    // own publik API key (after the user accepts the disclosure). Absent (null)
    // in forks and local builds — the app then offers only Local and "my own
    // key", exactly like v0.1.6. Set as the PUBLIK_APP_TOKEN repo secret; it
    // lands in the packaged package.json, never in dist/** or the renderer.
    publik: { appToken: process.env.PUBLIK_APP_TOKEN || null },
  },
  // Ad-hoc signs the mac bundle when there's no real cert (no-op otherwise).
  afterPack: "./scripts/afterPack.cjs",
  directories: { output: "release", buildResources: "build-resources" },
  mac: {
    // The zip is what an update installs (Squirrel.Mac reads only a zip); the
    // dmg stays the download for a new install.
    // ONE universal file (arm64 + x86_64) since 0.2.13 (owner decision, Dec 12
    // 2026; blind test r2, problem 5: an Intel Mac got the arm64 dmg). The
    // names stay NitroAI-mac-${arch}: NitroAI-mac-universal.dmg / .zip. The
    // publik page then offers the one Mac file to every Mac, and
    // electron-updater takes a file without "arm64" in its name when the feed
    // has no arm64 file, on Apple silicon and on Intel alike. The app has no
    // native module and no bundled helper binary: yt-dlp, ffmpeg and Ollama
    // are fetched at run time for the processor in use (process.arch).
    target: [
      { target: "dmg", arch: ["universal"] },
      { target: "zip", arch: ["universal"] },
    ],
    category: "public.app-category.education",
    artifactName: "NitroAI-mac-${arch}.${ext}",
    // With a real cert: let electron-builder discover it from CSC_LINK and
    // apply the hardened runtime (required for notarization). Without one:
    // identity:null so electron-builder skips, and afterPack ad-hoc signs.
    identity: hasCert ? undefined : null,
    hardenedRuntime: hasCert,
    entitlements: "build-resources/entitlements.mac.plist",
    entitlementsInherit: "build-resources/entitlements.mac.plist",
    // electron-builder 26 wants a boolean here; notarization reads
    // APPLE_API_KEY / APPLE_API_KEY_ID / APPLE_API_ISSUER from the env
    // (passed by the release workflow).
    notarize: canNotarize,
  },
  dmg: { title: "NitroAI ${version}" },
  win: {
    target: [{ target: "nsis", arch: ["x64"] }],
    artifactName: "NitroAI-Setup-Windows.${ext}",
    // Azure Artifact Signing when its six secrets are set (see AZURE_ENV
    // above); unsigned otherwise.
    ...(azureSignOptions ? { azureSignOptions } : {}),
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
  },
  linux: {
    // AppImage + .deb (blind test r2, problem 1: the AppImage did not start on
    // a stock Ubuntu 24.04, which has no libfuse2). The .deb installs with a
    // double-click in the software center and adds the menu entry and icon
    // (problem 46).
    target: ["AppImage", "deb"],
    category: "Education",
    artifactName: "NitroAI-Linux-x86_64.${ext}",
    // The .deb needs a maintainer with an e-mail address.
    maintainer: "NitroAI contributors <Blueturboguy07@users.noreply.github.com>",
    synopsis: "AI study notes, flashcards and quizzes",
    // "Report a Bug" on the app's icon (electron/electron-report.cjs).
    desktop: {
      entry: { Actions: "ReportABug;" },
      desktopActions: { ReportABug: { Name: "Report a Bug", Exec: "nitroai --report-a-bug" } },
    },
  },
  // The AppImage with the static runtime: it needs no libfuse2 (it uses the
  // fusermount3 of fuse3, which Ubuntu 22.04+ and other current systems ship),
  // and its AppRun adds --no-sandbox only where user namespaces are blocked.
  // The legacy toolset ("0.0.0", the default) needs libfuse.so.2.
  toolsets: { appimage: "1.0.3" },
};
