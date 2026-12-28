/** What the detector can find, by the numbers it uses (the original COCO list, which has gaps). */
interface Name {
  one: string;
  many: string;
}

type Entry = [id: number, one: string, many?: string];

const GROUPS: [group: string, entries: Entry[]][] = [
  ["People", [[1, "person", "people"]]],
  [
    "On the move",
    [
      [3, "car"],
      [8, "truck"],
      [6, "bus", "buses"],
      [4, "motorcycle"],
      [2, "bicycle"],
      [7, "train"],
      [9, "boat"],
      [5, "aeroplane"],
      [10, "traffic light"],
      [13, "stop sign"],
      [14, "parking meter"],
      [11, "fire hydrant"],
    ],
  ],
  [
    "Animals",
    [
      [18, "dog"],
      [17, "cat"],
      [16, "bird"],
      [19, "horse"],
      [20, "sheep", "sheep"],
      [21, "cow"],
      [22, "elephant"],
      [23, "bear"],
      [24, "zebra"],
      [25, "giraffe"],
    ],
  ],
  [
    "Sport",
    [
      [37, "ball"],
      [43, "tennis racket"],
      [39, "baseball bat"],
      [40, "baseball glove"],
      [41, "skateboard"],
      [42, "surfboard"],
      [35, "pair of skis", "pairs of skis"],
      [36, "snowboard"],
      [34, "frisbee"],
      [38, "kite"],
    ],
  ],
  [
    "Carried",
    [
      [27, "backpack"],
      [31, "handbag"],
      [33, "suitcase"],
      [28, "umbrella"],
      [32, "tie"],
      [77, "phone"],
      [73, "laptop"],
      [84, "book"],
      [44, "bottle"],
    ],
  ],
  [
    "Food and table",
    [
      [47, "cup"],
      [46, "wine glass", "wine glasses"],
      [51, "bowl"],
      [48, "fork"],
      [49, "knife", "knives"],
      [50, "spoon"],
      [52, "banana"],
      [53, "apple"],
      [55, "orange"],
      [54, "sandwich", "sandwiches"],
      [56, "broccoli", "broccoli"],
      [57, "carrot"],
      [58, "hot dog"],
      [59, "pizza"],
      [60, "doughnut"],
      [61, "cake"],
    ],
  ],
  [
    "At home",
    [
      [62, "chair"],
      [63, "sofa"],
      [15, "bench", "benches"],
      [65, "bed"],
      [67, "table"],
      [64, "potted plant"],
      [86, "vase"],
      [85, "clock"],
      [72, "television"],
      [75, "remote control"],
      [74, "mouse", "mice"],
      [76, "keyboard"],
      [78, "microwave"],
      [79, "oven"],
      [80, "toaster"],
      [81, "sink"],
      [82, "fridge"],
      [70, "toilet"],
      [87, "pair of scissors", "pairs of scissors"],
      [88, "teddy bear"],
      [89, "hair dryer"],
      [90, "toothbrush", "toothbrushes"],
    ],
  ],
];

const KNOWN = new Map<number, Name>(
  GROUPS.flatMap(([, entries]) => entries.map(([id, one, many = `${one}s`]) => [id, { one, many }] as const)),
);

export const NAME_GROUPS: { group: string; labels: number[] }[] = GROUPS.map(([group, entries]) => ({
  group,
  labels: entries.map(([id]) => id),
}));

/** Kinds that people name together. Models mix up cars and trucks, so counts should ask for all. */
export const VEHICLES: readonly number[] = [3, 8, 6, 4];
export const ANIMALS: readonly number[] = NAME_GROUPS.find(({ group }) => group === "Animals")!.labels;

const TOGETHER: [labels: readonly number[], name: Name][] = [
  [VEHICLES, { one: "vehicle", many: "vehicles" }],
  [ANIMALS, { one: "animal", many: "animals" }],
];

/** Typed words get numbers from here, things marked with a box from `FIRST_MARKED`. */
export const FIRST_WORD = 1000;
export const FIRST_MARKED = 2000;

/** Names the viewer added: typed words and marked things. */
export type OwnNames = ReadonlyMap<number, string>;

export function nameOf(label: number, amount: number, own: OwnNames): string {
  const typed = own.get(label);
  if (typed) return typed;
  const name = KNOWN.get(label);
  if (!name) return amount === 1 ? "thing" : "things";
  return amount === 1 ? name.one : name.many;
}

/** `car 12`. A marked thing is the only one of its name, so it needs no number. */
export function titleOf(label: number, id: number, own: OwnNames): string {
  return label >= FIRST_MARKED ? nameOf(label, 1, own) : `${nameOf(label, 1, own)} ${id}`;
}

/** `a car`, `an umbrella`, `broccoli`. */
export function withArticle(label: number): string {
  const name = nameOf(label, 1, new Map());
  if (name === nameOf(label, 2, new Map()) && name !== "sheep") return name;
  return `${/^[aeiou]/.test(name) ? "an" : "a"} ${name}`;
}

/** `cars or dogs`; no labels means anything. */
export function listNames(labels: readonly number[], amount: number, own: OwnNames): string {
  if (labels.length === 0) return amount === 1 ? "thing" : "things";
  const together = TOGETHER.find(
    ([set]) => set.length === labels.length && set.every((label) => labels.includes(label)),
  );
  if (together) return amount === 1 ? together[1].one : together[1].many;
  const names = labels.map((label) => nameOf(label, amount, own));
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
}
