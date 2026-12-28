<script lang="ts">
  import { LOOKS, MARKER, megabytes, WORDS } from "../lib/engine/models";
  import type { Status } from "../lib/engine/helper";
  import type { Session } from "../lib/session.svelte";

  let { session }: { session: Session } = $props();
  let text = $state("");

  const hasGraphics = $derived(session.detector?.backend === "graphics");
  const own = $derived([...session.ownNames]);

  function find(event: SubmitEvent) {
    event.preventDefault();
    session.words.add(text);
    text = "";
  }

  function remove(label: number) {
    if (session.words.words.has(label)) session.words.remove(label);
    else session.marks.remove(label);
  }
</script>

{#snippet progress(status: Status, what: string)}
  {#if status.state === "loading"}
    <p>Fetching {what}.</p>
    <progress value={status.share} aria-label="Download of {what}"></progress>
  {:else if status.state === "preparing"}
    <p>Getting {what} ready.</p>
    <progress aria-label="Getting {what} ready"></progress>
  {:else if status.state === "failed"}
    <p class="problem" role="alert">{status.message}</p>
  {/if}
{/snippet}

<section aria-label="Look for something else">
  <h2>Look for something else</h2>
  {#if session.marking}
    <p>Move the corners until the box fits closely around one thing.</p>
    <div class="row">
      <button type="button" class="solid" onclick={() => session.finishMarking()}>Follow this</button>
      <button type="button" class="plain" onclick={() => session.cancelMarking()}>Cancel</button>
    </div>
  {:else}
    <form class="row" onsubmit={find}>
      <label class="hidden-label" for="word">What to find</label>
      <input
        id="word"
        class="field"
        maxlength="60"
        placeholder="yellow taxi"
        bind:value={text}
        disabled={!hasGraphics}
      />
      <button type="submit" class="plain" disabled={!hasGraphics || !text.trim()}>Find</button>
      <button
        type="button"
        class="plain"
        disabled={!hasGraphics || !session.canSee}
        onclick={() => session.startMarking()}
      >
        Mark it
      </button>
    </form>
  {/if}

  {#if own.length > 0}
    <ul class="row">
      {#each own as [label, name] (label)}
        <li>
          {name}
          {#if session.marks.marks.has(label) && session.marks.status.state === "ready" && !session.marks.inSight.has(label)}
            <span class="quiet">not in sight</span>
          {/if}
          <button type="button" class="word" aria-label="Stop looking for {name}" onclick={() => remove(label)}>
            Remove
          </button>
        </li>
      {/each}
    </ul>
  {/if}

  {@render progress(session.words.status, "the word search")}
  {@render progress(session.marks.status, "the mark follower")}
  {#if session.waiting}
    <p>The video goes on as soon as the mark is being followed.</p>
  {/if}

  {#if session.detector && !hasGraphics}
    <p>This needs a graphics card that the browser can use.</p>
  {:else if session.words.status.state === "off" || session.marks.status.state === "off"}
    <p>
      Each way needs its own model, fetched once: {megabytes(WORDS.model.bytes)} MB for words,
      {megabytes(MARKER.bytes + LOOKS.model.bytes)} MB for marks.
    </p>
  {/if}
</section>

<style>
  section {
    display: grid;
    gap: 0.625rem;
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 0.75rem;
  }

  input {
    flex: 1 1 9rem;
    min-width: 0;
  }

  li {
    font-weight: 600;
  }

  .quiet {
    font-weight: 400;
    color: var(--soft);
  }

  p {
    font-size: 0.8125rem;
    color: var(--soft);
  }

  .problem {
    color: var(--alarm);
    font-weight: 600;
  }

  progress {
    width: 100%;
    height: 5px;
    accent-color: var(--ink);
  }
</style>
