import { chromium } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  baseCapture,
  expect,
  openPageAndPanel,
  saveSettings,
  startRecording,
  test,
} from "./extension";

// On-device transcription of Polish speech with the spoken language on Auto-detect. Opt-in
// (E2E_WHISPER=1): it downloads Whisper tiny (~75 MB) from Hugging Face on every run.
//
// The clip is fetched at run time, not committed: the first Polish test utterance of
// Multilingual LibriSpeech (CC BY 4.0), read from a LibriVox public-domain recording.
const CLIP_ROWS =
  "https://datasets-server.huggingface.co/rows?dataset=facebook/multilingual_librispeech&config=polish&split=test&offset=0&length=1";
const WAV = join(tmpdir(), "speqify-e2e-polish.wav");

test.skip(!process.env.E2E_WHISPER, "set E2E_WHISPER=1 to run the on-device transcription test");
test.use({ browserArgs: [`--use-file-for-fake-audio-capture=${WAV}`] });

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

test("Polish speech is transcribed in Polish on Auto-detect", async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  test.setTimeout(10 * 60_000);
  await saveSettings(serviceWorker, {
    capture: { ...baseCapture, mic: true },
    ai: {
      voiceMode: "local",
      draftMode: "local",
      localTier: "light",
      speechDownloaded: true,
      llmDownloaded: false, // no drafting model: the description is the transcript
      detectedLang: "auto",
      translateTo: "off",
      autoLabels: true,
    },
  });
  const { panel } = await openPageAndPanel(context, serviceWorker, extensionId);
  await startRecording(panel);
  await panel.waitForTimeout(19_000); // the clip is 18 s long
  await panel.getByRole("button", { name: /Stop/ }).first().click();
  const description = panel.locator("textarea").first();
  await description.waitFor({ timeout: 8 * 60_000 });
  // Before the fix, Auto-detect turned this into an English translation.
  await expect(description).toHaveValue(/Staliśmy wszyscy bezradni/);
});
