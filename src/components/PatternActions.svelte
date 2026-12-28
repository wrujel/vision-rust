<script lang="ts">
  import type { Pattern } from "../lib/core/types";
  import { canMove, describe } from "../lib/patterns";
  import type { Session } from "../lib/session.svelte";
  import RemoveButton from "./RemoveButton.svelte";

  let { session, pattern }: { session: Session; pattern: Pattern } = $props();

  const name = $derived(describe(pattern, session.ownNames));
  const isSelected = $derived(session.selected === pattern.id);
  const move = $derived(isSelected ? "Done" : "Move");
</script>

{#if canMove(pattern)}
  <button
    type="button"
    class="word"
    aria-label="{move}: {name}"
    aria-pressed={isSelected}
    onclick={() => (session.selected = isSelected ? null : pattern.id)}
  >
    {move}
  </button>
{/if}
<RemoveButton what={name} onclick={() => session.removePattern(pattern.id)} />
