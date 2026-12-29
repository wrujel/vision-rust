<script lang="ts">
  import type { Session } from "../lib/session.svelte";
  import { ElementSource } from "../lib/sources/element";
  import { canShareTab } from "../lib/sources/youtube";
  import Curtain from "./Curtain.svelte";
  import Ink from "./Ink.svelte";
  import Placing from "./Placing.svelte";

  let { session, onopenfile }: { session: Session; onopenfile(): void } = $props();

  const source = $derived(session.source);
  const canShare = canShareTab();

  // While a video has to wait, its own buttons would promise too much.
  $effect(() => {
    if (source instanceof ElementSource) source.element.controls = source.kind !== "camera" && !session.isStarting;
  });
</script>

<div class="room">
  <div class="stage" style:--shape={source?.kind === "youtube" ? 16 / 9 : session.aspect}>
    {#key source}
      {#if source}
        <div class="picture" inert={session.isStarting} {@attach (node) => node.append(source.element)}></div>
      {/if}
    {/key}
    {#if session.canSee}
      <Ink {session} />
      {#if session.isStarting}
        <Curtain {session} />
      {:else}
        <Placing {session} />
      {/if}
    {:else if source}
      <div class="ask">
        {#if !canShare}
          <h2>This browser cannot look at YouTube</h2>
          <p>That works in Chrome and Edge on a computer. A video file works here too.</p>
          <button type="button" class="solid" onclick={onopenfile}>Open a file</button>
        {:else if session.asking}
          <h2>Your browser asks if this page may see its tab</h2>
          <p>Say yes there, and the boxes appear on the video. Nothing is recorded or sent.</p>
        {:else if session.isBlocked}
          <h2>This browser refuses to share its tab</h2>
          <p>
            It said no without asking you. Open this page in Chrome or Edge itself, and YouTube works there. A video
            file works here too.
          </p>
          <div class="row">
            <button type="button" class="solid" onclick={onopenfile}>Open a file</button>
            <button type="button" class="plain" onclick={() => session.shareTab()}>Try again</button>
          </div>
        {:else}
          <h2>Let this page see the video</h2>
          <p>
            YouTube keeps its pictures to itself. Share this tab, and the page can look at the player here on your
            computer. Nothing is recorded or sent.
          </p>
          <button type="button" class="solid" onclick={() => session.shareTab()}>Share this tab</button>
        {/if}
      </div>
    {/if}
  </div>
</div>

<style>
  /* The stage takes as much of the room as its shape allows. The picture must fill it exactly, or
     every box would be drawn in the wrong place. */
  .room {
    display: grid;
    justify-items: center;
  }

  .stage {
    position: relative;
    width: min(100%, var(--tall) * var(--shape));
    aspect-ratio: var(--shape);
    background: #000;
  }

  .picture,
  .picture > :global(*) {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }

  .picture :global(video) {
    object-fit: contain;
  }

  .picture :global(iframe) {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    border: 0;
  }

  .ask {
    position: absolute;
    inset: 0;
    display: grid;
    gap: 0.75rem;
    align-content: center;
    justify-items: start;
    padding: 1.25rem max(1.25rem, 50% - 15rem);
    background: color-mix(in srgb, var(--page) 94%, transparent);
  }

  .ask h2 {
    font-size: 1.375rem;
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
</style>
