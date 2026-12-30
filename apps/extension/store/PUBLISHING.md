# Publishing & updating Speqify

Step-by-step guide to **building** the extension and **publishing / updating** it on each
store. The listing text, permission justifications, data disclosures and reviewer notes for
every store are in [`listing.md`](./listing.md).

> **Browser support today**
> - **Chrome, Edge, Brave, Arc** → the **`chrome`** build (`chrome-mv3`). Brave & Arc install
>   from the Chrome Web Store; Edge has its own store.
> - **Firefox 140+** → the **`firefox`** build (`firefox-mv3`), submitted to AMO. It declares
>   its data collection in the manifest, which AMO requires for new add-ons (see `listing.md`).
> - **Opera** → the **`opera`** build (`opera-mv3`) — Chromium that emits `sidebar_action`
>   instead of `side_panel` (Opera has no `chrome.sidePanel`). Manifest verified; confirm the
>   panel opens in a real Opera before publishing (see §6). Opera has no API to open an
>   extension's sidebar, so that build has no toolbar button and no Alt+S: the sidebar icon opens it.
> - **Safari** → requires macOS + Xcode (blocked on a Linux host). Out of scope here.
>
> **Where it's listed (2026-12-23):** Chrome Web Store, public with 0.7.0
> (<https://chromewebstore.google.com/detail/speqify/gcjngkjjehgkdnlnmmanmbghggplfcop>, item id
> `gcjngkjjehgkdnlnmmanmbghggplfcop`); updates are uploaded by hand. AMO: public with 0.7.0
> (<https://addons.mozilla.org/firefox/addon/speqify/>). Edge: 0.7.0 submitted 2026-12-18, in review
> then. Opera: package 310833 (0.7.0) submitted 2026-12-18, not public yet. GitHub Releases: v0.10.0.
>
> **Without a store:** pushing a `v<version>` tag runs `.github/workflows/release.yml`, which
> attaches `speqify-chrome.zip`, `speqify-firefox.zip`, `speqify-opera.zip` and
> `speqify-sources.zip` to a GitHub Release. The landing's Install section links to them.

---

## 0. One-time setup (accounts)

| Store | Where | Cost |
|---|---|---|
| Chrome Web Store | <https://chrome.google.com/webstore/devconsole> | **$5 one-time** registration |
| Microsoft Edge Add-ons | <https://partner.microsoft.com/dashboard/microsoftedge> | free |
| Firefox (AMO) | <https://addons.mozilla.org/developers/> | free |
| Opera Add-ons | <https://addons.opera.com/developer/> | free |

You also need, hosted publicly (all stores ask for it because the extension uses the
microphone and sends data to third-party trackers):

- **Privacy policy URL** → `https://speqify.app/privacy` (source:
  `apps/landing/public/privacy.html`, also `PRIVACY.md`; keep both in step).
- **Store icon** `apps/extension/store/icon-128.png` (128×128, Chrome) and **logo**
  `apps/extension/store/logo-300.png` (300×300, Edge).
- **Screenshots** `apps/extension/store/screenshots/*.png` (1280×800, real UI).

---

## 1. Bump the version (do this before EVERY store update)

Stores reject an upload whose version is **not strictly higher** than the published one.

1. Edit `version` in `apps/extension/package.json` (e.g. `0.1.0` → `0.1.1`). WXT copies it
   into the generated `manifest.json` for every browser.
2. Add an entry to `CHANGELOG.md`.
3. Use [semver](https://semver.org): patch for fixes, minor for features, major for breaking.

> The version is shared across all stores — keep them in lockstep so a given version number
> means the same build everywhere.

---

## 2. Build the packages (in the container)

All builds run in the hardened container; the host stays clean (see the repo README).

```bash
# from the repo root (Speqify/)
podman compose -f compose.yaml run --rm shell bash -lc '
  corepack enable pnpm
  pnpm --filter @speqify/extension zip          # → Chrome / Edge / Brave / Arc
  pnpm --filter @speqify/extension zip:firefox  # → Firefox / AMO (+ sources zip)
  pnpm --filter @speqify/extension zip:opera    # → Opera (sidebar_action)
'
```

Artifacts land in `apps/extension/.output/`:

| File | For |
|---|---|
| `speqifyextension-<ver>-chrome.zip` | Chrome Web Store, Edge Add-ons (same zip) |
| `speqifyextension-<ver>-firefox.zip` | Firefox / AMO |
| `speqifyextension-<ver>-opera.zip` | Opera Add-ons |
| `speqifyextension-<ver>-sources.zip` | AMO source upload (whole monorepo; see §5) |

**Always verify before uploading** (must be green):

```bash
podman compose -f compose.yaml run --rm shell bash -lc '
  corepack enable pnpm
  pnpm --filter @speqify/extension typecheck
  pnpm --filter @speqify/extension lint
'
```

**Smoke-test the build locally (on your HOST browser, not the container):**

- Chrome/Edge: `chrome://extensions` (or `edge://extensions`) → enable **Developer mode** →
  **Load unpacked** → `apps/extension/.output/chrome-mv3`. Open with the toolbar icon / Alt+S.
- Firefox: `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → pick
  `apps/extension/.output/firefox-mv3/manifest.json`. The panel opens in the **sidebar**
  (left); Alt+S toggles it.
- Opera: `opera://extensions` → **Developer mode** → **Load unpacked** →
  `apps/extension/.output/opera-mv3`. The panel opens from Speqify's icon in Opera's
  **sidebar** (no toolbar button or Alt+S there).

---

## 3. Chrome Web Store

### First publish
1. <https://chrome.google.com/webstore/devconsole> → **Add new item**.
2. Upload `speqifyextension-<ver>-chrome.zip`.
3. **Store listing:** name, summary, detailed description, **category** (Developer Tools),
   **store icon** `store/icon-128.png` (128×128), **screenshots** (1280×800 or 640×400),
   language. Copy from `listing.md`.
4. **Privacy practices:** single-purpose description, justify each permission and
   `<all_urls>`, declare data use, **Privacy policy URL**, test instructions (all in
   `listing.md`).
5. **Submit for review** (usually hours–days).

### Update
1. Bump version (§1) and rebuild (§2).
2. Dev console → the item → **Package** → **Upload new package** → the new `chrome.zip`.
3. Adjust listing/notes if needed → **Submit for review**. Live after approval.

---

## 4. Microsoft Edge Add-ons

The **same `chrome.zip`** is used. Text for every field is in [`listing.md`](./listing.md).

### First publish
1. <https://partner.microsoft.com/dashboard/microsoftedge> → **Create new extension**.
2. Upload `speqifyextension-<ver>-chrome.zip`.
3. **Availability → Properties → Privacy → Store listings** — fill in from `listing.md`
   (category, permission justifications, remote-code = **No**, personal data, **Privacy
   policy URL**, description ≥250 chars, **logo 300×300**, screenshots 1280×800).
4. **Notes for certification** (reviewer notes in `listing.md`).
5. **Publish.** Certification can take **up to 7 business days**.

### Update
1. Bump version (§1), rebuild (§2).
2. Partner Center → the extension → **Packages** → upload new `chrome.zip`.
3. **Publish** (notes optional). Re-certified before going live.

---

## 5. Firefox (addons.mozilla.org / AMO)

### First publish
1. Build `zip:firefox` (§2).
2. <https://addons.mozilla.org/developers/> → **Submit a New Add-on** → choose **listed**
   (public on AMO) or **unlisted** (self-distributed signed XPI).
3. Upload `speqifyextension-<ver>-firefox.zip`.
4. **Source code is required** (the build is bundled/minified and contains WebAssembly:
   onnxruntime-web and TinyASR). See the caveat below.
5. The add-on **id** is fixed by `browser_specific_settings.gecko.id`
   (`speqify@8cells.dev`) — **permanent**, do not change it later.
6. Listing details (summary, description, category, screenshots, privacy policy, notes to
   reviewer) from `listing.md` + submit. Review can take days.
7. Firefox shows the data categories declared in the manifest at install; the listing must
   match them (see "Data disclosures" in `listing.md`).
8. Desktop only: Firefox for Android has no side panel or sidebar, so tick only **Firefox**
   (not Firefox for Android) as compatible. The linter's
   `KEY_FIREFOX_ANDROID_UNSUPPORTED_BY_MIN_VERSION` warning comes from the Android side and
   doesn't block the submission; its other warnings come from the bundled ONNX Runtime and
   React code.

> **Source upload (pnpm monorepo) — handled.** `wxt.config.ts` sets `zip.sourcesRoot` to the
> monorepo root, so `sources.zip` bundles the whole repo (incl. `packages/core`,
> `packages/ui`, and `pnpm-lock.yaml`) and **excludes** `node_modules`/`.output`/`dist`.
> A reviewer reproduces with `pnpm install` then
> `pnpm --filter @speqify/extension zip:firefox` (Node ≥22, pnpm 9.15). Just upload
> `speqifyextension-<ver>-sources.zip` alongside the extension.
>
> TinyASR's WebAssembly is in the sources as built files (`apps/extension/public/tinyasr`), with
> what built them (`apps/extension/tinyasr`): a pinned commit, a pinned Rust image and no
> dependencies, so `podman compose run --rm tinyasr --check` gets the same bytes. The note for the
> reviewer is in `listing.md`.

### Self-distribution (no public listing)
Sign an unlisted XPI you host yourself (needs AMO API creds from the Developer Hub):

```bash
podman compose -f compose.yaml run --rm shell bash -lc '
  corepack enable pnpm && cd apps/extension &&
  pnpm dlx web-ext sign --channel=unlisted \
    --api-key="$AMO_JWT_ISSUER" --api-secret="$AMO_JWT_SECRET" \
    --source-dir .output/firefox-mv3
'
```

### Update
1. Bump version (§1), rebuild `zip:firefox` (§2).
2. AMO → the add-on → **Upload New Version** → new `firefox.zip` (+ source per the caveat).
3. Submit. (Same `gecko.id`; version must be higher.)

---

## 6. Opera Add-ons

Opera does **not** implement `chrome.sidePanel` — it uses its own `sidebarAction`. So Opera
gets a dedicated build: `zip:opera` produces a Chromium MV3 package where a
`build:manifestGenerated` hook (in `wxt.config.ts`) drops `side_panel` + the `sidePanel`
permission, adds `sidebar_action` (panel, title and icon, which Opera's docs mark as required),
and drops the toolbar `action` and the Alt+S command: Opera's sidebar API can't open the panel
from code or a shortcut, so both would do nothing. The sidebar icon opens Speqify there.

> **⚠️ Verify in a real Opera first.** The generated manifest is correct, but the sidebar
> opening was not runtime-tested here (no Opera on the build host). Load `.output/opera-mv3`
> unpacked in Opera and confirm the panel opens from the sidebar before publishing.

### First publish
1. Build `zip:opera` (§2).
2. <https://addons.opera.com/developer/> → **Add new extension** → upload
   `speqifyextension-<ver>-opera.zip`.
3. Listing fields from `listing.md` (description, screenshots, **Privacy policy URL**,
   category, reviewer notes). Opera reviews submissions.

### Update
1. Bump version (§1), rebuild `zip:opera` (§2).
2. Opera dashboard → the extension → upload the new `opera.zip` → submit.

---

## 7. Safari — macOS only

Out of scope on a Linux host. Requires macOS + Xcode 26 +
`xcrun safari-web-extension-converter` + an Apple Developer account, plus re-homing the
side panel (no sidePanel in Safari) and mp4 (not webm) recording. See the cross-browser
notes for the full plan.

---

## Pre-submit checklist (every release)

- [ ] Version bumped in `apps/extension/package.json` + `CHANGELOG.md` updated
- [ ] `typecheck` + `lint` green; build smoke-tested unpacked
- [ ] Privacy policy URL live and current
- [ ] Assets ready: logo 300×300, screenshots 1280×800
- [ ] Permission / `<all_urls>` justifications and data disclosures in `listing.md` still
      accurate (and the Firefox manifest's `data_collection_permissions` still matches)
- [ ] Browser tests passed: `E2E_VOICE=1 podman compose run --rm e2e` (repository README)
- [ ] When `apps/extension/tinyasr` changed: `podman compose run --rm tinyasr --check`
- [ ] Correct zip per store (`chrome.zip` for Chrome/Edge, `firefox.zip` for AMO)
