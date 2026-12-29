<script lang="ts">
  import { EXAMPLES } from "../lib/examples";
  import type { Session } from "../lib/session.svelte";
  import { canShareTab } from "../lib/sources/youtube";
  import { readYouTubeLink } from "../lib/sources/youtube-link";

  interface Props {
    session: Session;
    onopenfile(): void;
  }

  let { session, onopenfile }: Props = $props();
  let text = $state("");
  let wrong = $state(false);

  function watch(event: SubmitEvent) {
    event.preventDefault();
    const link = readYouTubeLink(text);
    wrong = link === null;
    if (link) void session.openYouTube(link);
  }

  function show(id: string) {
    text = `https://youtu.be/${id}`;
    wrong = false;
    void session.openYouTube({ id, start: 0 });
  }

  function showSample() {
    text = "";
    wrong = false;
    session.openSample();
  }
</script>

<form onsubmit={watch} novalidate>
  <label for="link" class="hidden-label">YouTube link</label>
  <input
    id="link"
    class="field"
    type="url"
    inputmode="url"
    autocomplete="off"
    spellcheck="false"
    placeholder="Paste a YouTube link"
    bind:value={text}
    oninput={() => (wrong = false)}
    aria-invalid={wrong}
    aria-describedby={wrong ? "link-problem" : undefined}
  />
  <button type="submit" class="solid">Watch</button>
  <button type="button" class="plain" onclick={onopenfile}>Open a file</button>
  <button type="button" class="plain" onclick={() => session.openCamera()}>Use the camera</button>
  {#if wrong}
    <p id="link-problem" role="alert">
      That is not a link to a YouTube video. Links look like youtube.com/watch?v=… or youtu.be/…
    </p>
  {/if}
</form>

<div class="examples" role="group" aria-label="Examples">
  <span>{canShareTab() ? "Or walk through" : "Or watch"}</span>
  {#if canShareTab()}
    {#each EXAMPLES as { place, id } (id)}
      <button type="button" class="plain" aria-pressed={session.videoId === id} onclick={() => show(id)}>
        {place}
      </button>
    {/each}
  {/if}
  <button
    type="button"
    class="plain"
    title="The sample clip that comes with this page"
    aria-pressed={session.source?.kind === "sample"}
    onclick={showSample}
  >
    Toronto
  </button>
</div>

<style>
  form {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    flex: 1 1 37.5rem;
    max-width: 60rem;
  }

  input {
    flex: 1 1 15rem;
    min-width: 0;
  }

  input[aria-invalid="true"] {
    border-color: var(--alarm);
  }

  p {
    flex-basis: 100%;
    color: var(--alarm);
    font-weight: 600;
  }

  .examples {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.375rem;
    min-height: 2.5rem;
  }

  .examples span {
    margin-right: 0.25rem;
    color: var(--soft);
  }

  .examples button {
    min-height: 2rem;
    padding: 0 0.625rem;
    border-width: 1px;
    font-weight: 500;
  }

  .examples button[aria-pressed="true"] {
    background: var(--ink);
    color: var(--sheet);
  }
</style>
