const two = (n: number) => String(n).padStart(2, "0");

/** `0:07`, `12:34` or `1:02:03`. */
export function clock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const [h, m, s] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200];

/** Round moments to write along a timeline from one time to another, at most about `most` of them. */
export function ticks(from: number, to: number, most: number): number[] {
  const length = to - from;
  if (!(length > 0) || !Number.isFinite(length)) return [];
  const step = STEPS.find((s) => length / s <= most) ?? Math.ceil(length / most / 3600) * 3600;
  const first = Math.ceil(from / step);
  return Array.from({ length: Math.floor(to / step) - first + 1 }, (_, i) => (first + i) * step);
}
