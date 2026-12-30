import type { Backend } from "./protocol";

/**
 * Every model file the app can load, pinned to an exact version. `bytes` is checked after the
 * download, so a truncated or replaced file is noticed instead of giving strange answers.
 *
 * Two files of the detector's repository load without an error and then find nothing at all:
 * `model_fp16.onnx` and `model_q4f16.onnx`. Do not add them.
 */
export interface ModelFile {
  url: string;
  bytes: number;
}

const hub = (repo: string, version: string, path: string) =>
  `https://huggingface.co/${repo}/resolve/${version}/${path}`;

const RF_DETR = ["onnx-community/rfdetr_nano-ONNX", "eae21cee0687a91bcf9fa071605c48d7705d2d91"] as const;
const OWL = ["onnx-community/owlv2-base-patch16-ensemble-ONNX", "7516a13d8548c538079085d51907b8921e490dc8"] as const;
const DINO = ["onnx-community/dinov2-small-ONNX", "08c606e3123472a388efa59181b677d428f69bbd"] as const;
const EDGE_TAM = [
  "litert-community/MediaPipe-MaskTracker-EdgeTAM",
  "c9daf43c6af40a0670c414c0173218f5c67d0ab5",
] as const;

/** RF-DETR nano: 80 everyday things. */
export const DETECTOR = {
  /** Small and quick to load. Boxes are a little less exact. */
  quick: { url: hub(...RF_DETR, "onnx/model_q4.onnx"), bytes: 25_036_973 },
  /** The full model. */
  exact: { url: hub(...RF_DETR, "onnx/model.onnx"), bytes: 108_074_865 },
  /** For computers without a usable graphics card. */
  processor: { url: hub(...RF_DETR, "onnx/model_quantized.onnx"), bytes: 28_826_010 },
} satisfies Record<string, ModelFile>;

/** The file that this way of running the detector needs. */
export const detectorFile = ({ backend, exact }: { backend: Backend; exact: boolean }): ModelFile =>
  backend === "processor" ? DETECTOR.processor : exact ? DETECTOR.exact : DETECTOR.quick;

/** The detector looks at a square picture of this many pixels. */
export const DETECTOR_SIZE = 384;

/** OWLv2: finds typed words. */
export const WORDS = {
  model: { url: hub(...OWL, "onnx/model_q4f16.onnx"), bytes: 128_428_312 },
  tokenizer: hub(...OWL, "tokenizer.json"),
  tokenizerConfig: hub(...OWL, "tokenizer_config.json"),
  size: 960,
  mean: [0.48145466, 0.4578275, 0.40821073],
  spread: [0.26862954, 0.26130258, 0.27577711],
} as const;

/** EdgeTAM: follows a thing the viewer drew a box around. */
export const MARKER: ModelFile = { url: hub(...EDGE_TAM, "edgetam_S512_m2_fp16.task"), bytes: 36_718_439 };

/** DINOv2 small: tells whether two cut-outs show the same thing, to find it again after a cut. */
export const LOOKS = {
  model: { url: hub(...DINO, "onnx/model_q4.onnx"), bytes: 16_861_104 },
  size: 224,
  mean: [0.485, 0.456, 0.406],
  spread: [0.229, 0.224, 0.225],
} as const;

export const megabytes = (bytes: number) => Math.round(bytes / 1_000_000);

/** How much of something has arrived, such as `12 of 25 MB`. */
export const amountOf = (share: number, bytes: number) => `${megabytes(share * bytes)} of ${megabytes(bytes)} MB`;
