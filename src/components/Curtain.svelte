<script lang="ts">
  import { fade } from "svelte/transition";
  import { amountOf } from "../lib/engine/models";
  import type { Session } from "../lib/session.svelte";
  import { SHEET } from "../lib/sheet";

  let { session }: { session: Session } = $props();

  const status = $derived(session.status);
  const isFetching = $derived(status.state === "loading");
  /** How much of the detector is there, from 0 to 1. */
  const share = $derived(status.state === "loading" ? status.share : 1);
  const amount = $derived(status.state === "loading" && status.bytes ? amountOf(share, status.bytes) : "");
</script>

<!--
  The video waits behind a sheet of the timeline's paper. The more of the detector has arrived, the
  further the sheet is drawn away. While the detector is being tested, its look runs over the picture.
-->
<div class="curtain" out:fade={{ duration: 200 }}>
  <div class="sheet" style:translate="{share * 100}%">
    <svg viewBox="0 0 {SHEET.width} {SHEET.height}" preserveAspectRatio="none" aria-hidden="true">
      {#each SHEET.people as path (path)}<path class="person" d={path} />{/each}
      {#each SHEET.cars as path (path)}<path class="car" d={path} />{/each}
    </svg>
  </div>
  {#if !isFetching}
    <div class="look"></div>
  {/if}
  <div class="words">
    {#if isFetching}
      <h2>Fetching the detector{amount && `, ${amount}`}</h2>
      <p>Your browser keeps it, so next time is quick.</p>
      <progress class="hidden-label" value={share} aria-label="Download of the detector"></progress>
    {:else}
      <h2>Getting the detector ready</h2>
      <p>A short test, and then the video starts.</p>
      <progress class="hidden-label" aria-label="Getting the detector ready"></progress>
    {/if}
  </div>
</div>

<style>
  /* A little larger than the picture: where its edge falls between two pixels, none of it may peek out. */
  .curtain {
    position: absolute;
    inset: 0 -1px -1px 0;
    overflow: hidden;
    container-type: inline-size;
  }

  /* Its left edge is the hand of the timeline. */
  .sheet {
    position: absolute;
    inset: 0;
    border-left: 2px solid var(--ink);
    background: repeating-linear-gradient(to right, transparent 0 calc(7rem - 1px), var(--rule) 0 7rem) var(--sheet);
    /* Runs beside the page's own work, so it stays smooth while the detector is being built. */
    transition: translate 0.6s ease-out;
    will-change: translate;
  }

  /* Ends above the words. */
  svg {
    position: absolute;
    inset: 1rem 0 auto;
    width: 100%;
    height: calc(100% - 6.5rem);
    fill: none;
    stroke-width: 2;
    stroke-linecap: round;
  }

  path {
    vector-effect: non-scaling-stroke;
  }

  .car {
    stroke: var(--ink-1);
  }

  .person {
    stroke: var(--ink-2);
  }

  .look {
    position: absolute;
    inset: 0 75% 0 0;
    border-right: 2px solid var(--ink);
    background: linear-gradient(to left, color-mix(in srgb, var(--sheet) 75%, transparent), transparent);
    animation: look 1.6s 0.3s linear infinite backwards;
  }

  @keyframes look {
    from {
      translate: -100%;
    }
    to {
      translate: 400%;
    }
  }

  .words {
    position: absolute;
    inset: auto auto 0 0;
    /* As wide as its longest line, so it does not grow with the numbers. */
    min-width: min(100%, 25.25rem);
    padding: 0.75rem min(1.25rem, 5cqw) 0.875rem;
    background: var(--sheet);
  }

  /* In one line on a phone too. */
  h2 {
    font-size: clamp(1rem, 4.7cqw, 1.25rem);
  }

  p {
    color: var(--soft);
  }

  @media (prefers-reduced-motion: reduce) {
    .sheet {
      transition: none;
    }

    .look {
      display: none;
    }
  }
</style>
