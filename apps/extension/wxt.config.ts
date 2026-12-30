import { resolve } from "node:path";
import { defineConfig } from "wxt";
import { STOP_COMMAND } from "./src/messaging";

// https://wxt.dev/api/config.html
export default defineConfig({
  srcDir: "src",
  // Absolute so it's unambiguous: <ext>/public (where copy-ort.mjs writes the ORT runtime).
  publicDir: resolve(import.meta.dirname, "public"),
  modules: ["@wxt-dev/module-react"],
  // Force MV3 on every target. WXT defaults Firefox/Safari to MV2, but our CSP,
  // host permissions, and background design assume MV3.
  manifestVersion: 3,
  // Firefox/AMO needs a reproducible source bundle. Root the sources zip at the monorepo
  // so the workspace deps (@speqify/core, @speqify/ui) and pnpm-lock.yaml are included
  // (WXT's `downloadPackages` can't pack pnpm `link:` deps). Reviewer repro:
  //   pnpm install && pnpm --filter @speqify/extension zip:firefox
  // The speech engine's WebAssembly comes built, in public/tinyasr; tinyasr/build.sh rebuilds it
  // from its sources, byte for byte.
  zip: {
    sourcesRoot: resolve(import.meta.dirname, "../.."),
    excludeSources: [
      "**/node_modules/**",
      "**/.output/**",
      "**/dist/**",
      "**/.turbo/**",
      "**/.wxt/**",
      "**/.git/**",
      // Gitignored output the build regenerates (`pnpm assets`) or local scratch: ORT's
      // ~9 MB of wasm, the icon set and the landing tour's raw shots.
      "apps/extension/public/ort/**",
      "apps/extension/public/icon/**",
      "apps/landing/scripts/tour/out/**",
      // What building the speech engine downloads and leaves behind.
      "apps/extension/tinyasr/upstream/**",
      "apps/extension/tinyasr/target/**",
    ],
  },
  // ORT's wasm is served same-origin from public/ort (copy-ort.mjs) and ORT is pointed
  // there via env.wasm.wasmPaths. Vite ALSO auto-emits a copy from the `new URL(...)`
  // reference inside onnxruntime-web — drop that duplicate so we don't ship ~23 MB twice.
  vite: () => ({
    plugins: [
      {
        name: "speqify-drop-bundled-ort-wasm",
        generateBundle(_options, bundle) {
          for (const file of Object.keys(bundle)) {
            if (/ort-wasm.*\.wasm$/.test(file)) delete (bundle as Record<string, unknown>)[file];
          }
        },
      },
    ],
  }),
  // Per-browser manifest. The sidepanel entrypoint makes WXT emit Chrome's `side_panel`
  // (+ `sidePanel` permission) on Chromium and `sidebar_action` on Firefox automatically;
  // we only adjust the bits WXT can't infer (the invalid sidePanel perm on Firefox, the
  // keyboard command, and the required gecko id).
  manifest: ({ browser }) => {
    const firefox = browser === "firefox";
    const icons = { 16: "icon/16.png", 32: "icon/32.png", 48: "icon/48.png", 128: "icon/128.png" };
    return {
      name: "Speqify",
      description:
        "Talk to your tracker — capture any element, record your voice, and ship a structured issue to Jira, GitHub, Linear, or GitLab.",
      // Firefox has no `sidePanel` API (it uses `sidebar_action`), so listing the
      // permission there triggers an "unknown permission" install warning.
      permissions: firefox
        ? ["activeTab", "scripting", "storage", "tabs"]
        : ["sidePanel", "activeTab", "scripting", "storage", "tabs"],
      host_permissions: ["<all_urls>"],
      icons,
      action: { default_title: "Open Speqify", default_icon: icons },
      // Alt+S (⌥S on macOS): Chromium opens the side panel via the action; Firefox toggles
      // its sidebar with the built-in `_execute_sidebar_action` command (no background JS).
      // Alt+Shift+S stops a recording while the page has the keyboard (background.ts).
      commands: {
        ...(firefox
          ? { _execute_sidebar_action: { suggested_key: { default: "Alt+S" } } }
          : {
              _execute_action: { suggested_key: { default: "Alt+S" }, description: "Open Speqify" },
            }),
        [STOP_COMMAND]: {
          suggested_key: { default: "Alt+Shift+S" },
          description: "Stop recording",
        },
      },
      // 'wasm-unsafe-eval' lets on-device models (TinyASR, ONNX Runtime Web) run.
      content_security_policy: {
        extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
      },
      // Isolate the extension's pages, so TinyASR and ONNX Runtime get SharedArrayBuffer and can
      // run a model on several CPU threads instead of one. (Firefox doesn't know these keys.)
      ...(firefox
        ? {}
        : {
            cross_origin_embedder_policy: { value: "require-corp" },
            cross_origin_opener_policy: { value: "same-origin" },
          }),
      // Firefox MV3 needs a stable add-on id. AMO requires new add-ons to declare the data
      // they transmit (here: to the user's own tracker and AI endpoint, when they file an
      // issue); Firefox 140+ shows it at install, so 140 is the floor (store/listing.md).
      ...(firefox
        ? {
            browser_specific_settings: {
              gecko: {
                id: "speqify@8cells.dev",
                strict_min_version: "140.0",
                data_collection_permissions: {
                  required: [
                    "authenticationInfo",
                    "browsingActivity",
                    "websiteActivity",
                    "websiteContent",
                  ],
                },
              },
            },
          }
        : {}),
    };
  },
  hooks: {
    // Firefox has no isolated extension pages (see the manifest), so no threads either.
    "build:publicAssets": (wxt, files) => {
      if (wxt.config.browser !== "firefox") return;
      const threads = files.findIndex((f) => f.relativeDest === "tinyasr/tinyasr-threads.wasm");
      if (threads >= 0) files.splice(threads, 1);
    },
    "build:manifestGenerated": (wxt, manifest) => {
      // Open the full Settings surface in its own tab (it's a wide, desktop layout).
      if (manifest.options_ui) manifest.options_ui.open_in_tab = true;

      // Opera is Chromium but has no `chrome.sidePanel` — it uses `sidebar_action`
      // (like Firefox). Rewrite the Chrome side-panel manifest into Opera's form.
      // Opera's sidebar API has no way to open the panel from code or a command, so a
      // toolbar button or Alt+S could do nothing there: drop both, the sidebar icon opens it.
      if (wxt.config.browser === "opera") {
        const m = manifest as Record<string, unknown>;
        delete m.side_panel;
        delete m.action;
        delete m.commands;
        if (Array.isArray(manifest.permissions)) {
          manifest.permissions = manifest.permissions.filter((p) => p !== "sidePanel");
        }
        // Opera's sidebar docs mark default_icon as required.
        m.sidebar_action = {
          default_panel: "sidepanel.html",
          default_title: "Speqify",
          default_icon: "icon/32.png",
        };
      }
    },
  },
});
