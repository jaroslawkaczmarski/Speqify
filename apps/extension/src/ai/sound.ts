/** The rate the speech model hears at. */
export const RATE = 16_000;

/** How sharply sound the lower rate can't hold is cut off: zero crossings of the filter on each
 *  side. */
const REACH = 16;

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/**
 * Brings sound to 16 kHz while it is still coming in, with no seam between its pieces. A page
 * could have its audio context do this, but Firefox takes the microphone only at its own rate.
 */
export class Resampler {
  /** For each place an output sample can fall between two input samples: the weights of the input
   *  samples around it (a windowed sinc). */
  private readonly weights: Float32Array[];
  /** Input samples per output sample, as the fraction step / weights.length. */
  private readonly step: number;
  private readonly half: number;
  /** Input still needed. The next output sample is `part` / weights.length after sample `at`. */
  private input: Float32Array;
  private at: number;
  private part = 0;

  constructor(rate: number) {
    const shared = gcd(RATE, Math.round(rate));
    this.step = Math.round(rate) / shared;
    const parts = RATE / shared;
    const cut = Math.min(1, RATE / rate);
    this.half = Math.ceil(REACH / cut);
    this.weights = Array.from({ length: parts }, (_, part) => {
      const w = Float32Array.from({ length: 2 * this.half }, (_, i) => {
        const x = i - this.half + 1 - part / parts;
        const sinc = x === 0 ? 1 : Math.sin(Math.PI * cut * x) / (Math.PI * cut * x);
        return sinc * Math.cos((Math.PI * x) / (2 * this.half)) ** 2;
      });
      const sum = w.reduce((a, b) => a + b);
      return w.map((v) => v / sum);
    });
    this.input = new Float32Array(this.half);
    this.at = this.half;
  }

  /** The next piece of sound, as far as it can be brought to 16 kHz already. */
  add(samples: Float32Array): Float32Array {
    const input = new Float32Array(this.input.length + samples.length);
    input.set(this.input);
    input.set(samples, this.input.length);
    const { weights, step, half } = this;
    const out: number[] = [];
    for (; this.at + half < input.length; ) {
      const w = weights[this.part]!;
      const from = this.at - half + 1;
      let sum = 0;
      for (let i = 0; i < w.length; i++) sum += w[i]! * input[from + i]!;
      out.push(sum);
      this.part += step;
      this.at += Math.floor(this.part / weights.length);
      this.part %= weights.length;
    }
    const done = Math.min(input.length, this.at - half + 1);
    this.input = input.slice(done);
    this.at -= done;
    return Float32Array.from(out);
  }

  /** What was waiting for the sound after it. */
  end(): Float32Array {
    return this.add(new Float32Array(this.half));
  }
}

/** The sound of a recording, mono at the speech model's rate. Only a page can do
 *  this: workers have no audio. */
export async function soundOf(blob: Blob): Promise<Float32Array<ArrayBuffer>> {
  // decodeAudioData brings the sound to its context's rate.
  const ctx = new OfflineAudioContext(1, 1, RATE);
  const sound = await ctx.decodeAudioData(await blob.arrayBuffer());
  const mono = sound.getChannelData(0).slice();
  for (let c = 1; c < sound.numberOfChannels; c++)
    sound.getChannelData(c).forEach((x, i) => (mono[i]! += x));
  return sound.numberOfChannels > 1 ? mono.map((x) => x / sound.numberOfChannels) : mono;
}
