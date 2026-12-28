<script lang="ts">
  interface Props {
    /** Said by screen readers, which do not see what the button stands beside. */
    what: string;
    onclick(): void;
  }

  let { what, onclick }: Props = $props();
</script>

<button type="button" class="word" aria-label="Remove: {what}" {onclick}>
  <svg viewBox="0 0 10 10" aria-hidden="true"><path d="m1 1 8 8m0-8-8 8" /></svg>
  Remove
</button>

<style>
  button {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
  }

  /* As thin as the arrows and borders around it. */
  svg {
    width: 0.7em;
    height: 0.7em;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
  }
</style>
