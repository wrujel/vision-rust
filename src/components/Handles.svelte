<script lang="ts">
  import type { Spot } from "../lib/core/types";

  interface Props {
    spots: { spot: Spot; label: string }[];
    onmove(index: number, spot: Spot): void;
  }

  let { spots, onmove }: Props = $props();
  let board: HTMLElement;

  const within = (value: number) => Math.min(1, Math.max(0, Math.round(value * 1000) / 1000));
  const move = (index: number, x: number, y: number) => onmove(index, [within(x), within(y)]);

  function drag(event: PointerEvent, index: number) {
    const handle = event.currentTarget as HTMLElement;
    handle.setPointerCapture(event.pointerId);
    const follow = (next: PointerEvent) => {
      const { left, top, width, height } = board.getBoundingClientRect();
      move(index, (next.clientX - left) / width, (next.clientY - top) / height);
    };
    handle.addEventListener("pointermove", follow);
    handle.addEventListener("lostpointercapture", () => handle.removeEventListener("pointermove", follow), {
      once: true,
    });
  }

  const STEPS: Record<string, Spot> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

  function nudge(event: KeyboardEvent, index: number) {
    const step = STEPS[event.key];
    const spot = spots[index]?.spot;
    if (!step || !spot) return;
    event.preventDefault();
    const size = event.shiftKey ? 0.05 : 0.01;
    move(index, spot[0] + step[0] * size, spot[1] + step[1] * size);
  }
</script>

<div class="board" bind:this={board}>
  {#each spots as { spot, label }, index (label)}
    <button
      type="button"
      aria-label="{label}. Drag it, or use the arrow keys."
      style:left="{spot[0] * 100}%"
      style:top="{spot[1] * 100}%"
      onpointerdown={(event) => drag(event, index)}
      onkeydown={(event) => nudge(event, index)}
    ></button>
  {/each}
</div>

<style>
  .board {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }

  button {
    position: absolute;
    width: 2.75rem;
    height: 2.75rem;
    margin: -1.375rem;
    padding: 0;
    border: 0;
    background: none;
    cursor: grab;
    pointer-events: auto;
    touch-action: none;
  }

  button:active {
    cursor: grabbing;
  }

  /* The visible dot is small; the area to grab is large enough for a finger. */
  button::after {
    content: "";
    position: absolute;
    inset: 0.9375rem;
    border: 3px solid #12231b;
    border-radius: 50%;
    background: #f2f8f4;
    box-shadow: 0 0 0 1.5px #f2f8f4;
  }

  button:focus-visible {
    outline-offset: -8px;
    border-radius: 50%;
  }
</style>
