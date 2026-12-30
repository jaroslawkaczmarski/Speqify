// The speech models on this computer. They stay as downloaded (gzipped, each checked against its
// SHA-256) in a cache of their own; the speech worker reads them from there and never downloads.
import { PACK_IDS, VOICE_FINDER, packFile, type SpeechFile } from "./speech-packs";

const CACHE = "speqify-speech";

/** Models of a language that aren't here: never downloaded, or cleared by the browser. */
export class MissingPack extends Error {
  constructor() {
    super("The speech model isn’t on this computer. Download it in Settings → Voice & AI.");
    this.name = "MissingPack";
  }
}

/** The packs that are here. Forgets files of packs this version doesn't use. */
export async function packsHere(): Promise<string[]> {
  const cache = await caches.open(CACHE);
  const here = new Set((await cache.keys()).map((r) => r.url));
  const packs = PACK_IDS.filter((id) => here.has(packFile(id).url));
  const known = new Set([VOICE_FINDER.url, ...packs.map((id) => packFile(id).url)]);
  await Promise.all([...here].filter((url) => !known.has(url)).map((url) => cache.delete(url)));
  return here.has(VOICE_FINDER.url) ? packs : [];
}

/** Download what a pack needs and isn't here yet. */
export async function downloadPack(id: string, onProgress: (done: number) => void): Promise<void> {
  const cache = await caches.open(CACHE);
  const missing = async (file: SpeechFile) => !(await cache.match(file.url));
  // The voice finder last: removing the only other pack meanwhile takes it away.
  const files = [packFile(id), VOICE_FINDER];
  let total = 0;
  for (const file of files) if (await missing(file)) total += file.bytes;
  let got = 0;
  for (const file of files) {
    if (!(await missing(file))) continue;
    const bytes = await fetchFile(file, (n) => onProgress(Math.min(1, (got += n) / total)));
    await cache.put(file.url, new Response(bytes));
  }
}

async function fetchFile(file: SpeechFile, onBytes: (n: number) => void) {
  const res = await fetch(file.url, { credentials: "omit" }).catch((cause: unknown) => {
    throw new Error("Speqify couldn’t reach huggingface.co to download the speech model.", {
      cause,
    });
  });
  if (!res.ok || !res.body)
    throw new Error(`The speech model didn’t download (${res.status} from huggingface.co).`);
  const bytes = new Uint8Array(file.bytes);
  let at = 0;
  for (const reader = res.body.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length <= bytes.length) bytes.set(value, at);
    at += value.length;
    onBytes(value.length);
  }
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hex = Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
  if (at !== bytes.length || hex !== file.sha256)
    throw new Error("The speech model arrived damaged. Try the download again.");
  return bytes;
}

/** Delete a pack. The voice finder stays while another pack needs it. */
export async function removePack(id: string): Promise<void> {
  const cache = await caches.open(CACHE);
  await cache.delete(packFile(id).url);
  if (!(await packsHere()).length) await cache.delete(VOICE_FINDER.url);
}

/** A file, unpacked. */
export async function readFile(file: SpeechFile): Promise<Uint8Array> {
  const kept = await (await caches.open(CACHE)).match(file.url);
  if (!kept?.body) throw new MissingPack();
  const plain = kept.body.pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(plain).arrayBuffer());
}

/** Whisper turned voice into text before TinyASR did (until 0.10): free the disk space it took. The
 *  drafting models are in the same cache, and stay. */
export async function removeWhisper(): Promise<void> {
  if (!(await caches.has("transformers-cache"))) return;
  const cache = await caches.open("transformers-cache");
  const whisper = (await cache.keys()).filter(({ url }) => /\/whisper-/.test(url));
  await Promise.all(whisper.map((request) => cache.delete(request)));
}
