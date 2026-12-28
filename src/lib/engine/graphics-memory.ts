/** Bytes for one pixel of the formats that models use. Anything else counts as four. */
const PIXEL: Partial<Record<GPUTextureFormat, number>> = {
  r8unorm: 1,
  r16float: 2,
  rg16float: 4,
  rgba16float: 8,
  rgba32float: 16,
};

function sizeOf({ size, format }: GPUTextureDescriptor): number {
  const [width, height = 1, layers = 1] =
    Symbol.iterator in size ? [...size] : [size.width, size.height, size.depthOrArrayLayers];
  return width! * height * layers * (PIXEL[format] ?? 4);
}

/**
 * Adds up the graphics memory that everything in this worker asks for. The browser does not tell, so
 * this listens in when memory is taken and given back. Call it before a model is loaded.
 */
export function countGraphicsMemory(): () => number {
  let total = 0;
  if (!("GPUDevice" in globalThis)) return () => total;
  const sizes = new WeakMap<object, { bytes: number }>();
  const giveBack = (entry: { bytes: number } | undefined) => {
    total -= entry?.bytes ?? 0;
    if (entry) entry.bytes = 0;
  };
  // Some of it is never given back by name, only forgotten.
  const forgotten = new FinalizationRegistry<{ bytes: number }>(giveBack);
  const note = <T extends object>(taken: T, bytes: number): T => {
    const entry = { bytes };
    total += bytes;
    sizes.set(taken, entry);
    forgotten.register(taken, entry);
    return taken;
  };

  const { createBuffer, createTexture } = GPUDevice.prototype;
  GPUDevice.prototype.createBuffer = function (wish) {
    return note(createBuffer.call(this, wish), wish.size);
  };
  GPUDevice.prototype.createTexture = function (wish) {
    return note(createTexture.call(this, wish), sizeOf(wish));
  };
  for (const kind of [GPUBuffer, GPUTexture]) {
    const { destroy } = kind.prototype;
    kind.prototype.destroy = function (this: GPUBuffer & GPUTexture) {
      giveBack(sizes.get(this));
      return destroy.call(this);
    };
  }
  return () => total;
}
