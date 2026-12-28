<script lang="ts">
  import { describeEvent } from "../lib/patterns";
  import type { Session } from "../lib/session.svelte";
  import { clock } from "../lib/time";

  let { session }: { session: Session } = $props();

  const latest = $derived(session.report.latest);
  const byId = $derived(new Map(session.patterns.map((pattern) => [pattern.id, pattern])));
</script>

<section aria-label="What happened">
  <h2>What happened</h2>
  {#if latest.length === 0}
    <p>
      {session.patterns.length === 0
        ? "Add a pattern above, and every match is listed here."
        : "No matches yet in the part you have watched."}
    </p>
  {:else}
    <ol>
      {#each latest as event}
        {const pattern = $derived(byId.get(event.pattern))}
        {#if pattern}
          <li>
            <button type="button" onclick={() => session.seek(event.time - 1)}>
              <span class="time">{clock(event.time)}</span>
              {describeEvent(event, pattern, session.ownNames, session.aspect)}
            </button>
          </li>
        {/if}
      {/each}
    </ol>
  {/if}
</section>

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-height: 0;
  }

  p {
    color: var(--soft);
  }

  ol {
    overflow: auto;
    /* So many rows and a half: the cut row says that there is more. */
    max-height: calc((var(--rows) + 0.5) * 2.05rem);
    border-top: 1px solid var(--rule);
  }

  button {
    display: grid;
    grid-template-columns: 3.25rem 1fr;
    width: 100%;
    padding: 0.3125rem 0.25rem;
    border: 0;
    border-bottom: 1px solid var(--rule);
    background: none;
    text-align: left;
  }

  button:hover {
    background: var(--sheet);
  }

  /* The list cuts off whatever sticks out of a row. */
  button:focus-visible {
    outline-offset: -3px;
  }

  .time {
    font-weight: 650;
  }
</style>
