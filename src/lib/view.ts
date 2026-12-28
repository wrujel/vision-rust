/** The part of a video that the timeline shows, in seconds. */
export interface View {
  from: number;
  to: number;
}

/** Pixels for one second of a long video. With less room, threads that pass each other run together. */
const SECOND = 10;
/** A narrow screen still shows this many seconds. */
const LEAST = 60;
/** A video that is only this much longer than a page is shown whole. */
const STRETCH = 1.5;
/** After turning the page, this share of it still shows what came before. */
const BEFORE = 0.25;

/**
 * Chooses what the timeline shows. A short video is shown whole. A long one is shown in pages: a page
 * stays until `now` leaves it, so nothing slides away under the pointer. Returns `view` itself while
 * nothing changes. `isOpen` is for a camera, whose end moves on.
 */
export function follow(view: View, now: number, end: number, width: number, isOpen: boolean): View {
  const length = Math.max(LEAST, width / SECOND);
  let from = 0;
  let to = end;
  if (end > length * STRETCH) {
    const isSamePage = Math.abs(view.to - view.from - length) < 1e-6;
    if (isSamePage && now >= view.from && now < view.to) return view;
    from = Math.max(0, now - length * BEFORE);
    if (!isOpen) from = Math.min(from, end - length);
    to = from + length;
  }
  return view.from === from && view.to === to ? view : { from, to };
}
