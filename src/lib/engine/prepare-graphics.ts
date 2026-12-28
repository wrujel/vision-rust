import { GRID } from "./protocol";

export interface PictureNeeds {
  /** The model looks at a square of this many pixels. */
  size: number;
  /** Colours become (value - mean) / spread. Leave both out for plain 0 to 1. */
  mean?: readonly number[];
  spread?: readonly number[];
  /** Keep the picture's shape and fill the rest with grey, instead of stretching it. */
  keepShape?: boolean;
  half?: boolean;
}

const GREY = 0.5;

const numbers = (values: readonly number[]) => values.map((v) => v.toFixed(8)).join(", ");

/** Shrinks the video frame straight into the model's input. Red, green and blue go one after another. */
function pictureShader({ size, mean = [0, 0, 0], spread = [1, 1, 1], half }: PictureNeeds): string {
  const type = half ? "f16" : "f32";
  return `${half ? "enable f16;" : ""}
    @group(0) @binding(0) var picture: texture_external;
    @group(0) @binding(1) var smooth_sampler: sampler;
    @group(0) @binding(2) var<storage, read_write> tensor: array<${type}>;
    @group(0) @binding(3) var<uniform> stretch: vec2f;

    @compute @workgroup_size(8, 8)
    fn main(@builtin(global_invocation_id) id: vec3u) {
      if (id.x >= ${size}u || id.y >= ${size}u) { return; }
      let at = (vec2f(id.xy) + 0.5) / ${size}.0 * stretch;
      var colour = vec3f(${GREY});
      if (at.x <= 1.0 && at.y <= 1.0) {
        colour = textureSampleBaseClampToEdge(picture, smooth_sampler, at).rgb;
      }
      colour = (colour - vec3f(${numbers(mean)})) / vec3f(${numbers(spread)});
      let i = id.y * ${size}u + id.x;
      tensor[i] = ${type}(colour.r);
      tensor[i + ${size * size}u] = ${type}(colour.g);
      tensor[i + ${2 * size * size}u] = ${type}(colour.b);
    }`;
}

/** Averages the prepared picture into the small colour grid. */
function gridShader(size: number): string {
  const [w, h] = [size / GRID.columns, size / GRID.rows];
  return `
    @group(0) @binding(0) var<storage, read> tensor: array<f32>;
    @group(0) @binding(1) var<storage, read_write> grid: array<f32>;

    @compute @workgroup_size(4, 4)
    fn main(@builtin(global_invocation_id) id: vec3u) {
      if (id.x >= ${GRID.columns}u || id.y >= ${GRID.rows}u) { return; }
      var sum = vec3f(0.0);
      // Every second pixel is plenty for an average.
      for (var y = 0u; y < ${h}u; y += 2u) {
        for (var x = 0u; x < ${w}u; x += 2u) {
          let i = (id.y * ${h}u + y) * ${size}u + id.x * ${w}u + x;
          sum += vec3f(tensor[i], tensor[i + ${size * size}u], tensor[i + ${2 * size * size}u]);
        }
      }
      let mean = sum / ${(h / 2) * (w / 2)}.0;
      let cell = (id.y * ${GRID.columns}u + id.x) * 3u;
      grid[cell] = mean.r;
      grid[cell + 1u] = mean.g;
      grid[cell + 2u] = mean.b;
    }`;
}

/** Turns video frames into model input without them ever leaving the graphics card. */
export class GraphicsPreparer {
  readonly tensor: GPUBuffer;
  readonly #device: GPUDevice;
  readonly #needs: PictureNeeds;
  readonly #picture: GPUComputePipeline;
  readonly #sampler: GPUSampler;
  readonly #stretch: GPUBuffer;
  readonly #grid: { pipeline: GPUComputePipeline; cells: GPUBuffer; back: GPUBuffer; group: GPUBindGroup } | null;

  private constructor(
    device: GPUDevice,
    needs: PictureNeeds,
    picture: GPUComputePipeline,
    grid: GPUComputePipeline | null,
  ) {
    const { STORAGE, COPY_SRC, COPY_DST, MAP_READ, UNIFORM } = GPUBufferUsage;
    this.#device = device;
    this.#needs = needs;
    this.#picture = picture;
    this.#sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
    this.#stretch = device.createBuffer({ size: 16, usage: UNIFORM | COPY_DST });
    const bytes = 3 * needs.size * needs.size * (needs.half ? 2 : 4);
    this.tensor = device.createBuffer({
      size: Math.ceil(bytes / 16) * 16,
      usage: STORAGE | COPY_SRC | COPY_DST,
    });
    if (grid) {
      const size = GRID.columns * GRID.rows * 3 * 4;
      const cells = device.createBuffer({ size, usage: STORAGE | COPY_SRC });
      this.#grid = {
        pipeline: grid,
        cells,
        back: device.createBuffer({ size, usage: MAP_READ | COPY_DST }),
        group: device.createBindGroup({
          layout: grid.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: this.tensor } },
            { binding: 1, resource: { buffer: cells } },
          ],
        }),
      };
    } else {
      this.#grid = null;
    }
  }

  static async create(device: GPUDevice, needs: PictureNeeds, withGrid: boolean): Promise<GraphicsPreparer> {
    const build = (code: string) =>
      device.createComputePipelineAsync({
        layout: "auto",
        compute: { module: device.createShaderModule({ code }), entryPoint: "main" },
      });
    const [picture, grid] = await Promise.all([
      build(pictureShader(needs)),
      withGrid ? build(gridShader(needs.size)) : null,
    ]);
    return new GraphicsPreparer(device, needs, picture, grid);
  }

  /** Fills `tensor` from the frame. The frame can be closed right after this returns. */
  prepare(frame: VideoFrame): void {
    const { displayWidth: width, displayHeight: height } = frame;
    const longest = Math.max(width, height);
    const stretch = this.#needs.keepShape ? [longest / width, longest / height] : [1, 1];
    this.#device.queue.writeBuffer(this.#stretch, 0, new Float32Array(stretch));

    const encoder = this.#device.createCommandEncoder();
    const picture = encoder.beginComputePass();
    picture.setPipeline(this.#picture);
    picture.setBindGroup(
      0,
      this.#device.createBindGroup({
        layout: this.#picture.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.#device.importExternalTexture({ source: frame }) },
          { binding: 1, resource: this.#sampler },
          { binding: 2, resource: { buffer: this.tensor } },
          { binding: 3, resource: { buffer: this.#stretch } },
        ],
      }),
    );
    const groups = Math.ceil(this.#needs.size / 8);
    picture.dispatchWorkgroups(groups, groups);
    picture.end();

    if (this.#grid) {
      const pass = encoder.beginComputePass();
      pass.setPipeline(this.#grid.pipeline);
      pass.setBindGroup(0, this.#grid.group);
      pass.dispatchWorkgroups(Math.ceil(GRID.columns / 4), Math.ceil(GRID.rows / 4));
      pass.end();
      encoder.copyBufferToBuffer(this.#grid.cells, 0, this.#grid.back, 0, this.#grid.cells.size);
    }
    this.#device.queue.submit([encoder.finish()]);
  }

  /** The colour grid of the last prepared frame. */
  async readGrid(): Promise<Float32Array<ArrayBuffer>> {
    if (!this.#grid) return new Float32Array();
    const { back } = this.#grid;
    await back.mapAsync(GPUMapMode.READ);
    const grid = new Float32Array(back.getMappedRange().slice(0));
    back.unmap();
    return grid;
  }
}
