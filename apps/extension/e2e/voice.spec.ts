import { chromium, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  activateFixture,
  baseCapture,
  expect,
  openPageAndPanel,
  saveSettings,
  test,
} from "./extension";

// The real speech model: downloaded in Settings, it turns Polish speech into Polish text, and says
// so when it was told to expect another language. Opt-in (E2E_VOICE=1): it downloads two models
// (~70 MB) from Hugging Face on every run.
//
// The clip is fetched at run time, not committed: the first Polish test utterance of
// Multilingual LibriSpeech (CC BY 4.0), read from a LibriVox public-domain recording.
const CLIP_ROWS =
  "https://datasets-server.huggingface.co/rows?dataset=facebook/multilingual_librispeech&config=polish&split=test&offset=0&length=1";
const WAV = join(tmpdir(), "speqify-e2e-polish.wav");

test.skip(!process.env.E2E_VOICE, "set E2E_VOICE=1 to run the speech model");
// %noloop: heard from the start each time the microphone opens, and silence after it.
test.use({ browserArgs: [`--use-file-for-fake-audio-capture=${WAV}%noloop`] });

test.beforeAll(async () => {
  const rows = (await (await fetch(CLIP_ROWS)).json()) as {
    rows: Array<{ row: { audio: Array<{ src: string }> } }>;
  };
  const clip = Buffer.from(await (await fetch(rows.rows[0]!.row.audio[0]!.src)).arrayBuffer());
  // Chromium's fake microphone plays a WAV file; decode the clip to 16 kHz mono PCM in a browser.
  const browser = await chromium.launch({ channel: "chromium" });
  const page = await browser.newPage();
  const bytes = await page.evaluate(async (base64) => {
    const encoded = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const decoded = await new AudioContext().decodeAudioData(encoded.buffer);
    const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * 16000), 16000);
    const node = offline.createBufferSource();
    node.buffer = decoded;
    node.connect(offline.destination);
    node.start();
    const pcm = (await offline.startRendering()).getChannelData(0);
    const view = new DataView(new ArrayBuffer(44 + pcm.length * 2));
    const ascii = (at: number, s: string) =>
      [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    ascii(0, "RIFF");
    view.setUint32(4, 36 + pcm.length * 2, true);
    ascii(8, "WAVEfmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // mono
    view.setUint32(24, 16000, true);
    view.setUint32(28, 32000, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    ascii(36, "data");
    view.setUint32(40, pcm.length * 2, true);
    pcm.forEach((x, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 32767, true));
    return [...new Uint8Array(view.buffer)];
  }, clip.toString("base64"));
  await browser.close();
  writeFileSync(WAV, Uint8Array.from(bytes));
});

/** Choose a language in Settings and download its model, unless another language brought it. */
async function speak(options: Page, language: string) {
  await options.getByLabel("Language you speak").selectOption(language);
  await options.getByRole("button", { name: `Download ${language} speech model` }).click();
  await expect(options.getByText(`${language} speech model installed`)).toBeVisible({
    timeout: 3 * 60_000,
  });
}

/** Say the clip over a screenshot. */
async function dictate(panel: Page) {
  await activateFixture(panel.context().serviceWorkers()[0]!);
  await panel.getByRole("button", { name: /Take screenshot/ }).click();
  await panel.getByRole("button", { name: /Stop & draft/ }).waitFor({ timeout: 15_000 });
  await panel.waitForTimeout(19_000); // the clip is 18 s long
  await panel.getByRole("button", { name: /Stop & draft/ }).click();
}

test("speech becomes text in the chosen language", async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  test.setTimeout(8 * 60_000);
  await saveSettings(serviceWorker, {
    capture: { ...baseCapture, mode: "screenshot", mic: true },
    // No drafting model: the description is the transcript.
    ai: { draftWriter: "browser", llmDownloaded: false, translateTo: "off" },
  });
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html#voice`);
  await speak(options, "Polish");
  const { panel } = await openPageAndPanel(context, serviceWorker, extensionId);
  await dictate(panel);
  const description = panel.locator("textarea").first();
  await expect(description).toHaveValue(/^Staliśmy wszyscy bezradni.*swego naturalnego końca\.$/s, {
    timeout: 60_000,
  });
  await panel.getByRole("button", { name: "Discard" }).click();

  await speak(options, "English");
  await dictate(panel);
  await expect(panel.getByText(/expected English and couldn’t make out any/)).toBeVisible({
    timeout: 60_000,
  });
});
