/** What WebGPU offers here: nothing, or a GPU with or without 16-bit float shaders.
 *  `navigator.gpu` alone isn't enough: browsers expose it while returning no adapter
 *  (blocklisted GPU, Linux without WebGPU), and loading a model on "webgpu" then fails instead
 *  of running on the CPU. Many GPUs (and Chrome on Linux) lack "shader-f16"; an fp16 model
 *  then loads but fails on its first run ("requires f16 but the device does not support it"). */
export type GpuSupport = "none" | "f32" | "f16";

let gpuSupport: Promise<GpuSupport> | null = null;
export function webGpuSupport(): Promise<GpuSupport> {
  gpuSupport ??= (async () => {
    type Adapter = { features: { has(name: string): boolean } };
    type WithGpu = Navigator & { gpu?: { requestAdapter(): Promise<Adapter | null> } };
    const gpu = (globalThis.navigator as WithGpu | undefined)?.gpu;
    if (!gpu) return "none";
    try {
      const adapter = await gpu.requestAdapter();
      if (!adapter) return "none";
      return adapter.features.has("shader-f16") ? "f16" : "f32";
    } catch {
      return "none";
    }
  })();
  return gpuSupport;
}
