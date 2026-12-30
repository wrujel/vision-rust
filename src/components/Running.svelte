<script lang="ts">
  import { DETECTOR, detectorFile, megabytes } from "../lib/engine/models";
  import type { Session } from "../lib/session.svelte";
  import type { Use } from "../lib/usage.svelte";

  let { session }: { session: Session } = $props();

  const detector = $derived(session.detector);
  const uses = $derived(session.usage.uses);
  const isSwapping = $derived(session.status.state === "loading" || session.status.state === "preparing");

  interface Row {
    name: string;
    does: string;
    use: Use;
  }

  const rows = $derived.by(() => {
    const list: Row[] = [];
    if (detector) {
      const { name } = detectorFile(detector);
      const version = detector.light ? "" : detector.exact ? ", exact" : ", quick";
      list.push({ name: name + version, does: "finds 80 kinds of things", use: uses.detector });
    }
    if (session.words.status.state === "ready") {
      list.push({ name: "OWLv2 base", does: "finds typed words", use: uses.words });
    }
    if (session.marks.status.state === "ready") {
      list.push({ name: "EdgeTAM, DINOv2 small", does: "follow marks", use: uses.marker });
    }
    list.push({ name: "This page", does: "follows, counts and draws", use: uses.page });
    return list;
  });

  /** The browser takes a few seconds to add up the memory. Some never tell. */
  const together = $derived(session.usage.together);
  const knowsMemory = $derived(together.memory !== null);
  const usesGraphics = $derived(together.graphics > 0);

  const size = (bytes: number) => (bytes > 0 ? `${Math.max(1, megabytes(bytes))} MB` : "");
  const share = (busy: number) => `${Math.round(busy * 100)}%`;
  /** `nvidia lovelace` as it stands on the box. */
  const card = $derived(
    detector?.card
      .replace(/^(nvidia|amd)/, (name) => name.toUpperCase())
      .replace(/(^| )[a-z]/g, (c) => c.toUpperCase()),
  );
</script>

<section aria-label="What is running">
  <h2>What is running</h2>
  <table>
    <thead>
      <tr>
        <th scope="col"><span class="hidden-label">Model</span></th>
        <th scope="col">Busy</th>
        {#if knowsMemory}<th scope="col">Memory</th>{/if}
        {#if usesGraphics}<th scope="col">Graphics</th>{/if}
      </tr>
    </thead>
    <tbody>
      {#each rows as { name, does, use } (name)}
        <tr>
          <th scope="row">
            {name}
            <span>
              {does}{#if name !== "This page" && use.pace.rate > 0}, {use.pace.rate.toFixed(use.pace.rate < 10 ? 1 : 0)} a
                second{/if}
            </span>
          </th>
          <td>{share(use.pace.busy)}</td>
          {#if knowsMemory}<td>{size(use.memory ?? 0)}</td>{/if}
          {#if usesGraphics}<td>{size(use.graphics)}</td>{/if}
        </tr>
      {/each}
    </tbody>
    {#if knowsMemory}
      <tfoot>
        <tr>
          <th scope="row">Together</th>
          <td></td>
          <td>{size(together.memory ?? 0)}</td>
          {#if usesGraphics}<td>{size(together.graphics)}</td>{/if}
        </tr>
      </tfoot>
    {/if}
  </table>
  <p>
    {#if detector?.backend === "graphics"}
      The models run on your graphics card{card ? ` (${card})` : ""}.
      {#if !isSwapping}
        <button type="button" class="word" onclick={() => session.useExact(!detector.exact)}>
          {detector.exact
            ? "Back to the quick version"
            : `Use the exact version (${megabytes(DETECTOR.exact.bytes)} MB)`}
        </button>
      {/if}
    {:else if detector && session.hasCard}
      The model runs on your processor.
      {#if session.avoidsCard}
        With the graphics card it can take so much memory here that the browser closes the page.
      {:else if detector.light}
        It is a small one for phones. A larger one can use the graphics card.
      {:else}
        That worked better than your graphics card when the page tried both. Another program may have been using the
        card then.
      {/if}
      {#if !isSwapping}
        <button type="button" class="word" onclick={() => session.tryCard()}>
          {session.avoidsCard
            ? "Try the graphics card anyway"
            : detector.light
              ? `Try the graphics card (${megabytes(DETECTOR.quick.bytes)} MB)`
              : "Try the graphics card again"}
        </button>
      {/if}
    {:else if detector}
      The model runs on your processor, because the page cannot use a graphics card here.
    {/if}
    The page measures all this itself. It cannot see what the browser needs on top, for the video for example.
  </p>
</section>

<style>
  section {
    display: grid;
    gap: 0.5rem;
  }

  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.8125rem;
    line-height: 1.3;
  }

  th,
  td {
    padding: 0.3125rem 0 0.3125rem 0.625rem;
    border-bottom: 1px solid var(--rule);
    text-align: right;
    vertical-align: top;
    white-space: nowrap;
  }

  thead th {
    padding-top: 0;
    font-weight: 400;
    color: var(--soft);
  }

  th:first-child {
    padding-left: 0;
    text-align: left;
    white-space: normal;
  }

  tbody th,
  tfoot {
    font-weight: 650;
  }

  tbody span {
    display: block;
    font-weight: 400;
    color: var(--soft);
  }

  tfoot th,
  tfoot td {
    border-bottom: 0;
  }

  p {
    font-size: 0.8125rem;
    color: var(--soft);
  }
</style>
