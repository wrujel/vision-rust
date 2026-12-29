import type { Backend, FromDetector, ToDetector } from "./protocol";
import { Helper, type Status } from "./helper";
import { openModel } from "./open-model";

export type DetectorHelper = Helper<ToDetector, FromDetector>;
export type DetectorAnswer = Extract<FromDetector, { type: "answer" }>;

export interface Choice {
  backend: Backend;
  exact: boolean;
}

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
}

/** Faster than this is good enough: about ten answers a second. */
const GOOD_ENOUGH = 100;
const REMEMBERED = "vision-rust:detector:1";

/** Which ways of running the detector are worth trying here, best guess first. */
export function candidates(hasGraphics: boolean, exact: boolean, remembered: Partial<Choice>): Choice[] {
  const list: Choice[] = [];
  if (hasGraphics) list.push({ backend: "graphics", exact });
  if (hasGraphics && exact) list.push({ backend: "graphics", exact: false });
  list.push({ backend: "processor", exact: false });
  return list.toSorted((a, b) => Number(b.backend === remembered.backend) - Number(a.backend === remembered.backend));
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
export function remember({ backend, exact }: Choice): void {
  note({ backend, exact });
}

/** Notes how quick something was just now, and tells how quick it has ever been on this computer. */
export function usualTime({ backend, exact, card, milliseconds }: Omit<Running, "helper" | "usual">): number {
  const name = `${card || backend}${exact ? ", exact" : ""}`;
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
    const helper: DetectorHelper = new Helper(openModel("detector", choice.backend === "graphics"), {
      onStatus(status) {
        onStatus(status);
        if (status.state === "failed") {
          helper.stop();
          reject(new Error(status.message));
        }
      },
      onMessage(message) {
        if (message.type === "ready") {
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
 */
export async function chooseDetector(
  exact: boolean,
  hasGraphics: boolean,
  onStatus: (status: Status) => void,
  onAnswer: OnAnswer,
  start: StartHelper = startDetector,
): Promise<Running> {
  let best: Running | null = null;
  let problem = "This browser cannot run the detector.";
  for (const choice of candidates(hasGraphics, exact, recall())) {
    try {
      const running = await start(choice, onStatus, onAnswer);
      if (!best || running.milliseconds < best.milliseconds) {
        best?.helper.stop();
        best = running;
      } else {
        running.helper.stop();
      }
      const isBusyCard = running.backend === "graphics" && running.usual <= GOOD_ENOUGH;
      if (best.milliseconds <= GOOD_ENOUGH || (best === running && isBusyCard)) break;
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
  }
  if (!best) throw new Error(problem);
  remember(best);
  onStatus({ state: "ready" });
  return best;
}
