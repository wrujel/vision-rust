<script lang="ts">
  import { onMount } from "svelte";
  import Finder from "./components/Finder.svelte";
  import Happenings from "./components/Happenings.svelte";
  import LinkBar from "./components/LinkBar.svelte";
  import PatternForm from "./components/PatternForm.svelte";
  import Readout from "./components/Readout.svelte";
  import Running from "./components/Running.svelte";
  import Stage from "./components/Stage.svelte";
  import Timeline from "./components/Timeline.svelte";
  import { Session } from "./lib/session.svelte";

  const session = new Session();
  let picker: HTMLInputElement;
  /** The video fills the window, with everything drawn on it. YouTube's own full screen shows no boxes. */
  let isLarge = $state(false);

  onMount(() => {
    void session.begin();
    return () => session.dispose();
  });

  function open(files: FileList | null | undefined) {
    const file = files?.[0];
    if (file) session.openFile(file);
  }
</script>

<svelte:head><title>{session.title ? `${session.title}, Vision Rust` : "Vision Rust"}</title></svelte:head>
<svelte:window
  ondragover={(event) => event.preventDefault()}
  ondrop={(event) => {
    event.preventDefault();
    open(event.dataTransfer?.files);
  }}
  onkeydown={(event) => {
    if (event.key === "Escape") isLarge = false;
  }}
/>

<header hidden={isLarge}>
  <h1>Vision Rust</h1>
  <LinkBar {session} onopenfile={() => picker.click()} />
  <input
    bind:this={picker}
    type="file"
    accept="video/*"
    hidden
    onchange={(event) => {
      open(event.currentTarget.files);
      event.currentTarget.value = "";
    }}
  />
</header>

<main>
  <div
    class={["desk", { large: isLarge }]}
    style:--shape={session.source?.kind === "youtube" ? 16 / 9 : session.aspect}
  >
    <div class="video">
      <Stage {session} onopenfile={() => picker.click()} />
      <Readout {session} bind:isLarge />
    </div>
    <div class="time" hidden={isLarge}>
      <Timeline {session} />
    </div>
    <div class="side" hidden={isLarge}>
      <div>
        <PatternForm {session} />
        <Finder {session} />
      </div>
      <div>
        <Happenings {session} />
        <Running {session} />
      </div>
    </div>
  </div>
</main>

<footer hidden={isLarge}>
  <p>
    Each picture is looked at on your computer and dropped right away. Only names, places and times are kept, until you
    close this page.
  </p>
  {#if session.source?.kind === "sample"}
    <p>
      Sample:
      <a href="https://commons.wikimedia.org/wiki/File:DiagonalCrosswalkYongeDundas.webm">
        Diagonal crosswalk at Yonge and Dundas
      </a>
      by Raysonho, public domain (CC0).
    </p>
  {/if}
</footer>

<style>
  [hidden] {
    display: none !important;
  }

  header {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 0.625rem 1.5rem;
    padding: 0.875rem 1.25rem 0.75rem;
  }

  h1 {
    font-size: 1.5rem;
    font-weight: 750;
    font-stretch: 122%;
    line-height: 2.5rem;
    letter-spacing: -0.015em;
  }

  .desk {
    /* The most height that the picture may take. */
    --tall: 74vh;
    /* Rows of the list of what happened. */
    --rows: 7;

    display: grid;
    gap: 1rem;
    padding: 0 1.25rem 1.5rem;
  }

  .side,
  .side > div {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
    min-width: 0;
  }

  /* The small print along the lower edge, as on a printed chart. */
  footer {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 0 2rem;
    margin: 0 1.25rem;
    padding-block: 0.3125rem;
    border-top: 1px solid var(--rule);
    font-size: 0.8125rem;
    color: var(--soft);
  }

  a {
    color: inherit;
  }

  @media (max-width: 760px) {
    h1 {
      flex-basis: 100%;
      line-height: 1.75rem;
    }
  }

  /*
    On a computer everything fits the window and nothing moves: the detector can only look at a YouTube
    player that is completely in view, so the page must not need scrolling. The timeline and the side
    scroll by themselves. The same condition stands in Timeline.svelte.
  */
  @media (min-width: 901px) and (min-height: 560px) {
    :global(#app) {
      display: grid;
      grid-template-rows: auto minmax(0, 1fr) auto;
      height: 100dvh;
    }

    main {
      grid-row: 2;
      container-type: size;
    }

    footer {
      grid-row: 3;
    }

    .desk {
      --time: max(10.5rem, 27cqh);
      --tall: calc(100cqh - var(--time) - 3.75rem);
      --rows: 5;
      /* Parts that scroll cut off what sticks out. So much room keeps the ring around a focused field whole. */
      --ring: 0.375rem;

      grid-template-columns: clamp(24rem, var(--tall) * var(--shape), 64cqw) minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr);
      gap: 0.5rem 1.5rem;
      height: 100cqh;
      padding-bottom: 0.5rem;
    }

    .time {
      position: relative;
      grid-area: 2 / 1 / auto / -1;
      overflow: auto;
      margin-inline: calc(-1 * var(--ring));
      padding: 0 var(--ring) var(--ring);
    }

    .side {
      grid-area: 1 / 2;
      flex-flow: row wrap;
      align-content: flex-start;
      gap: 1.25rem 1.5rem;
      overflow: auto;
      margin: calc(-1 * var(--ring));
      padding: var(--ring);
      /* As high as the picture beside it, whatever stands in it. */
      height: 0;
      min-height: calc(100% + 2 * var(--ring));
    }

    /* Side by side only where both have enough room: each form fits into one row, and so does the table. */
    .side > div {
      flex: 1 1 17rem;
    }

    .side > div:first-child {
      flex: 3 1 26.5rem;
      max-width: 42rem;
    }

    /* A very wide window has room for the timeline beside the picture. */
    @container (min-aspect-ratio: 5 / 2) {
      .desk {
        --tall: calc(100cqh - 3.25rem);

        grid-template-columns: calc(var(--tall) * var(--shape)) minmax(0, 1fr) 27rem;
        grid-template-rows: minmax(0, 1fr);
      }

      .time {
        grid-area: 1 / 2;
      }

      .side {
        grid-area: 1 / 3;
      }
    }

    /* Only the picture and the line below it. */
    main .large {
      --tall: calc(100cqh - 2.75rem);

      grid-template: auto / minmax(0, 1fr);
    }
  }
</style>
