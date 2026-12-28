<script lang="ts">
  import type { Rule, Spot } from "../lib/core/types";
  import { easyList } from "../lib/easy-list";
  import { ANIMALS, NAME_GROUPS, VEHICLES, withArticle } from "../lib/names";
  import { describe, KINDS, type Kind } from "../lib/patterns";
  import type { Session } from "../lib/session.svelte";
  import PatternActions from "./PatternActions.svelte";

  let { session }: { session: Session } = $props();

  let who = $state("vehicles");
  let kind = $state<Kind>("crosses");
  let other = $state("");
  let seconds = $state(10);
  let moreThan = $state(3);
  let inArea = $state(false);

  /** The colours of everything found in the video so far, as in the timeline. */
  const seen = $derived(new Map(session.report.kinds.map((label) => [label, session.inkOf(label)])));
  const inkFor = (label: number) => (seen.has(label) ? `var(--ink-${(seen.get(label)! % 8) + 1})` : undefined);

  const labelsOf = (choice: string): number[] =>
    choice === "" ? [] : choice === "vehicles" ? [...VEHICLES] : choice === "animals" ? [...ANIMALS] : [Number(choice)];

  /** Shapes start in the middle of the picture; their handles are right there to drag. */
  const LINE: { from: Spot; to: Spot } = { from: [0.5, 0.3], to: [0.5, 0.85] };
  const AREA: Spot[] = [
    [0.3, 0.45],
    [0.7, 0.45],
    [0.7, 0.85],
    [0.3, 0.85],
  ];

  function rule(): Rule {
    const area = inArea ? AREA : [];
    switch (kind) {
      case "crosses":
        return { kind, ...LINE };
      case "enters":
        return { kind, area: AREA };
      case "stays":
        return { kind, area, seconds: Math.max(1, seconds) };
      case "gathers":
        return { kind, area, moreThan: Math.max(1, moreThan) };
      case "meets":
        return { kind, with: labelsOf(other), gap: 0 };
    }
  }

  function add(event: SubmitEvent) {
    event.preventDefault();
    session.addPattern({ labels: labelsOf(who), ...rule() });
  }
</script>

{#snippet names()}
  <option value="">anything</option>
  <option value="vehicles">a vehicle</option>
  <option value="animals">an animal</option>
  {#if session.ownNames.size > 0}
    <optgroup label="Yours">
      {#each session.ownNames as [label, name] (label)}
        <option value={String(label)} style:--seen={inkFor(label)}>{name}</option>
      {/each}
    </optgroup>
  {/if}
  {#each NAME_GROUPS as { group, labels } (group)}
    <optgroup label={group}>
      {#each labels as label (label)}
        <option value={String(label)} style:--seen={inkFor(label)}>{withArticle(label)}</option>
      {/each}
    </optgroup>
  {/each}
{/snippet}

<form onsubmit={add}>
  <h2>Tell me when</h2>
  <div class="sentence">
    <label>
      <span class="hidden-label">Who or what</span>
      <select {@attach easyList} class="field things" bind:value={who}>{@render names()}</select>
    </label>
    <label>
      <span class="hidden-label">Does what</span>
      <select {@attach easyList} class="field" bind:value={kind}>
        {#each Object.entries(KINDS) as [value, { verb }] (value)}
          <option {value}>{verb}</option>
        {/each}
      </select>
    </label>
    {#if kind === "stays"}
      <label>for <input class="field number" type="number" min="1" max="600" bind:value={seconds} /> seconds</label>
    {:else if kind === "gathers"}
      <label>of more than <input class="field number" type="number" min="1" max="99" bind:value={moreThan} /></label>
    {:else if kind === "meets"}
      <label>
        <span class="hidden-label">What it touches</span>
        <select {@attach easyList} class="field things" bind:value={other}>{@render names()}</select>
      </label>
    {/if}
    {#if KINDS[kind].anywhere}
      <label>
        <span class="hidden-label">Where</span>
        <select {@attach easyList} class="field" bind:value={inArea}>
          <option value={false}>anywhere in the picture</option>
          <option value={true}>in an area I draw</option>
        </select>
      </label>
    {/if}
    <button type="submit" class="solid">Add this pattern</button>
  </div>
  {#if session.patterns.length > 0}
    <ul>
      {#each session.patterns as pattern (pattern.id)}
        <li>
          <span>{describe(pattern, session.ownNames)}</span>
          <PatternActions {session} {pattern} />
        </li>
      {/each}
    </ul>
  {:else}
    <p>It also counts what has already gone by.</p>
  {/if}
</form>

<style>
  form {
    display: grid;
    gap: 0.625rem;
  }

  .sentence {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: center;
  }

  .number {
    width: 4.25rem;
  }

  ul {
    display: grid;
    gap: 0.25rem;
  }

  li {
    display: flex;
    flex-wrap: wrap;
    gap: 0 0.75rem;
  }

  li span {
    font-weight: 600;
  }

  p {
    font-size: 0.8125rem;
    color: var(--soft);
  }
</style>
