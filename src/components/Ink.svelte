<script lang="ts">
  import { titleOf } from "../lib/names";
  import { paintMark, paintPattern, paintThings } from "../lib/paint";
  import type { Session } from "../lib/session.svelte";

  let { session }: { session: Session } = $props();
  let canvas: HTMLCanvasElement;

  /**
   * Milliseconds between two paintings. Some screens show 240 pictures a second, but no video does,
   * and every painting costs time on the graphics card that the detector could use.
   */
  const RHYTHM = 12;

  $effect(() => {
    const context = canvas.getContext("2d")!;
    const font = `600 12px ${getComputedStyle(canvas).fontFamily}`;
    let request = 0;
    let paintedAt = 0;
    /** What the last painting showed. Painting the same again would only cost battery. */
    let drawn: unknown[] = [];

    const paint = (width: number, height: number) => {
      const scale = devicePixelRatio;
      if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
      }
      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.clearRect(0, 0, width, height);
      const sheet = { context, width, height, font };
      if (session.still) context.drawImage(session.still, 0, 0, width, height);
      paintThings(sheet, session.look(), session.trails, {
        inkOf: (label) => session.inkOf(label),
        titleOf: (label, id) => titleOf(label, id, session.ownNames),
      });
      for (const pattern of session.patterns) {
        const count = session.report.counts.find((one) => one.pattern === pattern.id);
        paintPattern(sheet, pattern, count, pattern.id === session.selected);
      }
      if (session.marking) paintMark(sheet, session.marking);
    };

    const follow = (now: number) => {
      request = requestAnimationFrame(follow);
      const { clientWidth: width, clientHeight: height } = canvas;
      if (now - paintedAt < RHYTHM || width === 0 || document.hidden) return;
      const { answers, report, patterns, selected, marking, still, wanted } = session;
      const shown = [session.now, answers, report, patterns, selected, marking, still, wanted, width, height];
      if (shown.every((value, i) => value === drawn[i])) return;
      drawn = shown;
      paintedAt = now;
      session.usage.time(() => paint(width, height));
    };
    // Not called directly: what it reads would restart this whole effect on every change.
    request = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(request);
  });
</script>

<canvas bind:this={canvas} aria-hidden="true"></canvas>

<style>
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    /* The video's own controls stay usable. */
    pointer-events: none;
  }
</style>
