// Generates the store images of the extension's mark:
// - store/logo-300.png: the 300x300 logo for Edge Add-ons.
// - store/icon-128.png: the 128x128 Chrome Web Store icon. Chrome asks for 96x96 artwork
//   with 16 px of transparent padding on each side, unlike the full-bleed toolbar icon.
// Same indigo rounded-square + white waveform mark as the toolbar icons; the renderer + PNG
// encoder are shared via icon-mark.mjs so the store images can't drift from the icon.
// Run: node scripts/gen-store-logo.mjs  → apps/extension/store/
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodePng, render } from "./icon-mark.mjs";

const LOGO = 300;
const ICON = 128;
const ICON_ART = 96;

const outDir = join(process.cwd(), "store");
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "logo-300.png"), encodePng(LOGO, render(LOGO)));

const pad = (ICON - ICON_ART) / 2;
const art = render(ICON_ART);
const icon = Buffer.alloc(ICON * ICON * 4); // transparent
for (let y = 0; y < ICON_ART; y++) {
  art.copy(icon, ((y + pad) * ICON + pad) * 4, y * ICON_ART * 4, (y + 1) * ICON_ART * 4);
}
writeFileSync(join(outDir, "icon-128.png"), encodePng(ICON, icon));

console.log("[gen-store-logo] wrote store/logo-300.png and store/icon-128.png");
