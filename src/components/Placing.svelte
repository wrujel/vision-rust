<script lang="ts">
  import type { Spot } from "../lib/core/types";
  import { moveSpot, spotsOf } from "../lib/patterns";
  import type { Session } from "../lib/session.svelte";
  import Handles from "./Handles.svelte";

  let { session }: { session: Session } = $props();

  const selected = $derived(session.patterns.find((pattern) => pattern.id === session.selected));
  const mark = $derived(session.marking);

  /** A mark smaller than this holds nothing a model could recognise. */
  const LEAST = 0.03;

  function moveMark(index: number, [x, y]: Spot) {
    if (!mark) return;
    const [right, lower] = [mark.x + mark.w, mark.y + mark.h];
    session.marking =
      index === 0
        ? { x: Math.min(x, right - LEAST), y: Math.min(y, lower - LEAST), w: 0, h: 0 }
        : { ...mark, w: Math.max(LEAST, x - mark.x), h: Math.max(LEAST, y - mark.y) };
    if (index === 0) {
      session.marking = { ...session.marking, w: right - session.marking.x, h: lower - session.marking.y };
    }
  }
</script>

{#if mark}
  <Handles
    spots={[
      { spot: [mark.x, mark.y], label: "Upper left corner of the box" },
      { spot: [mark.x + mark.w, mark.y + mark.h], label: "Lower right corner of the box" },
    ]}
    onmove={moveMark}
  />
{:else if selected}
  <Handles spots={spotsOf(selected)} onmove={(index, spot) => session.changePattern(moveSpot(selected, index, spot))} />
{/if}
