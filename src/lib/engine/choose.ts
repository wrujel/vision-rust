import type { Choice, FromDetector, ToDetector } from "./protocol";
import { isKept, NO_CONNECTION } from "./download";
import { Helper, type Status } from "./helper";
import { detectorFile } from "./models";
import { openModel } from "./open-model";
import { takeCulprit, Trial } from "./trial";

export type { Choice } from "./protocol";
export type DetectorHelper = Helper<ToDetector, FromDetector>;
export type DetectorAnswer = Extract<FromDetector, { type: "answer" }>;

export interface Running extends Choice {
  helper: DetectorHelper;
  /** Name of the graphics card, or empty. */
  card: string;
  /** Time per frame, measured on the test photo. */
  milliseconds: number;
  /** The least this has ever taken on this computer. If it is slow now, something else is using it. */
  usual: number;
}

interface Memory extends Partial<Choice> {
  /** The least milliseconds per frame that each way of running the detector has ever taken here. */
  best?: Record<string, number>;
  /** The ways of running the detector that the page did not survive. */
  fatal?: string[];
}

/** Faster than this is good enough: about ten answers a second. */
const GOOD_ENOUGH = 100;
/** What stands under number 1 may praise a way that closed the page a moment later. */
const REMEMBERED = "vision-rust:detector:2";
const CLOSED =
  "The browser closed this page the last time, most likely because memory ran out. Closing other tabs can help.";

const PROCESSOR: Choice = { backend: "processor", exact: false, light: false };
/** For phones. */
const LIGHT: Choice = { backend: "processor", exact: false, light: true };
/** For graphics cards. */
export const QUICK: Choice = { backend: "graphics", exact: false, light: false };
export const EXACT: Choice = { backend: "graphics", exact: true, light: false };

const nameOf = ({ backend, exact, light }: Choice) => `${backend}${exact ? ", exact" : ""}${light ? ", light" : ""}`;

/** Phones and tablets. A page gets little memory there, and what it fetches may cost money. */
const isHandheld = () => globalThis.matchMedia?.("(pointer: coarse)").matches ?? false;

/** iPhones and iPads, where every browser is Safari inside. A Mac has no touch screen. */
const isAppleHandheld = () => navigator.maxTouchPoints > 1 && navigator.vendor.startsWith("Apple");

/**
 * Which ways of running the detector are worth trying here, best guess first.
 *
 * A phone begins with the small model. The others come after it for the case that it does not run, or before
 * it when the viewer has chosen the graphics card. A note without a word about the small model is from before
 * there was one, when the page itself chose the card.
 */
export function candidates(hasGraphics: boolean, exact: boolean, remembered: Partial<Choice>): Choice[] {
  const card = !hasGraphics ? [] : exact ? [EXACT, QUICK] : [QUICK];
  if (isHandheld()) {
    const wantsCard = remembered.backend === "graphics" && remembered.light === false;
    return wantsCard ? [...card, LIGHT, PROCESSOR] : [LIGHT, ...card, PROCESSOR];
  }
  return remembered.backend === "processor" ? [PROCESSOR, ...card] : [...card, PROCESSOR];
}

/** A graphics card that is only imitated in software is slower than the processor itself. */
export async function hasGraphicsCard(gpu: GPU | undefined = navigator.gpu): Promise<boolean> {
  try {
    const adapter = await gpu?.requestAdapter({ powerPreference: "high-performance" });
    return Boolean(adapter) && !adapter!.info.isFallbackAdapter;
  } catch {
    return false;
  }
}

function recall(): Memory {
  try {
    return JSON.parse(localStorage.getItem(REMEMBERED) ?? "{}") as Memory;
  } catch {
    return {};
  }
}

function note(news: Memory): void {
  try {
    localStorage.setItem(REMEMBERED, JSON.stringify({ ...recall(), ...news }));
  } catch {
    // A private window may refuse. The next visit simply measures again.
  }
}

/** The next visit begins with this one. */
export function remember({ backend, exact, light }: Choice): void {
  note({ backend, exact, light });
}

/** Lets the page start this way by itself again. */
function trustAgain(name: string): void {
  const { fatal = [] } = recall();
  if (fatal.includes(name)) note({ fatal: fatal.filter((known) => known !== name) });
}

/**
 * Whether a way of running the detector may bring the whole page down. Then only the viewer can start it.
 *
 * On an iPhone or iPad the graphics card counts as such. The runtime for it has functions so large that
 * Safari's compiler can take gigabytes for them, at least in iOS 26, and then the page is closed. Some
 * devices get by, so where it has worked once it is trusted. The runtime for the processor is fine. See
 * https://bugs.webkit.org/show_bug.cgi?id=304810 and https://github.com/microsoft/onnxruntime/issues/26827.
 */
function isRisky(choice: Choice): boolean {
  const { backend, fatal = [] } = recall();
  if (fatal.includes(nameOf(choice))) return true;
  return choice.backend === "graphics" && backend !== "graphics" && isAppleHandheld();
}

/** Whether the page leaves a graphics card alone that it could try. */
export const avoidsCard = () => isRisky(QUICK);

/** Notes how quick something was just now, and tells how quick it has ever been on this computer. */
export function usualTime({ card, milliseconds, ...choice }: Omit<Running, "helper" | "usual">): number {
  const name = card ? `${card}${choice.exact ? ", exact" : ""}` : nameOf(choice);
  const { best = {} } = recall();
  const usual = Math.min(milliseconds, best[name] ?? milliseconds);
  note({ best: { ...best, [name]: usual } });
  return usual;
}

/** Gets every answer together with the helper that gave it: two can run while one replaces the other. */
export type OnAnswer = (answer: DetectorAnswer, from: DetectorHelper) => void;

export type StartHelper = (choice: Choice, onStatus: (status: Status) => void, onAnswer: OnAnswer) => Promise<Running>;

/** Starts one detector and waits until it has passed the test photo. */
export const startDetector: StartHelper = (choice, onStatus, onAnswer) =>
  new Promise((resolve, reject) => {
    const trial = new Trial(nameOf(choice));
    const helper: DetectorHelper = new Helper(openModel("detector", choice.backend === "graphics"), {
      onStatus(status) {
        if (status.state === "failed") trial.end();
        onStatus(status);
        if (status.state === "failed") {
          helper.stop();
          reject(new Error(status.message));
        }
      },
      onMessage(message) {
        if (message.type === "ready") {
          trial.pass();
          trustAgain(nameOf(choice));
          const running = { ...choice, card: message.card, milliseconds: message.milliseconds };
          resolve({ ...running, helper, usual: usualTime(running) });
        } else {
          onAnswer(message, helper);
        }
      },
    });
    helper.send({ type: "start", ...choice });
  });

/**
 * Finds the detector that suits this computer: the first one that works and is quick enough, or
 * else the quickest that works. A graphics card that was quick enough before is only busy with
 * something else, and will be quick again. What was chosen is remembered for the next visit.
 *
 * A phone takes the first one that works. To compare, it would have to fetch a second one and hold both.
 */
export async function chooseDetector(
  exact: boolean,
  hasGraphics: boolean,
  onStatus: (status: Status) => void,
  onAnswer: OnAnswer,
  start: StartHelper = startDetector,
): Promise<Running> {
  const culprit = takeCulprit();
  if (culprit) note({ fatal: [...new Set([...(recall().fatal ?? []), culprit])] });
  const all = candidates(hasGraphics, exact, recall());
  const safe = all.filter((choice) => !isRisky(choice));

  let best: Running | null = null;
  let problem = safe.length > 0 ? "This browser cannot run the detector." : CLOSED;
  let isOffline = false;
  for (const choice of safe) {
    // Over a dead line no other file would arrive either. But the browser may have kept one.
    if (isOffline && !(await isKept(detectorFile(choice)))) continue;
    try {
      const running = await start(choice, onStatus, onAnswer);
      if (!best || running.milliseconds < best.milliseconds) {
        best?.helper.stop();
        best = running;
      } else {
        running.helper.stop();
      }
      const isBusyCard = running.backend === "graphics" && running.usual <= GOOD_ENOUGH;
      if (isHandheld() || best.milliseconds <= GOOD_ENOUGH || (best === running && isBusyCard)) break;
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
      isOffline ||= problem === NO_CONNECTION;
    }
  }
  if (!best) {
    // It stops here, because a page that starts again by itself would be closed again and again. When the
    // viewer asks for it, the first one for the processor gets another chance: it needs the least memory.
    trustAgain(nameOf(all.find(({ backend }) => backend === "processor")!));
    throw new Error(problem);
  }
  // One that only stands in for a file that did not arrive is no choice for the next visit.
  if (!isOffline) remember(best);
  onStatus({ state: "ready" });
  return best;
}
