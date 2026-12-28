<script lang="ts">
  import { listNames, NAME_GROUPS, nameOf } from "../lib/names";
  import type { Session } from "../lib/session.svelte";

  let { session }: { session: Session } = $props();
  let panel: HTMLElement;

  const summary = $derived.by(() => {
    const labels = [...session.wanted];
    if (labels.length === 0) return "everything";
    return labels.length <= 2 ? listNames(labels, 2, session.ownNames) : `${labels.length} kinds of things`;
  });

  function toggle(label: number, on: boolean) {
    const next = new Set(session.wanted);
    if (on) next.add(label);
    else next.delete(label);
    session.wanted = next;
  }
</script>

<div class="kinds">
  <button type="button" class="open" popovertarget="kinds">Looking for <b>{summary}</b></button>
  <div id="kinds" popover bind:this={panel}>
    <header>
      <h2>What to look for</h2>
      <button type="button" class="word" onclick={() => (session.wanted = new Set())}>Everything</button>
      <button type="button" class="solid" onclick={() => panel.hidePopover()}>Done</button>
    </header>
    <div class="groups">
      {#each NAME_GROUPS as { group, labels } (group)}
        <fieldset>
          <legend>{group}</legend>
          {#each labels as label (label)}
            <label>
              <input
                type="checkbox"
                checked={session.wanted.has(label)}
                onchange={(event) => toggle(label, event.currentTarget.checked)}
              />
              {nameOf(label, 2, session.ownNames)}
            </label>
          {/each}
        </fieldset>
      {/each}
    </div>
  </div>
</div>

<style>
  .kinds {
    display: flex;
    align-items: end;
    border-bottom: 1px solid var(--rule);
  }

  .open {
    padding: 0.4rem 0.75rem 0.3rem 0;
    border: 0;
    background: none;
    text-align: left;
    font-size: 0.8125rem;
  }

  .open b {
    font-weight: 650;
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 0.2em;
  }

  [popover] {
    width: min(54rem, calc(100vw - 2rem));
    max-height: min(40rem, calc(100vh - 2rem));
    margin: auto;
    padding: 1.25rem;
    border: 1.5px solid var(--ink);
    border-radius: var(--corner);
    background: var(--sheet);
    color: var(--ink);
    overflow: auto;
  }

  [popover]::backdrop {
    background: rgb(18 35 27 / 0.45);
  }

  header {
    display: flex;
    align-items: center;
    gap: 1rem;
    margin-bottom: 1rem;
  }

  header h2 {
    margin-right: auto;
  }

  .groups {
    columns: 4 11rem;
    column-gap: 1.5rem;
  }

  fieldset {
    margin: 0 0 1rem;
    padding: 0;
    border: 0;
    break-inside: avoid;
  }

  legend {
    padding: 0;
    margin-bottom: 0.25rem;
    font-weight: 650;
  }

  label {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    padding: 0.125rem 0;
  }

  input {
    width: 1.0625rem;
    height: 1.0625rem;
    accent-color: var(--ink);
  }
</style>
