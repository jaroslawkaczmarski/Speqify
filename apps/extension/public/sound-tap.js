// Runs on the browser's audio thread: passes the microphone's sound on to the panel, about 40 ms
// at a time, for the transcription that starts while the user is still talking (src/ai/live.ts).
const BLOCK = 2048;

registerProcessor(
  "sound-tap",
  class extends AudioWorkletProcessor {
    block = new Float32Array(BLOCK);
    filled = 0;

    process([input]) {
      // No channel means silence, which counts too: the sound must stay as long as the recording.
      if (input[0]) this.block.set(input[0], this.filled);
      this.filled += input[0]?.length ?? 128;
      if (this.filled >= BLOCK) {
        this.port.postMessage(this.block, [this.block.buffer]);
        this.block = new Float32Array(BLOCK);
        this.filled = 0;
      }
      return true;
    }
  },
);
