// Bundles the connector and its dependencies into one file, so `npx speqify-mcp` installs
// nothing else and starts fast. The version comes from package.json.
import { readFileSync } from "node:fs";
import { build } from "esbuild";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf-8"));

await build({
  entryPoints: ["src/main.ts"],
  outfile: "dist/speqify-mcp.mjs",
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  minify: false,
  legalComments: "eof",
  define: { __VERSION__: JSON.stringify(version) },
  // Some bundled CommonJS code calls require(): give the ES module one.
  banner: {
    js: "#!/usr/bin/env node\nimport { createRequire as __speqifyRequire } from 'node:module';\nconst require = __speqifyRequire(import.meta.url);",
  },
  logLevel: "info",
});
