import { GRID } from "./protocol";

/** Splits interleaved red, green, blue, alpha bytes into three planes of 0 to 1. */
export function toPlanes(pixels: Uint8ClampedArray, planes: Float32Array): void {
  const count = planes.length / 3;
  for (let i = 0, p = 0; i < count; i++, p += 4) {
    planes[i] = pixels[p]! / 255;
    planes[i + count] = pixels[p + 1]! / 255;
    planes[i + 2 * count] = pixels[p + 2]! / 255;
  }
}

/** Averages the planes into the small colour grid, looking at every second pixel. */
export function toGrid(planes: Float32Array, size: number): Float32Array<ArrayBuffer> {
  const grid = new Float32Array(GRID.columns * GRID.rows * 3);
  // Not every size can be divided evenly, so some cells hold a few pixels more than others.
  const amounts = new Uint32Array(GRID.columns * GRID.rows);
  const [w, h, plane] = [size / GRID.columns, size / GRID.rows, size * size];
  for (let y = 0; y < size; y += 2) {
    const row = Math.floor(y / h) * GRID.columns;
    for (let x = 0; x < size; x += 2) {
      const cell = row + Math.floor(x / w);
      const i = y * size + x;
      grid[cell * 3]! += planes[i]!;
      grid[cell * 3 + 1]! += planes[i + plane]!;
      grid[cell * 3 + 2]! += planes[i + 2 * plane]!;
      amounts[cell]! += 1;
    }
  }
  return grid.map((sum, i) => sum / amounts[Math.floor(i / 3)]!);
}

/** Does with a canvas what `GraphicsPreparer` does on the graphics card. */
export class ProcessorPreparer {
  readonly planes: Float32Array<ArrayBuffer>;
  readonly #size: number;
  readonly #canvas: OffscreenCanvasRenderingContext2D;

  constructor(size: number) {
    this.#size = size;
    this.planes = new Float32Array(3 * size * size);
    const canvas = new OffscreenCanvas(size, size).getContext("2d", { willReadFrequently: true, alpha: false });
    if (!canvas) throw new Error("This browser cannot read video frames in the background.");
    this.#canvas = canvas;
  }

  /** Fills `planes` from the frame. */
  prepare(frame: VideoFrame): void {
    this.#canvas.drawImage(frame, 0, 0, this.#size, this.#size);
    toPlanes(this.#canvas.getImageData(0, 0, this.#size, this.#size).data, this.planes);
  }

  readGrid(): Float32Array<ArrayBuffer> {
    return toGrid(this.planes, this.#size);
  }
}
