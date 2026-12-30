import { openNote, type Heard, type OpenNote } from "./speech";
import type { SpeechLanguage } from "./speech-packs";

/** Sound goes to the model this many seconds at a time. */
const PIECE_S = 1;
/** How much of the recording may be missing, for what was on its way when it stopped. */
const LATE_S = 0.5;

/** A transcribed note and the language it was spoken in (a code such as "pl"). */
export interface Transcript extends Partial<Heard> {
  text: string;
  lang?: string;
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
 * A note turned into text piece by piece. Given the sound while it is being spoken, only its last
 * few seconds are left to do after Stop. That sound is a copy: when anything goes wrong with it,
 * the recording is there to transcribe instead.
 */
export class LiveTranscript implements SoundListener {
  /** Sound not yet with the model: whole pieces, and the one being filled. */
  private pieces: Float32Array<ArrayBuffer>[] = [];
  private filling: Float32Array<ArrayBuffer>[] = [];
  private filled = 0;
  private rate = 1;
  private startedAt: number | null = null;
  private heardMs = 0;
  /** Every second of the recording was heard. */
  private complete = false;
  private over = false;
  private cancelled = false;
  private readonly note: Promise<OpenNote>;
  /** Gives the model the pieces, one after another. */
  private work: Promise<void>;

  /** Gets the model ready at once, so it's there when the first words are. */
  constructor(private readonly lang: SpeechLanguage) {
    this.note = openNote(lang);
    this.work = this.note.then(() => {});
    this.work.catch(() => {}); // `finish` tells
  }

  begin(): void {
    this.startedAt = performance.now();
    this.heardMs = 0;
  }

  hear(samples: Float32Array<ArrayBuffer>, rate: number): void {
    if (this.over) return;
    this.rate = rate;
    this.heardMs += (samples.length / rate) * 1000;
    this.filling.push(samples);
    this.filled += samples.length;
    if (this.filled >= PIECE_S * rate) this.give();
  }

  end(): void {
    if (this.over) return;
    this.over = true;
    // The browser can hold the sound back (it suspends audio it thinks nobody asked for), and the
    // recording may have started before anyone could listen.
    const missing = this.startedAt === null ? 0 : performance.now() - this.startedAt - this.heardMs;
    this.complete = this.heardMs > 0 && missing < LATE_S * 1000;
    if (this.complete) this.give();
    else this.cancel();
  }

  /** The whole note, or null when part of it wasn't heard. */
  async finish(): Promise<Transcript | null> {
    this.end();
    if (!this.complete) return null;
    await this.work;
    return { ...(await (await this.note).finish()), lang: this.lang.code };
  }

  /** The note isn't needed any more. */
  cancel(): void {
    if (this.cancelled) return;
    this.over = true;
    this.cancelled = true;
    this.pieces = [];
    this.filling = [];
    this.note.then((note) => note.drop()).catch(() => {});
  }

  /** The sound so far is a piece for the model. */
  private give(): void {
    const piece = new Float32Array(this.filled);
    let at = 0;
    for (const block of this.filling) {
      piece.set(block, at);
      at += block.length;
    }
    this.filling = [];
    this.filled = 0;
    this.pieces.push(piece);
    // The next piece goes out when the model is done with this one, so cancelling stops it there.
    this.work = this.work.then(async () => {
      const next = this.pieces.shift();
      if (next) await (await this.note).hear(next, this.rate);
    });
    this.work.catch(() => {});
  }
}
