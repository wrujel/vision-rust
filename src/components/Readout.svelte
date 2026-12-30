<script lang="ts">
  import { amountOf, detectorFile, megabytes } from "../lib/engine/models";
  import type { Session } from "../lib/session.svelte";

  interface Props {
    session: Session;
    /** Whether the video fills the window. */
    isLarge: boolean;
  }

  let { session, isLarge = $bindable() }: Props = $props();

  const status = $derived(session.status);
  const detector = $derived(session.detector);
  const pace = $derived(session.usage.uses.detector.pace);
  const together = $derived(session.usage.together);
  /** What everything holds. Some browsers do not tell the memory. */
  const inUse = $derived(
    [
      together.memory ? `${megabytes(together.memory)} MB of memory` : "",
      together.graphics ? `${megabytes(together.graphics)} MB on the graphics card` : "",
    ].filter(Boolean),
  );
  const place = $derived(detector?.backend === "graphics" ? "graphics card" : "processor");
</script>

<div class="readout">
  {#if session.problem}
    <p class="problem" role="alert">{session.problem}</p>
  {/if}

  {#if session.isStarting && session.canSee}
    <!-- The curtain over the video tells how far everything is. -->
  {:else if status.state === "loading"}
    <p>
      Fetching the detector{status.bytes ? `, ${amountOf(status.share, status.bytes)}` : ""}. Your browser keeps it for
      next time.
    </p>
    <progress value={status.share} aria-label="Download of the detector"></progress>
  {:else if status.state === "preparing"}
    <p>Getting the detector ready and testing it on a photo.</p>
    <progress aria-label="Getting the detector ready"></progress>
  {:else if status.state === "failed"}
    <p class="problem" role="alert">
      The detector could not start. {status.message}
      <button type="button" class="word" onclick={() => session.prepare()}>Try again</button>
    </p>
  {:else if detector}
    <p>
      {#if !session.canSee}
        The detector is ready and waits until it may look at this tab.
      {:else if !session.fullyVisible}
        Waiting: scroll until the whole player is in view.
      {:else if pace.rate > 0}
        {Math.max(1, Math.round(pace.rate))} pictures a second, {Math.round(pace.delay)} ms each, with
        {detectorFile(detector).name} on your
        {place}.
        {#if session.isHeldUp}
          That is slower than usual. Another program is probably using your {place}.
        {:else if inUse.length > 0}
          In use: {inUse.join(", ")}.
        {/if}
      {:else if session.playing}
        Waiting for the next picture.
      {:else}
        The detector is ready.
      {/if}
    </p>
  {/if}
  <button type="button" class="word" aria-pressed={isLarge} onclick={() => (isLarge = !isLarge)}>
    {isLarge ? "Back to the page" : "Large picture"}
  </button>
</div>

<style>
  .readout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0.375rem 1rem;
    min-height: 2.25rem;
    padding-block: 0.375rem;
    align-content: center;
    font-size: 0.8125rem;
    color: var(--soft);
  }

  /* The button keeps its place beside the first line, whatever else is told. */
  .readout > :not(button) {
    grid-column: 1;
  }

  button:last-child {
    grid-area: 1 / 2;
    align-self: start;
  }

  .problem {
    font-size: 0.9375rem;
    font-weight: 600;
    color: var(--alarm);
  }

  progress {
    width: 100%;
    height: 5px;
    border: 0;
    border-radius: 0;
    background: var(--rule);
    accent-color: var(--ink);
  }

  progress::-webkit-progress-bar {
    background: var(--rule);
  }

  progress::-webkit-progress-value {
    background: var(--ink);
  }

  progress::-moz-progress-bar {
    background: var(--ink);
  }
</style>
