import type { Transcript } from "./engine";
import { toPcm16k } from "./local";

/** Whisper hears half a minute at a time, and when that is full of speech to the end, the small
 *  models now and then repeat one word until it's over. So it gets a note in pieces of roughly this
 *  many seconds, cut where the speaker pauses. */
const PIECE_S = 20;
/** No piece is shorter than this, except the last. */
const SHORTEST_S = 15;
/** With less speech than this, Whisper mistakes the language, so it waits for more. */
const ENOUGH_S = 10;
/** With no pause to be found (a noisy room), cut at the quietest moment after this long. */
const PATIENCE_S = 45;
/** How long it has to be quiet to count as a pause between words. */
const PAUSE_S = 0.4;
/** How loud speech is: a level kept for this long in all, so a knock on the desk doesn't count. */
const VOICE_S = 0.5;
/** How quiet, compared with the speech, a pause is. */
const QUIET = 0.15;
/** Quieter than this is silence in any room. */
const SILENCE = 0.001;
/** Shorter sounds than this are clicks and knocks, not words. */
const WORD_S = 0.15;
/** Words can start and end softly: this much of the quiet around them stays with them. */
const MARGIN_S = 0.3;
/** How much of the recording may be missing, for what was on its way when it stopped. */
const LATE_S = 0.5;

/** A stretch of the note, and how loud each block of it is. */
interface Piece {
  blocks: Float32Array<ArrayBuffer>[];
  levels: number[];
}

/** Someone who gets the microphone's sound while it's being recorded. */
export interface SoundListener {
  /** The recording has started. */
  begin(): void;
  hear(samples: Float32Array<ArrayBuffer>, rate: number): void;
  /** The recording has stopped. */
  end(): void;
}

/**
 * A note transcribed piece by piece. Given the sound while it is being spoken, only its last few
 * seconds are left to do after Stop. That sound is a copy: when anything goes wrong with it, the
 * recording is there to transcribe instead.
 */
export class LiveTranscript implements SoundListener {
  /** Sound not yet given to Whisper, and how loud each block of it is. */
  private blocks: Float32Array<ArrayBuffer>[] = [];
  private levels: number[] = [];
  private rate = 1;
  /** How many blocks make a second. */
  private second = 0;
  private startedAt: number | null = null;
  private heardMs = 0;
  /** How loud the room is when nobody speaks; 0 until there has been enough of it to tell. */
  private room = 0;
  /** What was said and isn't with Whisper yet, because it's too little. */
  private said: Piece["blocks"] = [];
  /** Every second of the recording was heard. */
  private complete = false;
  private over = false;
  private cancelled = false;
  private lang: string | undefined;
  private texts: string[] = [];
  private work: Promise<void> = Promise.resolve();

  constructor(
    private readonly transcribe: (pcm: Float32Array, lang?: string) => Promise<Transcript>,
    /** The language of the note, unless it's to be detected. */
    lang?: string,
  ) {
    this.lang = lang === "auto" ? undefined : lang;
  }

  begin(): void {
    this.startedAt = performance.now();
    this.heardMs = 0;
  }

  hear(samples: Float32Array<ArrayBuffer>, rate: number): void {
    if (this.over) return;
    this.rate = rate;
    this.second ||= rate / samples.length;
    this.heardMs += (samples.length / rate) * 1000;
    this.blocks.push(samples);
    this.levels.push(Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length));
    if (this.blocks.length < PIECE_S * this.second) return;
    const pause = this.pause();
    if (pause) this.take(pause);
  }

  end(): void {
    if (this.over) return;
    this.over = true;
    // The browser can hold the sound back (it suspends audio it thinks nobody asked for), and the
    // recording may have started before anyone could listen.
    const missing = this.startedAt === null ? 0 : performance.now() - this.startedAt - this.heardMs;
    this.complete = this.heardMs > 0 && missing < LATE_S * 1000;
    if (this.complete) this.take(this.blocks.length);
    else this.cancel();
  }

  /** The whole note, or null when part of it wasn't heard. */
  async finish(): Promise<Transcript | null> {
    this.end();
    if (!this.complete) return null;
    await this.work;
    return { text: this.texts.join(" "), lang: this.lang };
  }

  /** The note isn't needed any more. */
  cancel(): void {
    this.over = true;
    this.cancelled = true;
    this.blocks = [];
    this.said = [];
  }

  /** How loud the speech in these blocks is. */
  private voice(levels: number[]): number {
    return [...levels].sort((a, b) => b - a)[Math.round(VOICE_S * this.second)] ?? 0;
  }

  /** Where the speaker paused, in blocks from the start, or null to go on listening. */
  private pause(): number | null {
    const width = Math.round(PAUSE_S * this.second);
    let at = 0;
    let quietest = Infinity;
    for (let i = Math.round(SHORTEST_S * this.second); i + width <= this.levels.length; i++) {
      const level = Math.max(...this.levels.slice(i, i + width));
      if (level < quietest) {
        quietest = level;
        at = i + Math.round(width / 2);
      }
    }
    const paused = quietest < this.voice(this.levels) * QUIET;
    return paused || this.blocks.length >= PATIENCE_S * this.second ? at : null;
  }

  /** Cut off the first `count` blocks and give Whisper what was said in them. Not the silence: it
   *  makes words up for that, and takes the note's language from them. */
  private take(count: number): void {
    const piece = { blocks: this.blocks.splice(0, count), levels: this.levels.splice(0, count) };
    this.said.push(...this.speech(piece));
    if (!this.said.length || (!this.over && this.said.length < ENOUGH_S * this.second)) return;
    this.give(this.said);
    this.said = [];
  }

  /** A piece without the silence at its ends, or nothing when nobody speaks in it. It's judged by
   *  itself: next to something loud earlier in the note, soft speech would pass for silence. */
  private speech({ blocks, levels }: Piece): Piece["blocks"] {
    // Speech has gaps, so in a long piece the quietest tenth is the room.
    if (levels.length >= SHORTEST_S * this.second)
      this.room = [...levels].sort((a, b) => a - b)[Math.floor(levels.length / 10)]!;
    const room = 2 * this.room;
    let inARow = 0;
    const spoken = levels.some((level) => {
      inARow = level > Math.max(SILENCE, room) ? inARow + 1 : 0;
      return inARow >= WORD_S * this.second;
    });
    if (!spoken) return [];
    const quiet = Math.max(SILENCE, Math.min(room, this.voice(levels) * QUIET));
    const loud = (level: number) => level > quiet;
    const from = levels.findIndex(loud);
    const margin = Math.round(MARGIN_S * this.second);
    const to = levels.length - [...levels].reverse().findIndex(loud);
    return blocks.slice(Math.max(0, from - margin), to + margin);
  }

  private give(blocks: Piece["blocks"]): void {
    const rate = this.rate;
    this.work = this.work.then(async () => {
      if (this.cancelled) return;
      const sound = new AudioBuffer({
        length: blocks.reduce((n, b) => n + b.length, 0),
        sampleRate: rate,
      });
      let at = 0;
      for (const block of blocks) {
        sound.copyToChannel(block, 0, at);
        at += block.length;
      }
      const { text, lang } = await this.transcribe(await toPcm16k(sound), this.lang);
      this.lang ??= lang;
      if (text.trim()) this.texts.push(text.trim());
    });
    this.work.catch(() => {}); // `finish` tells
  }
}
